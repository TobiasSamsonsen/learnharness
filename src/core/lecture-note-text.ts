/**
 * What the tutor knows of a lecture note (owner plans, 2026-11-19 and 2026-12-30): the note's ink is read into one Markdown file per
 * lecture (core/lecture-note-page.ts), and the tutor opens that file through two lookup tools, from an index of the lectures in its
 * prompt. This module holds the pure rules: the index, the search. The per-segment readings (NoteTranscript) are the form from before
 * 2026-12-30: still shown for a note that has not been read into a file yet.
 */

import { noteSections } from "./lecture-note-page.ts";

/** One segment's reading, in the form from before 2026-12-30. */
export interface NoteTranscript {
	segId: string;
	/** The segment file's fingerprint when it was read (its size and a hash of its content): the ink has not changed while it is the same. */
	fingerprint: string;
	/** The learner's writing as text: math in LaTeX between $, `[diagram: …]` and `[unclear: …]` where the writing could not be read as text. */
	text: string;
	/** One line of what the segment is about (topics, emphasis, what the learner marked as hard). */
	digest: string;
	/** The learner corrected the text by hand: an automatic reading never overwrites it. */
	edited: boolean;
	at: string;
}

/** unread: no reading of the ink as it is now. read: the text matches the ink. changed: the learner's corrected text is kept but the ink changed since. */
export type SegmentReadState = "unread" | "read" | "changed";

export function readState(tr: NoteTranscript | undefined, fingerprint: string | null): SegmentReadState {
	if (!tr) return "unread";
	if (tr.fingerprint === fingerprint) return "read";
	return tr.edited ? "changed" : "unread";
}

/** The note's lines for the tutor's index, made from its text once it is read. */
export interface NoteDigest {
	/** The topics, in one line. */
	text: string;
	/** What the notes mark as important, and what the learner did not understand (absent: nothing, or made before 2026-12-30). */
	stressed?: string;
	hard?: string;
	/** What it was made from (a hash of the text), so a changed text remakes it. */
	from: string[];
	at: string;
}

export const LECTURE_DIGEST_CHARS = 200;
/** The index lists this many lectures in full (newest first); older ones are folded into one searchable line. */
export const LECTURE_INDEX_FULL = 40;

export interface IndexedLecture {
	id: string;
	title: string;
	/** YYYY-MM-DD */
	date: string;
	/** The note's digest, already cut to LECTURE_DIGEST_CHARS; "" when it has not been read yet. */
	digest: string;
	stressed?: string;
	hard?: string;
	/** The learner's own headings; bare task numbers are left out of the index. */
	headings?: string[];
}

export function cutDigest(text: string): string {
	const t = text.replace(/\s+/g, " ").trim();
	return t.length <= LECTURE_DIGEST_CHARS ? t : `${t.slice(0, LECTURE_DIGEST_CHARS - 1).trimEnd()}…`;
}

/** The rules the tutor gets with the index (wording approved by the owner, 2026-12-30). */
export const LECTURE_NOTES_RULES = [
	"These are the learner's own handwritten notes from this course's lectures, read to text. They show what the lecturer actually covered and stressed, the examples and notation used, and what the learner marked as hard. They are the learner's words and can be incomplete or misread: when the sources give the exact wording, a definition or a statement, the sources win.",
	"Each lecture below is one Markdown file with the learner's own headings. When what you are about to teach or ask matches a lecture, open it with lecture_note_read first (the whole lecture, or one heading), and fit your teaching to it: its order, its notation, its examples, what it stresses, and what the learner wrote that they did not understand. lecture_note_search finds a word or a symbol in all of them.",
	"[unclear: …] marks handwriting that could not be read with confidence: look at the handwriting (image: true) or ask the learner, never guess. Never claim a lecture said something the notes do not show.",
].join("\n");

const SHORT_DATE = (iso: string) => {
	const d = new Date(`${iso}T00:00:00Z`);
	return Number.isNaN(d.getTime()) ? iso : `${d.getUTCDate()} ${d.toLocaleString("en-GB", { month: "short", timeZone: "UTC" })}`;
};

