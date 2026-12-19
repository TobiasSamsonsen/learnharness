import { createHash } from "node:crypto";
import fs from "node:fs";
import type { MaterialDigest } from "../core/contracts/material-digest.ts";
import type { LessonMaterial } from "../core/materials.ts";
import type { MaterialStore } from "../core/ports.ts";
import { digestMaterial, type DigestProgress } from "../agent/subagents/material-digest.ts";
import { MATERIAL_DIGEST_FILE, MATERIAL_DIGEST_SKIP_FILE, readMaterialDigest, readMaterialDigestSkip, type MaterialDigestSkip } from "../agent/tools/material-index.ts";
import { emit } from "../core/events.ts";
import { completeOnce, type MaterialProfilerOptions } from "../agent/subagents/material-profiler.ts";
import { convertPdf } from "../agent/subagents/pdf-ops.ts";
import { joinPages } from "../agent/subagents/pdf-markdown.ts";
import { writeFileAtomicSync } from "../store/atomic-write.ts";

/**
 * WHOLE-DOCUMENT INDEX (ported from YasushikoX/learnharness, wp/3b-material-digest; owner 2026-12-03: "feed the catalog").
 * After a PDF's profile is written, its text pages (pdfjs, `--- Page N ---` markers) are split into parts of about 8k
 * tokens and each part is indexed (terms with definitions and pages, concepts, figures) on the same vision slot as the
 * profiler. The digest is stored beside the material as digest.json and used by material_search as an index of terms.
 * The material's profile, the source catalog and the prompts are NOT changed (the digest's own profile is not used).
 * A PDF without a text layer (scans) gets no digest.
 * Every device builds its own (owner, 2026-12-03: "build on arrival", existing PDFs too): a ready PDF whose source file is
 * on this device and which has no digest is queued when its course's sources are next used for a turn (queueMissingDigests).
 * One digest runs at a time per process; each material is tried once per process.
 */
/** Longer PDFs are not indexed (each part is one model call). */
export const DIGEST_MAX_PAGES = 1500;
/** The text source this module feeds the digest: pdfjs page text (the digest keys a stored copy on it). */
const CONVERTER = "pdfjs";
const CONVERTER_VERSION = "1";

/** The call's signal with the per-part time limit added: a timeout is not an abort of the run, so the part is recorded as
 *  failed and the run goes on. */
function withTimeout(signal: AbortSignal | undefined): AbortSignal {
	const limit = AbortSignal.timeout(DIGEST_PART_TIMEOUT_MS);
	return signal ? AbortSignal.any([signal, limit]) : limit;
}

/** Index one PDF material and store its digest. Returns the digest, or null when the PDF has no usable text layer or is too
 *  long. A stored digest of the same file is reused. Throws on a model or read failure (the caller logs it). */
export async function digestPdfMaterial(
	ownerId: string,
	material: LessonMaterial,
	store: MaterialStore,
	model: MaterialProfilerOptions,
	onPart?: (part: { i: number; n: number }) => void,
): Promise<MaterialDigest | null> {
	if (material.kind !== "pdf") return null;
	const bytes = fs.readFileSync(/* turbopackIgnore: true */ store.filePath(ownerId, material));
	const sourceHash = createHash("sha256").update(bytes).digest("hex");
	const stored = readMaterialDigest(ownerId, material.id, store);
	if (stored && stored.sourceHash === sourceHash && stored.converter === CONVERTER && stored.converterVersion === CONVERTER_VERSION) return stored;
	if (readMaterialDigestSkip(ownerId, material.id, store)?.sourceHash === sourceHash) return null;
	const converted = await convertPdf(new Uint8Array(bytes), DIGEST_MAX_PAGES, { signal: model.abortSignal });
	if (converted.kind !== "converted") return null;
	const content = joinPages(converted.pages);
	if (!content.trim()) {
		// a scan: no page has text. The marker syncs, so no device tries it again (owner, 2026-12-03)
		const skip: MaterialDigestSkip = { reason: "no_text", sourceHash };
		writeFileAtomicSync(store.auxPath(ownerId, material.id, MATERIAL_DIGEST_SKIP_FILE), JSON.stringify(skip));
		return null;
	}
	const digest = await digestMaterial(content, {
		...(onPart ? { onProgress: (p: DigestProgress) => p.stage === "part" && onPart({ i: p.part, n: p.parts }) } : {}),
		complete: (request, signal) =>
			completeOnce(
				{ ...model, abortSignal: withTimeout(signal ?? model.abortSignal) },
				request.system,
				[{ type: "text", text: request.user }],
				request.kind === "profile" ? "the model returned no profile" : "the model returned no index notes",
			),
		sourceHash,
		converter: CONVERTER,
		converterVersion: CONVERTER_VERSION,
		sourcePageCount: converted.pages.length,
		name: material.name,
		...(model.abortSignal ? { signal: model.abortSignal } : {}),
	});
	writeFileAtomicSync(store.auxPath(ownerId, material.id, MATERIAL_DIGEST_FILE), JSON.stringify(digest));
	return digest;
}

