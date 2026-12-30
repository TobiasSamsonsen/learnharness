import { createHash } from "node:crypto";
import { emit } from "../core/events.ts";
import { planSketch } from "../core/sketch.ts";
import type { SketchPayload, SketchStroke } from "../core/contracts/sketch.ts";
import {
	chooseBlock,
	editBlock,
	layoutBlocks,
	noteMarkdown,
	planReading,
	readBlock,
	strokesInBox,
	unreadBlock,
	type FreshBlock,
	type NoteBlock,
	type NoteText,
} from "../core/lecture-note-page.ts";
import { readState, type NoteDigest } from "../core/lecture-note-text.ts";
import { noteLabel, strokeBox, type NoteReadStatus } from "../core/lecture-notes.ts";
import { resolveRoleSpec } from "../core/settings-resolution.ts";
import { piEngineForSpec } from "../agent/models.ts";
import { labelLecture, transcribeBlock } from "../agent/subagents/note-transcriber.ts";
import * as notes from "../store/lecture-notes.ts";
import { renderSketchImages } from "./sketches.ts";
import { stores } from "./stores.ts";

/**
 * Reading lecture notes to text (owner plan, 2026-12-30, docs/lecture-note-text-plan.md). The whole of a note's ink is laid out by
 * where it stands and cut into page-like blocks (core/lecture-note-page.ts); a block whose ink changed is read again whole, the
 * others keep their text; the result is one Markdown file per lecture, and the lecture's lines for the tutor's index.
 *
 * When: 30 minutes after the note was left, so a break never causes a reading. readDueNotes runs on a start and every minute, so it
 * covers an app opened again and one that stayed open. Only the device that wrote the ink reads it; the others get the text by sync.
 * What the learner corrected is never replaced: when its ink changed, both versions are kept until they choose.
 */

type Engine = ReturnType<typeof piEngineForSpec>;

export const READ_AFTER_MS = 30 * 60_000;
/** A note counts as open until it is left, but no longer than this after its last sign of life (a closed browser tab never says it left). */
const OPEN_MAX_MS = 2 * 60 * 60_000;
/** Notes read in the old way are read again once, after the app has been up this long: the sync has then brought what other devices read. */
const OLD_NOTES_AFTER_MS = 5 * 60_000;

interface ReadingState {
	reading: Map<string, Promise<void>>;
	lastError: Map<string, string>;
	/** A failed note is not tried again before this. */
	retryAt: Map<string, number>;
	/** The notes open on a canvas, with their last sign of life. */
	open: Map<string, number>;
	startedAt: number;
	/** The notes still to be read again (null: not looked up yet). */
	old: { courseId: string; noteId: string }[] | null;
	busy: boolean;
}

/** One per process: Next gives the start-up hook and the routes their own copies of this module. */
function state(): ReadingState {
	const g = globalThis as Record<symbol, ReadingState | undefined>;
	return (g[Symbol.for("learnharness.lecture-note-reading")] ??= { reading: new Map(), lastError: new Map(), retryAt: new Map(), open: new Map(), startedAt: Date.now(), old: null, busy: false });
}

const key = (courseId: string, noteId: string) => `${courseId}/${noteId}`;

export const NO_VISION_MODEL = "no vision model is configured (Settings → Models and agent: the vision slot reads handwriting)";
const NOT_DRAWN = "a part of the notes is too large to be read";

const engineOf = (): Engine | null => {
	const spec = resolveRoleSpec("pdfReader", stores.settingsStore.readSettings());
	return spec ? piEngineForSpec(spec) : null;
};

/** Is every segment of this note read in the form from before notes.md? */
function readTheOldWay(courseId: string, noteId: string): boolean {
	const trs = notes.readTranscripts(courseId, noteId);
	return trs.size > 0 && notes.readSegmentFiles(courseId, noteId).every((s) => readState(trs.get(s.id), notes.segmentFingerprint(courseId, noteId, s.id)) !== "unread");
}

/** How far a note has been read, for the course page's card and the Text view. */
export function noteReadStatus(courseId: string, noteId: string): NoteReadStatus {
	if (notes.readSegmentFiles(courseId, noteId).length === 0) return "none";
	const s = state();
	if (s.reading.has(key(courseId, noteId))) return "reading";
	const doc = notes.readNoteText(courseId, noteId);
	if (doc ? doc.ink === notes.noteFingerprint(courseId, noteId) && doc.blocks.every((b) => b.ink !== "") : readTheOldWay(courseId, noteId)) return "read";
	return s.lastError.has(key(courseId, noteId)) ? "error" : "unread";
}

