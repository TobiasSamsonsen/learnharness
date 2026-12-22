import type { SketchStroke } from "./contracts/sketch.ts";
import { strokesJson } from "./ink-bridge.ts";
import { newSketchId, parseSketchPayload, SketchPayloadError, withoutStrokes } from "./sketch.ts";

/** A page's unsent ink as it is stored, in the browser and on the server. Usually the new strokes alone. Once sent ink has been
 *  edited it is the whole page: `thawed` names the sent page it came from, and its strokes are marked `fresh: false`. */
export interface InkDraft {
	strokes: SketchStroke[];
	thawed?: string;
	/** An edited page has something to send even when no stroke is new: one was erased. */
	edited?: boolean;
}

/** The stored text of a draft: a list of strokes, or for an edited page an object that also says which ones were sent. */
export function inkDraftText(draft: InkDraft): string {
	if (draft.thawed === undefined) return strokesJson(draft.strokes);
	const sent = draft.strokes.flatMap((s, i) => (s.fresh === false ? [i] : []));
	return `{"thawed":${JSON.stringify(draft.thawed)},"strokes":${strokesJson(draft.strokes)},"sent":${JSON.stringify(sent)}${draft.edited ? `,"edited":true` : ""}}`;
}

/** Read a stored draft with the same checks a submit gets. Throws when it is damaged or holds nothing. */
export function parseInkDraft(text: string): InkDraft {
	const read = (strokes: unknown) => parseSketchPayload({ id: newSketchId(), producer: "web-canvas", strokes }).strokes;
	const value: unknown = JSON.parse(text);
	if (Array.isArray(value)) return { strokes: read(value) };
	const { thawed, strokes, sent, edited } = (value ?? {}) as { thawed?: unknown; strokes?: unknown; sent?: unknown; edited?: unknown };
	if (typeof thawed !== "string" || !Array.isArray(strokes) || !Array.isArray(sent)) throw new SketchPayloadError("draft is invalid");
	const old = new Set(sent as unknown[]);
	const clean = strokes.length === 0 ? [] : read(strokes); // everything erased
	return { strokes: clean.map((s, i) => (old.has(i) ? { ...s, fresh: false } : s)), thawed, ...(edited === true ? { edited: true } : {}) };
}

/** What is left of a draft once `sent` (strokeKey) went out; null when nothing is. An edited page that changed since stays a
 *  whole page, with the strokes that went out marked as sent: taking them away would bring erased ink back. Pure. */
export function settleInkDraft(draft: InkDraft, sent: readonly string[]): InkDraft | null {
	const rest = withoutStrokes(draft.strokes, sent);
	if (draft.thawed === undefined) return rest.length === 0 ? null : { strokes: rest };
	if (rest.length === 0 && draft.strokes.length === sent.length) return null;
	const unsent = new Set(rest);
	return { thawed: draft.thawed, edited: true, strokes: draft.strokes.map((s) => (unsent.has(s) || s.fresh === false ? s : { ...s, fresh: false })) };
}