/**
 * THE QUEUE (owner, 2026-12-03: "if it happens in the background, it should show as a background agent"). An explicit
 * list plus the running entry, so the Background agents dock can show it per owner (course or lesson), END can drop one
 * owner's entries, the Android idle check counts it as work (busy.ts), and Index now can queue again. Each entry has its
 * own AbortController. Every change announces `activity-changed`.
 */
/** The longest one indexing model call may take (owner, 2026-12-03: 5 minutes). A part that runs over is recorded as a failed
 *  part (the PDF stays on the not-indexed list) and the queue moves on. */
export const DIGEST_PART_TIMEOUT_MS = 5 * 60_000;

interface DigestEntry {
	key: string;
	ownerId: string;
	material: LessonMaterial;
	store: MaterialStore;
	model: () => MaterialProfilerOptions | undefined;
	controller: AbortController;
	/** The part being indexed, 1-based, once the run has started its parts. */
	part?: { i: number; n: number };
}

/** One owner's run of PDFs since its queue last went empty: for "indexing 3 of 14" and the elapsed time. */
interface OwnerBatch {
	startedAt: number;
	total: number;
	done: number;
	/** At least one PDF in this batch produced a digest. */
	produced?: boolean;
}

const BATCH_LISTENERS = Symbol.for("lh.materialDigestBatchListeners");
function batchListeners(): Set<(ownerId: string) => void> {
	const g = globalThis as { [BATCH_LISTENERS]?: Set<(ownerId: string) => void> };
	return (g[BATCH_LISTENERS] ??= new Set());
}

/** Notify when an owner's digest batch finishes with at least one digest produced. Returns an unsubscribe function. */
export function onDigestBatchComplete(cb: (ownerId: string) => void): () => void {
	const set = batchListeners();
	set.add(cb);
	return () => set.delete(cb);
}

interface DigestQueueState {
	batches: Map<string, OwnerBatch>;
	attempted: Set<string>;
	waiting: DigestEntry[];
	running: DigestEntry | null;
	idle: Promise<void>;
	resolveIdle: (() => void) | null;
}

const QUEUE = Symbol.for("lh.materialDigestQueue");
function state(): DigestQueueState {
	const g = globalThis as { [QUEUE]?: DigestQueueState };
	return (g[QUEUE] ??= { batches: new Map(), attempted: new Set(), waiting: [], running: null, idle: Promise.resolve(), resolveIdle: null });
}

/** Forget the batches of owners with nothing left waiting or running. */
function pruneBatches(s: DigestQueueState): void {
	for (const ownerId of s.batches.keys()) {
		if (s.running?.ownerId !== ownerId && !s.waiting.some((e) => e.ownerId === ownerId)) s.batches.delete(ownerId);
	}
}

function changed(): void {
	emit("activity-changed", {});
}

/** One owner's indexing, for the dock: the PDF being indexed (with its part) and how many wait behind it. */
export interface DigestOwnerActivity {
	ownerId: string;
	current: { name: string; part?: { i: number; n: number } } | null;
	waiting: number;
	/** PDFs finished and in all since this owner's queue last went empty, and when that began (ms epoch). */
	done: number;
	total: number;
	startedAt: number;
}

/** Every owner with indexing running or waiting. */
export function digestActivity(): DigestOwnerActivity[] {
	const s = state();
	const byOwner = new Map<string, DigestOwnerActivity>();
	const of = (ownerId: string) => {
		let a = byOwner.get(ownerId);
		if (!a) {
			const b = s.batches.get(ownerId);
			byOwner.set(ownerId, (a = { ownerId, current: null, waiting: 0, done: b?.done ?? 0, total: b?.total ?? 0, startedAt: b?.startedAt ?? Date.now() }));
		}
		return a;
	};
	if (s.running) of(s.running.ownerId).current = { name: s.running.material.name, ...(s.running.part ? { part: s.running.part } : {}) };
	for (const e of s.waiting) of(e.ownerId).waiting++;
	return [...byOwner.values()];
}

/** How many PDFs are being indexed or wait for it (the Android idle check). */
export function digestWorkCount(): number {
	const s = state();
	return s.waiting.length + (s.running ? 1 : 0);
}

function pump(): void {
	const s = state();
	if (s.running) return;
	const entry = s.waiting.shift();
	if (!entry) {
		s.resolveIdle?.();
		s.resolveIdle = null;
		return;
	}
	s.running = entry;
	changed();
	void runEntry(entry).then((produced) => {
		const b = state().batches.get(entry.ownerId);
		if (b) {
			b.done++;
			if (produced) b.produced = true;
		}
		const batchFinished = !state().waiting.some((e) => e.ownerId === entry.ownerId);
		const shouldNotify = batchFinished && b?.produced === true && !entry.controller.signal.aborted;
		state().running = null;
		pruneBatches(state());
		changed();
		pump();
		if (shouldNotify) {
			for (const cb of [...batchListeners()]) {
				try {
					cb(entry.ownerId);
				} catch (err) {
					console.warn(`[materials] digest batch listener failed for ${entry.ownerId}: ${err instanceof Error ? err.message : String(err)}`);
				}
			}
		}
	});
}

