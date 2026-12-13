import fs from "node:fs";
import type { MaterialDigest } from "../../core/contracts/material-digest.ts";
import { normalizeName } from "../../core/glossary.ts";
import type { MaterialStore } from "../../core/ports.ts";
import { parseStoredDigest } from "../subagents/material-digest.ts";

/** A PDF's whole-document index (server/material-digest-run.ts writes it; ported from YasushikoX/learnharness). */
export const MATERIAL_DIGEST_FILE = "digest.json";

/** The stored digest of a material, or null (none yet, another version, or unreadable). */
export function readMaterialDigest(ownerId: string, materialId: string, store: MaterialStore): MaterialDigest | null {
	let raw: string;
	try {
		raw = fs.readFileSync(/* turbopackIgnore: true */ store.auxPath(ownerId, materialId, MATERIAL_DIGEST_FILE), "utf8");
	} catch {
		return null;
	}
	try {
		const parsed = parseStoredDigest(JSON.parse(raw));
		return parsed.ok ? parsed.digest : null;
	} catch {
		return null;
	}
}

/** A PDF that cannot be indexed (owner, 2026-12-03): written beside the material instead of a digest, and synced, so no
 *  device retries it and the course page lists it apart. no_text: a scan, no page has a text layer. */
export const MATERIAL_DIGEST_SKIP_FILE = "digest-skip.json";

export interface MaterialDigestSkip {
	reason: "no_text";
	/** sha256 of the PDF it was found for: a replaced file is tried again. */
	sourceHash: string;
}

/** The stored skip marker of a material, or null (none, or unreadable). */
export function readMaterialDigestSkip(ownerId: string, materialId: string, store: MaterialStore): MaterialDigestSkip | null {
	try {
		const raw = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ store.auxPath(ownerId, materialId, MATERIAL_DIGEST_SKIP_FILE), "utf8")) as Partial<MaterialDigestSkip>;
		return raw.reason === "no_text" && typeof raw.sourceHash === "string" ? { reason: raw.reason, sourceHash: raw.sourceHash } : null;
	} catch {
		return null;
	}
}

const MAX_INDEX_LINES = 12;

/** Index lines for material_search: terms of the given digests whose name, alias or symbol matches the query (either
 *  contains the other, after normalising), with the material's definition and pages. Pure. */
export function digestIndexLines(entries: readonly { name: string; digest: MaterialDigest }[], query: string): string[] {
	const q = normalizeName(query).toLowerCase();
	if (q.length < 2) return [];
	const out: string[] = [];
	for (const { name, digest } of entries) {
		for (const t of digest.terms) {
			const names = [t.term, ...t.aliases, ...t.symbols].map((n) => n.toLowerCase());
			if (!names.some((n) => n === q || (n.length >= 3 && q.includes(n)) || (q.length >= 3 && n.includes(q)))) continue;
			const pages = [...new Set(t.occurrences.map((o) => o.page))].slice(0, 8);
			const more = t.occurrenceCount > t.occurrences.length || pages.length === 8 ? ", …" : "";
			const def = t.definition !== null ? ` — "${t.definition}" (p. ${t.definitionPage})` : "";
			out.push(`[${name}, index] ${t.term}${t.tier === "core" ? " (core)" : ""}${def}; on pp. ${pages.join(", ")}${more}`);
			if (out.length >= MAX_INDEX_LINES) return out;
		}
	}
	return out;
}
