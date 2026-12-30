import * as fs from "node:fs";
import { parseSketchStroke, SketchPayloadError } from "../core/sketch.ts";
import type { SketchStroke } from "../core/contracts/sketch.ts";
import {
	SEGMENT_ID_RE,
	SEGMENT_MAX_CHARS,
	noteThumbnailSvg,
	type LectureNote,
	type LectureNoteListItem,
} from "../core/lecture-notes.ts";
export type { LectureNoteListItem };
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { lectureNoteTools } from "../agent/tools/lecture-notes.ts";
import { blockText, noteMarkdown, noteSections, type NoteBlock } from "../core/lecture-note-page.ts";
import { cutDigest, lectureIndexSection, type LookupNote } from "../core/lecture-note-text.ts";
import { noteLabel, strokeBox } from "../core/lecture-notes.ts";
import * as notes from "../store/lecture-notes.ts";
import { blockImages, blockStrokes, chooseBlockText, editBlockText, noteLeft, noteOpened, noteReadError, noteReadStatus, readLectureNote as readNoteToText } from "./lecture-note-reading.ts";
import { stores } from "./stores.ts";

/**
 * Lecture notes service (fork addition, 2026-11-19): validation and orchestration over the store. Ink is validated
 * for SHAPE and SIZE only: a lecture's ink may be far larger than one answer sketch, and render limits belong to the
 * transcription split, never to a save (a refused save would lose writing).
 */

export type NoteInput = { title?: unknown; date?: unknown };

const courseExists = (courseId: string) => stores.courseStore.getCourse(courseId) !== null;


export function listLectureNotes(courseId: string): LectureNoteListItem[] | null {
	if (!courseExists(courseId)) return null;
	return notes.listNotes(courseId).map((n) => ({ ...n, inkAt: Math.round(notes.inkModifiedAt(courseId, n.id)), read: noteReadStatus(courseId, n.id) }));
}

/** The picked lecture notes of a course with their digests ("" when not read yet), for the path planner; unknown ids are
 *  skipped. */
export function lectureNoteDigests(courseId: string, noteIds: readonly string[]): Array<{ title: string; date: string; topic?: string; digest: string }> {
	if (!courseExists(courseId)) return [];
	const out: Array<{ title: string; date: string; topic?: string; digest: string }> = [];
	for (const id of new Set(noteIds)) {
		const n = notes.getNote(courseId, id);
		if (!n) continue;
		out.push({ title: noteLabel(n), date: n.date, ...(n.topic ? { topic: n.topic } : {}), digest: cutDigest(notes.readDigest(courseId, id)?.text ?? "") });
	}
	return out;
}

export function createLectureNote(courseId: string, input: NoteInput): LectureNote | null {
	if (!courseExists(courseId)) return null;
	return notes.createNote(courseId, input);
}

export function updateLectureNote(courseId: string, noteId: string, patch: NoteInput): LectureNote | null {
	return courseExists(courseId) ? notes.updateNote(courseId, noteId, patch) : null;
}

export function deleteLectureNote(courseId: string, noteId: string): boolean {
	return courseExists(courseId) && notes.deleteNote(courseId, noteId);
}

/** A note with all its ink, flat and in write order (each stroke carries its segment). The canvas asks for it: the note counts as open until it is left. */
export function readLectureNote(
	courseId: string,
	noteId: string,
): { note: LectureNote; strokes: SketchStroke[]; segments: { id: string; startedAt: number; endedAt: number }[] } | null {
	const note = courseExists(courseId) ? notes.getNote(courseId, noteId) : null;
	if (!note) return null;
	noteOpened(courseId, noteId);
	const segments = notes.readSegments(courseId, noteId);
	const strokes: SketchStroke[] = [];
	for (const seg of segments) for (const s of seg.strokes) strokes.push({ ...s, seg: seg.id });
	return { note, strokes, segments: segments.map(({ id, startedAt, endedAt }) => ({ id, startedAt, endedAt })) };
}

export type SaveResult = { ok: true } | { ok: false; status: 400 | 404 | 413; error: string };

/** Save one segment from a request body's text. Empty strokes remove the segment. */
export function saveLectureNoteSegment(courseId: string, noteId: string, segId: string, bodyText: string): SaveResult {
	if (!courseExists(courseId) || notes.getNote(courseId, noteId) === null) return { ok: false, status: 404, error: "Unknown note" };
	if (!SEGMENT_ID_RE.test(segId)) return { ok: false, status: 400, error: "Invalid segment id" };
	if (bodyText.length > SEGMENT_MAX_CHARS) return { ok: false, status: 413, error: "Segment is too large" };
	let body: { startedAt?: unknown; endedAt?: unknown; strokes?: unknown };
	try {
		body = JSON.parse(bodyText);
	} catch {
		return { ok: false, status: 400, error: "Body is not JSON" };
	}
	if (typeof body !== "object" || body === null || !Array.isArray(body.strokes)) return { ok: false, status: 400, error: "strokes must be an array" };
	if (typeof body.startedAt !== "number" || typeof body.endedAt !== "number") return { ok: false, status: 400, error: "startedAt and endedAt must be numbers" };
	let strokes: SketchStroke[];
	try {
		strokes = body.strokes.map((raw, i) => {
			const s = parseSketchStroke(raw, i);
			return { ...s, seg: segId };
		});
	} catch (e) {
		if (e instanceof SketchPayloadError) return { ok: false, status: 400, error: e.message };
		throw e;
	}
	const saved = notes.writeSegment(courseId, noteId, { id: segId, startedAt: body.startedAt, endedAt: body.endedAt, strokes });
	if (!saved) return { ok: false, status: 404, error: "Unknown note" };
	notes.markPending(courseId, noteId); // this device wrote the ink: it reads it to text once the note has been left for a while
	noteOpened(courseId, noteId);
	return { ok: true };
}