/** The prompt section: one line per lecture, newest first, the older ones folded. "" when no lecture has been read. */
export function lectureIndexSection(lectures: readonly IndexedLecture[]): string {
	const read = lectures.filter((l) => l.digest !== "");
	if (read.length === 0) return "";
	const sorted = [...read].sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title));
	const shown = sorted.slice(0, LECTURE_INDEX_FULL);
	const folded = sorted.slice(LECTURE_INDEX_FULL);
	const lines = shown.map((l) => {
		const headings = cutDigest((l.headings ?? []).filter((h) => /\p{L}{3,}/u.test(h)).join("; "));
		return [
			`- ${SHORT_DATE(l.date)} · ${l.title}: ${l.digest}`,
			...(headings ? [`  Headings: ${headings}`] : []),
			...(l.stressed ? [`  Stressed: ${l.stressed}`] : []),
			...(l.hard ? [`  The learner found hard: ${l.hard}`] : []),
		].join("\n");
	});
	if (folded.length > 0) {
		const oldest = folded[folded.length - 1]!.date;
		lines.push(`- +${folded.length} earlier lecture${folded.length === 1 ? "" : "s"} (${SHORT_DATE(oldest)} to ${SHORT_DATE(folded[0]!.date)}), searchable`);
	}
	return `## The learner's lecture notes\n${LECTURE_NOTES_RULES}\n\n${lines.join("\n")}`;
}

// ─── lookup ─────────────────────────────────────────────────────────────────

export interface LookupNote {
	id: string;
	title: string;
	date: string;
	/** The lecture's Markdown file; "" when it has not been read. */
	markdown: string;
	/** The ink changed since the text was made. */
	changed: boolean;
}

/** A note named by id, title (exact, then a unique prefix or substring, case-insensitive), a date, or "latest"; or a message saying why not. */
export function pickNote(notes: readonly LookupNote[], ref: string): LookupNote | string {
	if (notes.length === 0) return "This course has no lecture notes yet.";
	const r = ref.trim().toLowerCase();
	if (r === "latest") return [...notes].sort((a, b) => b.date.localeCompare(a.date))[0]!;
	const exact = notes.filter((n) => n.id === ref.trim() || n.title.toLowerCase() === r || n.date === r);
	if (exact.length === 1) return exact[0]!;
	const loose = exact.length > 1 ? exact : notes.filter((n) => n.title.toLowerCase().includes(r));
	if (loose.length === 1) return loose[0]!;
	const names = notes.map((n) => `${n.id} (${n.date} ${n.title})`).join(", ");
	return loose.length > 1 ? `"${ref}" matches several lectures — name one: ${names}` : `No lecture note "${ref}" — the course's: ${names}`;
}

export const LOOKUP_MAX_HITS = 40;

/** Search the lectures' text line by line (two lines of context): hits newest lecture first, each with the heading it stands under. Pure. */
export function searchNotes(notes: readonly LookupNote[], pattern: RegExp, only?: LookupNote): string[] {
	const hits: string[] = [];
	const pool = (only ? [only] : [...notes]).sort((a, b) => b.date.localeCompare(a.date));
	for (const note of pool) {
		const sections = noteSections(note.markdown);
		const lines = note.markdown.split(/\r?\n/);
		for (let i = 0; i < lines.length; i++) {
			if (hits.length >= LOOKUP_MAX_HITS) return hits;
			if (!pattern.test(lines[i]!)) continue;
			const from = Math.max(0, i - 2);
			const context = lines.slice(from, i + 3).map((l, j) => `${from + j === i ? ">>>" : "   "} ${l}`).join("\n");
			const under = sections.filter((s) => s.start <= i && i < s.end).at(-1);
			hits.push(`[${note.date} ${note.title}${under ? ` · under "${under.path}"` : ""}, line ${i + 1}]\n${context}`);
		}
	}
	return hits;
}