async function runEntry(entry: DigestEntry): Promise<boolean> {
	const base = entry.model();
	const signal = entry.controller.signal;
	if (!base || signal.aborted) return false;
	try {
		const digest = await digestPdfMaterial(entry.ownerId, entry.material, entry.store, { ...base, abortSignal: signal }, (part) => {
			entry.part = part;
			changed();
		});
		return digest !== null;
	} catch (err) {
		if (!signal.aborted) console.warn(`[materials] indexing ${entry.material.name} failed: ${err instanceof Error ? err.message : String(err)}`);
		return false;
	}
}

function enqueue(ownerId: string, material: LessonMaterial, store: MaterialStore, model: () => MaterialProfilerOptions | undefined, key: string): void {
	const s = state();
	s.attempted.add(key);
	if (s.waiting.length === 0 && !s.running) s.idle = new Promise((resolve) => (s.resolveIdle = resolve));
	s.waiting.push({ key, ownerId, material, store, model, controller: new AbortController() });
	const b = s.batches.get(ownerId);
	if (b) b.total++;
	else s.batches.set(ownerId, { startedAt: Date.now(), total: 1, done: 0 });
	changed();
	pump();
}

/** Queue one material's digest (one at a time per process, each material once per process). `model` is read when the
 *  job starts; undefined (no model configured) skips it. Failures are logged, never thrown. */
export function queueDigest(
	ownerId: string,
	material: LessonMaterial,
	store: MaterialStore,
	model: () => MaterialProfilerOptions | undefined,
): void {
	if (material.kind !== "pdf") return;
	const key = store.auxPath(ownerId, material.id, MATERIAL_DIGEST_FILE);
	if (state().attempted.has(key)) return;
	enqueue(ownerId, material, store, model, key);
}

/** A ready PDF here that has neither a digest nor a skip marker for this very file. */
function needsDigest(ownerId: string, m: LessonMaterial, store: MaterialStore): boolean {
	if (m.kind !== "pdf" || m.status !== "ready") return false;
	if (!fs.existsSync(/* turbopackIgnore: true */ store.filePath(ownerId, m))) return false; // not synced here yet: try on a later turn
	if (readMaterialDigest(ownerId, m.id, store)) return false;
	return !readMaterialDigestSkip(ownerId, m.id, store);
}

/** Queue every ready PDF of a session's materials that has its source file here and no digest yet. */
export function queueMissingDigests(
	ownerId: string,
	materials: readonly LessonMaterial[],
	store: MaterialStore,
	model: () => MaterialProfilerOptions | undefined,
): void {
	for (const m of materials) {
		if (state().attempted.has(store.auxPath(ownerId, m.id, MATERIAL_DIGEST_FILE))) continue;
		if (needsDigest(ownerId, m, store)) queueDigest(ownerId, m, store, model);
	}
}

/** Index now (owner, 2026-12-03): queue the owner's PDFs without a digest, also those tried before in this process (after an
 *  END, a failure or a stop). A PDF already waiting or running is left where it is. Returns how many were queued. */
export function queueDigestsNow(
	ownerId: string,
	materials: readonly LessonMaterial[],
	store: MaterialStore,
	model: () => MaterialProfilerOptions | undefined,
): number {
	const s = state();
	const live = new Set([...s.waiting.map((e) => e.key), ...(s.running ? [s.running.key] : [])]);
	let n = 0;
	for (const m of materials) {
		const key = store.auxPath(ownerId, m.id, MATERIAL_DIGEST_FILE);
		if (live.has(key) || !needsDigest(ownerId, m, store)) continue;
		enqueue(ownerId, m, store, model, key);
		n++;
	}
	return n;
}

/** END (owner, 2026-12-03): stop the owner's running index and drop its waiting ones. They stay tried, so only Index now (or
 *  the next start) queues them again. First reads are not touched. Returns whether anything was stopped. */
export function abortDigests(ownerId: string, materialId?: string): boolean {
	const s = state();
	const hit = (e: DigestEntry) => e.ownerId === ownerId && (materialId === undefined || e.material.id === materialId);
	const dropped = s.waiting.filter(hit);
	s.waiting = s.waiting.filter((e) => !hit(e));
	for (const e of dropped) e.controller.abort();
	const running = s.running && hit(s.running) ? s.running : null;
	running?.controller.abort();
	const b = s.batches.get(ownerId);
	if (b) b.total -= dropped.length;
	pruneBatches(s);
	if (dropped.length > 0 && !running) {
		changed();
		pump();
	}
	return dropped.length > 0 || running !== null;
}

/** Test seam: forget which materials were tried, and wait for the queue. */
export async function drainDigestQueueForTests(): Promise<void> {
	await state().idle;
	state().attempted.clear();
}