const THUMB_W = 480;
const THUMB_H = 360;

/** The overview PNG of a note, rendered once per change of its ink (cached beside it). null: unknown note or no ink. */
export async function lectureNoteThumbnail(courseId: string, noteId: string): Promise<{ png: Uint8Array; etag: string } | null> {
	const note = courseExists(courseId) ? notes.getNote(courseId, noteId) : null;
	if (!note) return null;
	const file = notes.thumbFile(courseId, noteId);
	const inkAt = notes.inkModifiedAt(courseId, noteId);
	if (inkAt === 0) return null;
	try {
		const st = fs.statSync(/* turbopackIgnore: true */ file);
		if (st.mtimeMs >= inkAt) return { png: new Uint8Array(fs.readFileSync(/* turbopackIgnore: true */ file)), etag: `"${Math.round(st.mtimeMs)}-${st.size}"` };
	} catch {
		// not rendered yet (a change to the ink removes it)
	}
	const strokes = notes.readSegments(courseId, noteId).flatMap((s) => s.strokes);
	const svg = noteThumbnailSvg(strokes, THUMB_W, THUMB_H);
	if (svg === null) return null;
	const { Resvg } = await import("@resvg/resvg-js");
	const png = new Uint8Array(new Resvg(svg, { fitTo: { mode: "width", value: THUMB_W } }).render().asPng());
	fs.writeFileSync(/* turbopackIgnore: true */ file, png);
	const st = fs.statSync(/* turbopackIgnore: true */ file);
	return { png, etag: `"${Math.round(st.mtimeMs)}-${st.size}"` };
}

/** The learner left the note: the course page refetches its row (the thumbnail follows the ink). */
export function leaveLectureNote(courseId: string, noteId: string): boolean {
	if (!courseExists(courseId) || notes.getNote(courseId, noteId) === null) return false;
	notes.touchNote(courseId, noteId);
	noteLeft(courseId, noteId);
	return true;
}

export interface NoteTextView {
	/** In page order. `text` is what stands in the file; `reading` is what was read, where the learner has a version of their own to compare it with. */
	blocks: { id: string; text: string; reading?: string; mine?: string; corrected: boolean; unread: boolean }[];
	/** The whole file, to copy. */
	markdown: string;
	digest: string;
	stressed: string;
	hard: string;
	status: ReturnType<typeof noteReadStatus>;
	/** When the text was made (ISO); absent while there is none. */
	readAt?: string;
	/** Text from before notes.md: shown until the note is read again, and not editable. */
	old: boolean;
	error?: string;
}

/** The readings from before notes.md, in the order they were written. */
function oldBlocks(courseId: string, noteId: string): NoteBlock[] {
	const trs = notes.readTranscripts(courseId, noteId);
	return notes.readSegmentFiles(courseId, noteId).flatMap(({ id }) => {
		const tr = trs.get(id);
		return tr ? [{ id, ink: tr.fingerprint, box: { x0: 0, y0: 0, x1: 0, y1: 0 }, text: tr.text, at: tr.at }] : [];
	});
}

/** A lecture's text: what the learner sees in the Text view, and the tutor opens. */
export function lectureNoteText(courseId: string, noteId: string): NoteTextView | null {
	const note = courseExists(courseId) ? notes.getNote(courseId, noteId) : null;
	if (!note) return null;
	const doc = notes.readNoteText(courseId, noteId);
	const blocks = doc?.blocks ?? oldBlocks(courseId, noteId);
	const digest = notes.readDigest(courseId, noteId);
	return {
		blocks: blocks.map((b) => ({
			id: b.id,
			text: blockText(b),
			...(b.kept !== undefined ? { mine: b.kept, reading: b.text } : {}),
			corrected: b.edited !== undefined,
			unread: b.ink === "",
		})),
		markdown: blocks.length > 0 ? noteMarkdown(note, blocks) : "",
		digest: digest?.text ?? "",
		stressed: digest?.stressed ?? "",
		hard: digest?.hard ?? "",
		status: noteReadStatus(courseId, noteId),
		...(doc ? { readAt: doc.at } : {}),
		old: doc === null && blocks.length > 0,
		error: noteReadError(courseId, noteId),
	};
}

export type BlockChange = { text: string } | { choose: "mine" | "new" };

