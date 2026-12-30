import type { LectureNoteListItem } from "@/src/core";

/** The lecture notes of a course, as the course page's row lists them (newest day first). [] on any failure. */
export type LectureNoteItem = Pick<LectureNoteListItem, "id" | "title" | "date" | "inkAt" | "read">;
/** Send `title` only when the learner typed or changed it: the server then keeps it as theirs for good (a blank one is made from the date and the topic read from the notes). */

const base = (courseId: string) => `/api/courses/${encodeURIComponent(courseId)}/lecture-notes`;

export async function fetchLectureNotes(courseId: string): Promise<LectureNoteItem[]> {
	try {
		const res = await fetch(base(courseId), { cache: "no-store" });
		if (!res.ok) return [];
		return ((await res.json()) as { notes?: LectureNoteItem[] }).notes ?? [];
	} catch {
		return [];
	}
}

/** The new note, or null when the server refused (the course is gone). */
export async function createLectureNote(courseId: string, input: { title?: string; date: string }): Promise<LectureNoteItem | null> {
	try {
		const res = await fetch(base(courseId), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
		if (!res.ok) return null;
		const note = ((await res.json()) as { note?: LectureNoteItem }).note;
		return note ? { ...note, inkAt: 0, read: "none" } : null;
	} catch {
		return null;
	}
}

export async function updateLectureNote(courseId: string, noteId: string, patch: { title?: string; date?: string }): Promise<boolean> {
	try {
		const res = await fetch(`${base(courseId)}/${encodeURIComponent(noteId)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
		return res.ok;
	} catch {
		return false;
	}
}

export async function deleteLectureNote(courseId: string, noteId: string): Promise<boolean> {
	try {
		return (await fetch(`${base(courseId)}/${encodeURIComponent(noteId)}`, { method: "DELETE" })).ok;
	} catch {
		return false;
	}
}

/** The thumbnail of a note's ink; `inkAt` keys the cache (the picture changes only when the ink does). */
export const thumbnailUrl = (courseId: string, noteId: string, inkAt: number) => `${base(courseId)}/${encodeURIComponent(noteId)}/thumbnail?v=${inkAt}`;

/** A lecture's text (GET .../transcript; server/lecture-notes.ts NoteTextView). */
export interface NoteTextView {
	blocks: { id: string; text: string; reading?: string; mine?: string; corrected: boolean; unread: boolean }[];
	markdown: string;
	digest: string;
	stressed: string;
	hard: string;
	status: LectureNoteItem["read"];
	readAt?: string;
	old: boolean;
	error?: string;
}

const noteUrl = (courseId: string, noteId: string, rest: string) => `${base(courseId)}/${encodeURIComponent(noteId)}${rest}`;

export async function fetchNoteText(courseId: string, noteId: string): Promise<NoteTextView | null> {
	try {
		const res = await fetch(noteUrl(courseId, noteId, "/transcript"), { cache: "no-store" });
		return res.ok ? ((await res.json()) as NoteTextView) : null;
	} catch {
		return null;
	}
}

/** The learner's correction of a block, or their choice between it and a newer reading. An error is a sentence to show. */
export async function changeNoteBlock(courseId: string, noteId: string, blockId: string, change: { text: string } | { choose: "mine" | "new" }): Promise<string | null> {
	try {
		const res = await fetch(noteUrl(courseId, noteId, `/transcript/${encodeURIComponent(blockId)}`), { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change) });
		if (res.ok) return null;
		return res.status === 409 ? "The note is being read just now. Save again when it is done." : "Could not save the change.";
	} catch {
		return "Could not save the change.";
	}
}

/** The handwriting a block was read from; `v` keys the cache. */
export const blockImageUrl = (courseId: string, noteId: string, blockId: string, v: string) => noteUrl(courseId, noteId, `/transcript/${encodeURIComponent(blockId)}/image?v=${encodeURIComponent(v)}`);

/** Read now: what changed, everything, or the named blocks again. */
export async function rereadNote(courseId: string, noteId: string, what: "changed" | "all" | string[]): Promise<boolean> {
	try {
		const res = await fetch(noteUrl(courseId, noteId, "/transcribe"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(Array.isArray(what) ? { blocks: what } : what === "all" ? { all: true } : {}) });
		return res.ok;
	} catch {
		return false;
	}
}