export function noteReadError(courseId: string, noteId: string): string | undefined {
	return state().lastError.get(key(courseId, noteId));
}

/** The images of some strokes, split top from bottom until each part fits the render (the 6-tile limit). null: one stroke is too much. */
async function imagesFor(strokes: SketchStroke[]): Promise<{ data: string; mimeType: string }[][] | null> {
	if (strokes.length === 0) return [];
	const payload: SketchPayload = { id: "sk_lecture_read", producer: "web-canvas", strokes };
	try {
		planSketch(payload);
	} catch {
		if (strokes.length < 2) return null;
		const middle = (s: SketchStroke) => { const b = strokeBox(s.points); return b.y0 + b.y1; };
		const sorted = [...strokes].sort((a, b) => middle(a) - middle(b));
		const mid = Math.floor(sorted.length / 2);
		const [a, b] = await Promise.all([imagesFor(sorted.slice(0, mid)), imagesFor(sorted.slice(mid))]);
		return a && b ? [...a, ...b] : null;
	}
	return [await renderSketchImages(payload)];
}

const allStrokes = (courseId: string, noteId: string) => notes.readSegments(courseId, noteId).flatMap((s) => s.strokes);

/** The handwriting a block was read from, as the model sees it (for `lecture_note_read` with an image). */
export async function blockImages(courseId: string, noteId: string, blockId: string): Promise<{ data: string; mimeType: string }[]> {
	const strokes = blockStrokes(courseId, noteId, blockId);
	return strokes ? ((await imagesFor(strokes)) ?? []).flat() : [];
}

/** The ink that stands where a block was read. null: no such block. */
export function blockStrokes(courseId: string, noteId: string, blockId: string): SketchStroke[] | null {
	const block = notes.readNoteText(courseId, noteId)?.blocks.find((b) => b.id === blockId);
	return block ? strokesInBox(allStrokes(courseId, noteId), block.box) : null;
}

const hashOf = (strokes: readonly SketchStroke[]) =>
	createHash("sha1").update(JSON.stringify(strokes.map(({ id: _id, seg: _seg, ...ink }) => ink))).digest("hex").slice(0, 16);

/** The corrections made to the readings from before notes.md, as blocks where their ink stands. */
function oldCorrections(courseId: string, noteId: string): NoteBlock[] {
	const trs = notes.readTranscripts(courseId, noteId);
	return notes.readSegments(courseId, noteId).flatMap((seg) => {
		const tr = trs.get(seg.id);
		if (!tr?.edited || seg.strokes.length === 0) return [];
		const boxes = seg.strokes.map((s) => strokeBox(s.points));
		const box = { x0: Math.min(...boxes.map((b) => b.x0)), y0: Math.min(...boxes.map((b) => b.y0)), x1: Math.max(...boxes.map((b) => b.x1)), y1: Math.max(...boxes.map((b) => b.y1)) };
		return [{ id: seg.id, ink: "", box, text: "", kept: tr.text, keptPart: true as const, at: tr.at }];
	});
}

async function readOneBlock(strokes: SketchStroke[], ctx: { title: string; date: string; previous?: string }, engine: Engine): Promise<string | null> {
	const parts = await imagesFor(strokes);
	if (parts === null) return null;
	const out: string[] = [];
	for (const images of parts) out.push(await transcribeBlock({ ...ctx, images, previous: out[out.length - 1] ?? ctx.previous }, { engine }));
	return out.join("\n\n");
}