/** The learner's correction of one block, or their choice between it and a newer reading. "busy": the note is being read just now. */
export function changeLectureNoteBlock(courseId: string, noteId: string, blockId: string, change: BlockChange): "ok" | "busy" | "unknown" {
	if (!courseExists(courseId) || notes.getNote(courseId, noteId) === null) return "unknown";
	return "text" in change ? editBlockText(courseId, noteId, blockId, change.text.slice(0, 100_000)) : chooseBlockText(courseId, noteId, blockId, change.choose);
}

const BLOCK_IMAGE_W = 1200;

/** The handwriting a block was read from, as one PNG for the Text view. null: no such block, or its ink is gone. */
export async function lectureNoteBlockImage(courseId: string, noteId: string, blockId: string): Promise<Uint8Array | null> {
	if (!courseExists(courseId) || notes.getNote(courseId, noteId) === null) return null;
	const strokes = blockStrokes(courseId, noteId, blockId);
	if (!strokes || strokes.length === 0) return null;
	const boxes = strokes.map((s) => strokeBox(s.points));
	const width = Math.max(...boxes.map((b) => b.x1)) - Math.min(...boxes.map((b) => b.x0));
	const height = Math.max(...boxes.map((b) => b.y1)) - Math.min(...boxes.map((b) => b.y0));
	const w = Math.min(BLOCK_IMAGE_W, Math.max(200, Math.round(width) + 24));
	const svg = noteThumbnailSvg(strokes, w, Math.min(2 * BLOCK_IMAGE_W, Math.max(40, Math.round((height * (w - 24)) / Math.max(1, width)) + 24)));
	if (svg === null) return null;
	const { Resvg } = await import("@resvg/resvg-js");
	return new Uint8Array(new Resvg(svg).render().asPng());
}

/** Read now: the named blocks again (with whatever changed), or everything that changed, or all of it. Starts in the background. false: no such note. */
export function rereadLectureNote(courseId: string, noteId: string, what: string[] | "changed" | "all"): boolean {
	if (!courseExists(courseId) || notes.getNote(courseId, noteId) === null) return false;
	void readNoteToText(courseId, noteId, Array.isArray(what) ? new Set(what) : what === "all" ? "all" : null);
	return true;
}

/** Remove a course's notes (the course is being deleted). */
export function removeCourseLectureNotes(courseId: string): void {
	notes.deleteCourseNotes(courseId);
}

/** What the tutor opens: the lecture's Markdown file (or, until it is read into one, its older readings). Never parses the ink. */
function lookupNotes(courseId: string): LookupNote[] {
	return notes.listNotes(courseId).map((n) => {
		const doc = notes.readNoteText(courseId, n.id);
		const blocks = doc?.blocks ?? oldBlocks(courseId, n.id);
		const title = noteLabel(n);
		return { id: n.id, title, date: n.date, markdown: blocks.length > 0 ? noteMarkdown({ title, date: n.date }, blocks) : "", changed: doc !== null && doc.ink !== notes.noteFingerprint(courseId, n.id) };
	});
}

/** The handwriting of the part of a lecture's file between two lines (a few images at most). */
async function imagesOfLines(courseId: string, noteId: string, start: number, end: number): Promise<{ data: string; mimeType: string }[]> {
	const doc = notes.readNoteText(courseId, noteId);
	if (!doc) return [];
	const out: { data: string; mimeType: string }[] = [];
	let line = 0;
	for (let i = 0; i < doc.blocks.length && line < end && out.length < 2; i++) {
		// the file up to and with this block ends where the next one starts
		const upTo = noteMarkdown({ title: "-", date: "-" }, doc.blocks.slice(0, i + 1)).split("\n").length;
		if (upTo - 1 > start) out.push(...(await blockImages(courseId, noteId, doc.blocks[i]!.id)));
		line = upTo;
	}
	return out.slice(0, 2);
}

/**
 * A course session's view of the learner's lecture notes (owner plans, 2026-11-19 and 2026-12-30): the index of the lectures for the
 * prompt and the two lookup tools; undefined outside a course session or while no lecture has been read to text. Teach, practice and
 * clarify turns all get it through materialsForTurn.
 */
export function lectureNotesForTurn(chatId: string): { section: string; tools: AgentTool<any>[] } | undefined {
	const courseId = stores.chatStore.getChat(chatId)?.course?.courseId;
	if (!courseId || !courseExists(courseId)) return undefined;
	const lectures = notes.listNotes(courseId).map((n) => {
		const digest = notes.readDigest(courseId, n.id);
		const doc = notes.readNoteText(courseId, n.id);
		return {
			id: n.id,
			title: noteLabel(n),
			date: n.date,
			digest: cutDigest(digest?.text ?? ""),
			stressed: digest?.stressed,
			hard: digest?.hard,
			headings: doc ? noteSections(noteMarkdown(n, doc.blocks)).map((s) => s.title) : [],
		};
	});
	const section = lectureIndexSection(lectures);
	if (!section) return undefined;
	return { section, tools: Object.values(lectureNoteTools({ notes: () => lookupNotes(courseId), images: (noteId, start, end) => imagesOfLines(courseId, noteId, start, end) })) };
}
