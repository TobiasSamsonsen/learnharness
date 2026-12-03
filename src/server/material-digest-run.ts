import { createHash } from "node:crypto";
import fs from "node:fs";
import type { MaterialDigest } from "../core/contracts/material-digest.ts";
import type { LessonMaterial } from "../core/materials.ts";
import type { MaterialStore } from "../core/ports.ts";
import { digestMaterial } from "../agent/subagents/material-digest.ts";
import { MATERIAL_DIGEST_FILE, readMaterialDigest } from "../agent/tools/material-index.ts";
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
 * A PDF without a text layer (scans) gets no digest. Only PDFs added after this change are indexed.
 */
/** Longer PDFs are not indexed (each part is one model call). */
export const DIGEST_MAX_PAGES = 1500;
/** The text source this module feeds the digest: pdfjs page text (the digest keys a stored copy on it). */
const CONVERTER = "pdfjs";
const CONVERTER_VERSION = "1";

/** Index one PDF material and store its digest. Returns the digest, or null when the PDF has no usable text layer or is too
 *  long. A stored digest of the same file is reused. Throws on a model or read failure (the caller logs it). */
export async function digestPdfMaterial(
	ownerId: string,
	material: LessonMaterial,
	store: MaterialStore,
	model: MaterialProfilerOptions,
): Promise<MaterialDigest | null> {
	if (material.kind !== "pdf") return null;
	const bytes = fs.readFileSync(store.filePath(ownerId, material));
	const sourceHash = createHash("sha256").update(bytes).digest("hex");
	const stored = readMaterialDigest(ownerId, material.id, store);
	if (stored && stored.sourceHash === sourceHash && stored.converter === CONVERTER && stored.converterVersion === CONVERTER_VERSION) return stored;
	const converted = await convertPdf(new Uint8Array(bytes), DIGEST_MAX_PAGES, { signal: model.abortSignal });
	if (converted.kind !== "converted") return null;
	const content = joinPages(converted.pages);
	if (!content.trim()) return null;
	const digest = await digestMaterial(content, {
		complete: (request, signal) =>
			completeOnce(
				{ ...model, abortSignal: signal ?? model.abortSignal },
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