async function readNote(courseId: string, noteId: string, force: ReadonlySet<string> | "all" | null): Promise<void> {
	const note = notes.getNote(courseId, noteId);
	if (!note) return;
	const engine = engineOf();
	if (!engine) throw new Error(NO_VISION_MODEL);
	const doc = notes.readNoteText(courseId, noteId);
	const ink = notes.noteFingerprint(courseId, noteId); // before the ink is loaded: writing that comes in meanwhile leaves the note unread
	const before = doc?.blocks ?? oldCorrections(courseId, noteId);
	const now: (FreshBlock & { strokes: SketchStroke[] })[] = layoutBlocks(allStrokes(courseId, noteId), doc ? before.map((b) => b.box) : []).map((b) => {
		const hash = hashOf(b.strokes);
		return { id: `b${hash.slice(0, 10)}`, ink: hash, box: b.box, strokes: b.strokes };
	});
	const at = () => new Date().toISOString();
	const blocks: NoteBlock[] = [];
	let failure: unknown = null;
	let read = 0;
	for (const step of planReading(before, now, force)) {
		if ("keep" in step) {
			blocks.push(step.keep);
			continue;
		}
		const { id, ink: hash, box, strokes } = step.block;
		let text: string | null = null;
		// a model that failed is not asked again for the rest: what was read so far is kept
		if (!(failure instanceof Error)) {
			try {
				text = await readOneBlock(strokes, { title: noteLabel(note), date: note.date, previous: blocks[blocks.length - 1]?.text }, engine);
				if (text === null) failure = NOT_DRAWN;
				else read++;
			} catch (err) {
				failure = err instanceof Error ? err : new Error(String(err));
			}
		}
		blocks.push(text === null ? unreadBlock({ id, ink: hash, box }, step.from, at()) : readBlock({ id, ink: hash, box }, step.from, text, at()));
	}
	// a first reading that failed half-way must not stand in for a complete one in the old form, nor an empty one for nothing
	if (failure !== null && (read === 0 || (!doc && notes.readTranscripts(courseId, noteId).size > 0))) throw failure instanceof Error ? failure : new Error(String(failure));
	if (!notes.writeNoteText(courseId, noteId, { v: 1, ink, blocks, at: at() })) return;
	await relabel(courseId, noteId, engine);
	if (failure !== null) throw failure instanceof Error ? failure : new Error(String(failure));
}

/** Remake the lecture's title and index lines when its text is not the one they were made from. */
async function relabel(courseId: string, noteId: string, engine: Engine): Promise<void> {
	const note = notes.getNote(courseId, noteId);
	const doc = notes.readNoteText(courseId, noteId);
	if (!note || !doc) return;
	const text = doc.blocks.length === 0 ? "" : noteMarkdown({ title: "", date: "" }, doc.blocks).slice(1).trim();
	const from = [createHash("sha1").update(text).digest("hex").slice(0, 16)];
	const have = notes.readDigest(courseId, noteId);
	if (have?.from.join("|") === from.join("|")) return;
	const language = stores.courseStore.getCourse(courseId)?.language === "nb" ? "Norwegian (Bokmål)" : "English";
	const out = await labelLecture({ title: note.title, date: note.date, text, language }, { engine });
	if (!notes.getNote(courseId, noteId)) return;
	const digest: NoteDigest = { text: out.digest, ...(out.stressed ? { stressed: out.stressed } : {}), ...(out.hard ? { hard: out.hard } : {}), from, at: new Date().toISOString() };
	notes.writeDigest(courseId, noteId, digest);
	if (out.topic) notes.setNoteTopic(courseId, noteId, out.topic);
}

/**
 * Read what changed in a note now (or, with `force`, the blocks named, or all). One reading per note at a time. Resolves when done; a
 * failure is kept for the card (noteReadError) and the note stays pending.
 */
export function readLectureNote(courseId: string, noteId: string, force: ReadonlySet<string> | "all" | null = null): Promise<void> {
	const s = state();
	const k = key(courseId, noteId);
	const live = s.reading.get(k);
	if (live) return live;
	s.lastError.delete(k);
	s.retryAt.delete(k);
	const run = (async () => {
		try {
			await readNote(courseId, noteId, force);
			// ink written during the reading leaves the note pending
			const doc = notes.readNoteText(courseId, noteId);
			if (!doc || doc.ink === notes.noteFingerprint(courseId, noteId)) notes.clearPending(courseId, noteId);
		} catch (err) {
			s.lastError.set(k, err instanceof Error ? err.message : String(err));
			s.retryAt.set(k, Date.now() + READ_AFTER_MS);
		}
	})().finally(() => {
		s.reading.delete(k);
		emit("courses-changed", {});
	});
	s.reading.set(k, run);
	emit("courses-changed", {});
	return run;
}

// ─── when ────────────────────────────────────────────────────────────────────

