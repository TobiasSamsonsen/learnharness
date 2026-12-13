/**
 * The class glossary (ported 2026-12-03 from YasushikoX/learnharness b6952958, server/material-indexing.ts
 * courseGlossary), read over this fork's layout: each PDF's digest.json beside it (agent/tools/material-index.ts),
 * shared by sync so every device sees the same terms. No model call. A digest is taken as it is stored; the device
 * that built it checked it against the PDF (server/material-digest-run.ts), and a device without the PDF cannot.
 */
import fs from "node:fs";
import type { LessonMaterial } from "../core/materials.ts";
import type { MaterialDigest } from "../core/contracts/material-digest.ts";
import { mergeGlossary, type Glossary, type GlossaryCitation, type GlossaryEntry } from "../core/glossary.ts";
import type { MaterialStore } from "../core/ports.ts";
import { failedBatchesOf } from "../agent/subagents/material-digest.ts";
import { MATERIAL_DIGEST_FILE, MATERIAL_DIGEST_SKIP_FILE, readMaterialDigest, readMaterialDigestSkip } from "../agent/tools/material-index.ts";
import { stores } from "./stores.ts";

/** A material a glossary citation resolves to. */
export interface GlossaryMaterialRef {
	id: string;
	name: string;
}

/** A citation with its document resolved to the course's materials (usually one; two when the same document was added twice). */
export interface CourseGlossaryCitation extends GlossaryCitation {
	materials: GlossaryMaterialRef[];
}

export interface CourseGlossaryEntry extends GlossaryEntry {
	citations: CourseGlossaryCitation[];
}

/** Why a material is missing from the glossary, or only partly in it. */
export interface CourseGlossaryGap extends GlossaryMaterialRef {
	kind: LessonMaterial["kind"];
	/**
	 * no_digest: never indexed (not a PDF, its conversion failed, still being read, or indexing failed); outdated: its
	 * digest is of another version or no longer matches content.md, the converter or the indexer (left out until it is
	 * indexed again); invalid: its digest.json is not a valid digest (truncated or edited; left out, indexed again on the
	 * next read); failed_batches: merged, but parts of it could not be indexed.
	 */
	reason: "no_digest" | "outdated" | "invalid" | "failed_batches";
	/** invalid: what the loader found. */
	detail?: string;
	/** failed_batches: the pages that are missing, per failed part. */
	failedPages?: { pageStart: number; pageEnd: number; pages: number[] }[];
}

/**
 * A course's glossary: mergeGlossary of its materials' current digests (entries by exact id, every occurrence kept,
 * likely duplicates only suggested, same-source conflicts reported), with citations resolved to materials.
 */
export interface CourseGlossary extends Glossary {
	terms: Record<string, CourseGlossaryEntry>;
	/** The materials whose digests were merged. */
	indexed: (GlossaryMaterialRef & { sourceHash: string })[];
	/** Materials missing from the glossary or only partly in it: when this is not empty, the glossary is incomplete. */
	incomplete: CourseGlossaryGap[];
	/** PDFs that can never be indexed (scans without text, digest-skip.json): left out of `incomplete` (owner, 2026-12-03). */
	unindexable: GlossaryMaterialRef[];
}

/** What the glossary reads of one PDF material: its digest, or why it has none. */
type MaterialGlossaryRead = { digest: MaterialDigest } | { reason: "no_digest" | "no_text" };

/** How many materials' reads the glossary cache keeps (least recently used first out). */
export const GLOSSARY_CACHE_MAX = 512;
const glossaryReads = new Map<string, { stamp: string; read: MaterialGlossaryRead }>();

/** digest.json's identity for the cache: modification time, size and inode ("-" when it is missing). */
function fileStamp(file: string): string {
	try {
		const s = fs.statSync(/* turbopackIgnore: true */ file);
		return `${s.mtimeMs}:${s.size}:${s.ino}`;
	} catch {
		return "-";
	}
}

function readForGlossary(ownerId: string, materialId: string, store: MaterialStore): MaterialGlossaryRead {
	const digest = readMaterialDigest(ownerId, materialId, store);
	if (digest) return { digest };
	return readMaterialDigestSkip(ownerId, materialId, store) ? { reason: "no_text" } : { reason: "no_digest" };
}

function cachedReadForGlossary(ownerId: string, materialId: string, store: MaterialStore): MaterialGlossaryRead {
	const key = store.auxPath(ownerId, materialId, MATERIAL_DIGEST_FILE);
	const stamp = `${fileStamp(key)}|${fileStamp(store.auxPath(ownerId, materialId, MATERIAL_DIGEST_SKIP_FILE))}`;
	const hit = glossaryReads.get(key);
	glossaryReads.delete(key);
	if (hit && hit.stamp === stamp) {
		glossaryReads.set(key, hit);
		return hit.read;
	}
	const read = readForGlossary(ownerId, materialId, store);
	glossaryReads.set(key, { stamp, read });
	while (glossaryReads.size > GLOSSARY_CACHE_MAX) glossaryReads.delete(glossaryReads.keys().next().value!);
	return read;
}

/** Empty the glossary cache (tests). */
export function clearCourseGlossaryCache(): void {
	glossaryReads.clear();
}

/**
 * The class glossary of a course, built on every call from the digests on disk (no model call), each read cached
 * until its digest.json changes. Null for an unknown course.
 */
export function courseGlossary(courseId: string, store: MaterialStore = stores.materialStore, opts: { cache?: boolean } = {}): CourseGlossary | null {
	if (!stores.courseStore.getCourse(courseId)) return null;
	const indexed: CourseGlossary["indexed"] = [];
	const incomplete: CourseGlossaryGap[] = [];
	const unindexable: GlossaryMaterialRef[] = [];
	const digests: MaterialDigest[] = [];
	for (const m of store.list(courseId)) {
		const ref = { id: m.id, name: m.name };
		const read: MaterialGlossaryRead = m.kind !== "pdf" ? { reason: "no_digest" } : opts.cache === false ? readForGlossary(courseId, m.id, store) : cachedReadForGlossary(courseId, m.id, store);
		if (!("digest" in read)) {
			if (read.reason === "no_text") unindexable.push(ref);
			else incomplete.push({ ...ref, kind: m.kind, reason: read.reason });
			continue;
		}
		const digest = read.digest;
		digests.push(digest);
		indexed.push({ ...ref, sourceHash: digest.sourceHash });
		const failed = failedBatchesOf(digest);
		if (failed.length > 0) {
			incomplete.push({ ...ref, kind: m.kind, reason: "failed_batches", failedPages: failed.map((b) => ({ pageStart: b.pageStart, pageEnd: b.pageEnd, pages: [...b.pages] })) });
		}
	}
	const glossary = mergeGlossary(digests);
	const materialsOf = (sourceHash: string) => indexed.filter((m) => m.sourceHash === sourceHash).map(({ id, name }) => ({ id, name }));
	const terms = Object.fromEntries(
		Object.entries(glossary.terms).map(([id, entry]) => [id, { ...entry, citations: entry.citations.map((c) => ({ ...c, materials: materialsOf(c.sourceHash) })) }]),
	);
	return { ...glossary, terms, indexed, incomplete, unindexable };
}
