import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { PATHS } from "../../config.ts";
import { writeFileAtomicSync } from "./atomic-write.ts";

/**
 * Unsent typed work on disk (2026-12-25): the twin of ink-drafts.ts for the lines typed on a problem.
 *
 *   work-drafts/<sha256 of the problem's call id>.json   { "text": "…" }
 *
 * The browser keeps the text in localStorage, which belongs to one origin. The desktop app starts on a new port, so a new
 * origin, every time: without this copy the typed work was gone after a restart. Never synced, pruned by age.
 */

export const WORK_DRAFT_MAX_CHARS = 200_000;
export const WORK_DRAFT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

const fileOf = (problem: string): string => path.join(/* turbopackIgnore: true */ PATHS.workDrafts, `${createHash("sha256").update(problem).digest("hex")}.json`);

export function saveWorkDraft(problem: string, text: string): void {
	if (text.length > WORK_DRAFT_MAX_CHARS) throw new Error("work draft too large");
	if (text === "") return deleteWorkDraft(problem);
	fs.mkdirSync(/* turbopackIgnore: true */ PATHS.workDrafts, { recursive: true });
	writeFileAtomicSync(fileOf(problem), JSON.stringify({ text }));
	pruneWorkDrafts();
}

export function readWorkDraft(problem: string): string | null {
	try {
		const raw = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ fileOf(problem), "utf8")) as { text?: unknown } | null;
		return typeof raw?.text === "string" && raw.text !== "" ? raw.text : null;
	} catch {
		return null;
	}
}

export function deleteWorkDraft(problem: string): void {
	try {
		fs.rmSync(/* turbopackIgnore: true */ fileOf(problem), { force: true });
	} catch {
		// not removable: pruned by age
	}
}

let lastPrune = 0;
/** Remove drafts older than the age limit (at most once an hour). */
export function pruneWorkDrafts(now = Date.now(), maxAge = WORK_DRAFT_MAX_AGE_MS): void {
	if (now - lastPrune < 3_600_000 && maxAge === WORK_DRAFT_MAX_AGE_MS) return;
	lastPrune = now;
	try {
		for (const name of fs.readdirSync(/* turbopackIgnore: true */ PATHS.workDrafts)) {
			if (!name.endsWith(".json")) continue;
			const file = path.join(/* turbopackIgnore: true */ PATHS.workDrafts, name);
			if (now - fs.statSync(/* turbopackIgnore: true */ file).mtimeMs > maxAge) fs.rmSync(/* turbopackIgnore: true */ file, { force: true });
		}
	} catch {
		// no folder yet
	}
}