/** The note is on a canvas (opened, or written in just now): it is not read by itself while it is. */
export function noteOpened(courseId: string, noteId: string, now = Date.now()): void {
	state().open.set(key(courseId, noteId), now);
}

/** The learner left the note: the 30 minutes start now, if this device has ink of it to read. */
export function noteLeft(courseId: string, noteId: string, now = Date.now()): void {
	state().open.delete(key(courseId, noteId));
	if (notes.pendingNotes().some((p) => p.courseId === courseId && p.noteId === noteId)) notes.markPending(courseId, noteId, now);
}

function isOpen(k: string, now: number): boolean {
	const at = state().open.get(k);
	return at !== undefined && now - at < OPEN_MAX_MS;
}

/** The notes to read now: left 30 minutes ago or more, not open, and not just failed. Notes that are gone are forgotten. */
export function dueNotes(now = Date.now()): { courseId: string; noteId: string }[] {
	const s = state();
	return notes.pendingNotes().flatMap(({ courseId, noteId, at }) => {
		if (!notes.getNote(courseId, noteId)) {
			notes.clearPending(courseId, noteId);
			return [];
		}
		const k = key(courseId, noteId);
		return now - at >= READ_AFTER_MS && !isOpen(k, now) && (s.retryAt.get(k) ?? 0) <= now ? [{ courseId, noteId }] : [];
	});
}

/** The notes that have only readings from before notes.md (owner, 2026-12-30: each is read again once). */
function oldNotes(): { courseId: string; noteId: string }[] {
	return stores.courseStore.listCourses().flatMap(({ id: courseId }) =>
		notes.listNotes(courseId).flatMap(({ id: noteId }) =>
			notes.readNoteText(courseId, noteId) === null && notes.readTranscripts(courseId, noteId).size > 0 && notes.readSegmentFiles(courseId, noteId).length > 0 ? [{ courseId, noteId }] : [],
		),
	);
}

/** Run on a start and every minute: read the notes that are due, one at a time; when there are none, one note that was read the old way. */
export async function readDueNotes(now = Date.now()): Promise<void> {
	const s = state();
	if (s.busy) return;
	s.busy = true;
	try {
		const due = dueNotes(now);
		for (const n of due) await readLectureNote(n.courseId, n.noteId);
		if (due.length > 0 || now - s.startedAt < OLD_NOTES_AFTER_MS || !engineOf()) return;
		s.old ??= oldNotes();
		const next = s.old.shift();
		// another device may have read it meanwhile; one that fails waits for the next start
		if (next && !isOpen(key(next.courseId, next.noteId), now) && notes.getNote(next.courseId, next.noteId) && notes.readNoteText(next.courseId, next.noteId) === null) {
			await readLectureNote(next.courseId, next.noteId);
			if (noteReadError(next.courseId, next.noteId)) s.old = [];
		}
	} finally {
		s.busy = false;
	}
}

// ─── corrections ─────────────────────────────────────────────────────────────

/** Change one block's text by the learner's hand. "busy": the note is being read, and the reading would write over it. */
function changeBlock(courseId: string, noteId: string, blockId: string, change: (b: NoteBlock) => NoteBlock): "ok" | "busy" | "unknown" {
	if (state().reading.has(key(courseId, noteId))) return "busy";
	const doc = notes.readNoteText(courseId, noteId);
	if (!doc?.blocks.some((b) => b.id === blockId)) return "unknown";
	const next: NoteText = { ...doc, blocks: doc.blocks.map((b) => (b.id === blockId ? change(b) : b)) };
	notes.writeNoteText(courseId, noteId, next);
	const engine = engineOf();
	if (engine) {
		void relabel(courseId, noteId, engine)
			.then(() => emit("courses-changed", {}))
			.catch((err) => console.warn(`[lecture-notes] the index lines of ${courseId}/${noteId} could not be remade:`, err));
	}
	emit("courses-changed", {});
	return "ok";
}

export const editBlockText = (courseId: string, noteId: string, blockId: string, text: string) => changeBlock(courseId, noteId, blockId, (b) => editBlock(b, text));
export const chooseBlockText = (courseId: string, noteId: string, blockId: string, choice: "mine" | "new") => changeBlock(courseId, noteId, blockId, (b) => chooseBlock(b, choice));
