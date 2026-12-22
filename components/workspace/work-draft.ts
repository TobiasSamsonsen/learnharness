/** Typed work per problem, on this device (2026-12-22): the page says "your work is saved", for typing as for ink. A small
 *  ring of the newest problems; storage that is full or missing only costs the convenience. */
const KEY = "lh:work-drafts";
const KEEP = 24;

type Drafts = Array<[string, string]>;

function read(): Drafts {
	try {
		const raw: unknown = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? "[]");
		return Array.isArray(raw) ? raw.filter((d): d is [string, string] => Array.isArray(d) && typeof d[0] === "string" && typeof d[1] === "string") : [];
	} catch {
		return [];
	}
}

export function readWorkDraft(problem: string): string {
	return read().find(([id]) => id === problem)?.[1] ?? "";
}

export function writeWorkDraft(problem: string, text: string): void {
	const rest = read().filter(([id]) => id !== problem);
	try {
		globalThis.localStorage?.setItem(KEY, JSON.stringify([...(text === "" ? [] : [[problem, text]]), ...rest].slice(0, KEEP)));
	} catch {
		// keeping a draft is a convenience
	}
}
