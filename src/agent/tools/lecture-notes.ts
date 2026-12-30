import { Type } from "typebox";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { serverExecute, type ImageFileResult } from "../tool-execute.ts";
import { capOutput } from "./fs-shared.ts";
import { noteSections, pickSection } from "../../core/lecture-note-page.ts";
import { pickNote, searchNotes, type LookupNote } from "../../core/lecture-note-text.ts";

/**
 * The lecture-note lookup tools (owner plans, 2026-11-19 and 2026-12-30): what the learner wrote in the course's lectures, read to
 * one Markdown file per lecture (src/server/lecture-note-reading.ts). Read fresh per call, so a note read after the turn began is found at once.
 *
 *   lecture_note_search  regex/literal search across the course's lecture notes (or one), hits newest lecture first
 *   lecture_note_read    one lecture's file (or what stands under one heading of it), and with image: true the handwriting itself
 *
 * They are NOT the source-material tools: a look in the notes does not satisfy the sources gate (core/sources-gate.ts).
 */

export interface LectureNoteSource {
	/** The course's lecture notes, each with its file. */
	notes(): LookupNote[];
	/** The rendered handwriting behind some lines of a lecture's file (a few images at most). */
	images(noteId: string, start: number, end: number): Promise<{ data: string; mimeType: string }[]>;
}

const searchInput = Type.Object({
	query: Type.String({ minLength: 1, description: "What to find: a regex, or a literal string with literal: true" }),
	note: Type.Optional(Type.String({ description: "One lecture: its id, title, date (YYYY-MM-DD) or \"latest\" (default: every lecture)" })),
	literal: Type.Optional(Type.Boolean({ description: "Treat query as a literal string (default: false)" })),
});

const readInput = Type.Object({
	note: Type.String({ description: "The lecture: its id, title, date (YYYY-MM-DD) or \"latest\"" }),
	heading: Type.Optional(Type.String({ description: "Only what stands under one heading of the file, for example \"Taylor\" or \"1 a\" for ### a) under ## 1) (default: the whole lecture)" })),
	image: Type.Optional(Type.Boolean({ description: "Also show the handwriting itself, for the heading you name: use it where the text says [diagram: …] or [unclear: …]" })),
});

export function lectureNoteTools(source: LectureNoteSource): Record<string, AgentTool<any>> {
	return {
		lecture_note_search: {
			name: "lecture_note_search",
			label: "lecture_note_search",
			description:
				"Search the learner's lecture notes (their own handwriting, read to text): what the lecturer covered and stressed, the examples and notation used, what the learner marked as hard. Returns hits with the lecture and the heading they stand under, newest lecture first.",
			parameters: searchInput,
			execute: serverExecute("lecture_note_search", searchInput, async ({ query, note, literal }) => {
				const all = source.notes();
				let only: LookupNote | undefined;
				if (note) {
					const picked = pickNote(all, note);
					if (typeof picked === "string") return picked;
					only = picked;
				}
				let pattern: RegExp;
				try {
					pattern = new RegExp(literal ? query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : query, "i");
				} catch (err) {
					return `Invalid regex: ${(err as Error).message}`;
				}
				const hits = searchNotes(all, pattern, only);
				if (hits.length === 0) return `No matches for "${query}" in ${only ? `the lecture ${only.title}` : "the lecture notes"}.`;
				return capOutput(hits.join("\n\n").split("\n")).content;
			}),
		},
		lecture_note_read: {
			name: "lecture_note_read",
			label: "lecture_note_read",
			description:
				"Open one lecture's notes: a Markdown file in the order of the page, whole or under one heading (heading: \"1 a\"). With image: true and a heading, you also SEE the handwriting, for a diagram or a part the text marks [unclear]. The text is the learner's own words, possibly misread: the sources win on exact wording.",
			parameters: readInput,
			execute: serverExecute("lecture_note_read", readInput, async ({ note, heading, image }): Promise<string | ImageFileResult> => {
				const picked = pickNote(source.notes(), note);
				if (typeof picked === "string") return picked;
				if (picked.markdown === "") return `${picked.date} ${picked.title} has not been read to text yet.`;
				const changed = picked.changed ? "[The learner changed these notes after this text was made: the newest writing is missing.]\n\n" : "";
				if (heading === undefined || heading.trim() === "") {
					const text = changed + capOutput(picked.markdown.split("\n")).content;
					return image ? `${text}\n\n[image: name one heading to see its handwriting]` : text;
				}
				const sections = noteSections(picked.markdown);
				const found = pickSection(sections, heading);
				if (Array.isArray(found)) {
					const names = (found.length > 0 ? found : sections).map((s) => `"${s.path}"`).join(", ");
					if (sections.length === 0) return `${picked.date} ${picked.title} has no headings: read the whole lecture.`;
					return found.length > 0 ? `"${heading}" matches several headings — name one: ${names}` : `No heading "${heading}" in ${picked.date} ${picked.title}. Its headings: ${names}`;
				}
				const text = `${changed}[${picked.date} ${picked.title} · ${found.path}]\n${capOutput(picked.markdown.split("\n").slice(found.start, found.end)).content.trim()}`;
				if (!image) return text;
				const images = await source.images(picked.id, found.start, found.end);
				return images.length > 0 ? { text, images } : `${text}\n\n[the handwriting is not available on this device]`;
			}),
		},
	};
}
