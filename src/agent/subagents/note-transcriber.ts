import type { ImageContent, TextContent } from "@earendil-works/pi-ai";
import { completeOnce, type MaterialProfilerOptions } from "./material-profiler.ts";
import { cutDigest } from "../../core/lecture-note-text.ts";
import { cleanTopic } from "../../core/lecture-notes.ts";

/**
 * The lecture-note reader (owner plans, 2026-11-19 and 2026-12-30): copies one BLOCK of a learner's handwritten lecture notes (a
 * page-like piece, core/lecture-note-page.ts) into Markdown, and labels a whole lecture for the tutor's index. Same engine and slot
 * as the source profiler (the vision slot). One model call each, no tools.
 */

const BLOCK_INSTRUCTIONS = `You copy a learner's handwritten lecture notes into Markdown. You get one part of a page as one or more images, top to bottom. Your reply is pasted into a file as it is, so it holds only the copied notes: no introduction, no remarks, no summary.

COPY EXACTLY
- Every word, number and sign as written, in the learner's own language. Do not correct, complete, explain or improve anything: a spelling mistake, a wrong sign or a wrong calculation is copied as it stands.
- Write nothing that is not on the page, and nothing twice.
- A word or sign you cannot read with confidence: [unclear: your best guess?]. If a word gives no meaning where it stands, look at it again, and mark it as unclear rather than writing something likely.
- Text crossed out and replaced is left out. A term struck through as cancelled stays, with [crossed out: the term] after the formula.

FORMAT
- The learner's own headings and the numbers of tasks become headings: ## for a heading or a main number ("## 1)"), ### for a letter under it ("### a)"), #### for a level below that ("#### (i)"). What follows the number starts on the next line. Make no headings of your own.
- Formulas in LaTeX: between $ signs inside a sentence, and between $$ signs, on lines of their own, where the formula stands on its own line. Each line of a calculation is its own $$ formula. A symbol inside a sentence is a formula too ($P_{max}$, $a_1$). Words are never put inside a formula unless they are part of it.
- Lists as Markdown lists, tables as Markdown tables, sentences that run over several written lines as one paragraph.
- Things written side by side: the left one first, all the way down, then the one to its right. A remark beside a line comes right after that line, without a word of yours to say where it stood.
- A diagram, graph or sketch: [diagram: one to three sentences saying what it shows, with every label on it].
- Where the learner marked something (underlined, boxed, starred, "!!", "exam"): [marked: how] right after it. The line under a heading does not count.
- What shows that the learner did not understand something ("?", "why?", "hard") stays exactly where it is.`;

const LECTURE_INSTRUCTIONS = `You label one lecture for a tutor's index, from the learner's own notes of it (Markdown copied from handwriting). Reply with exactly four lines.

TITLE: the lecture's main subject as a short title, the way a student labels a notebook page: 2 to 6 words, the mathematical subject itself (for example "Eigenvalues and Eigenvectors", "Taylor Polynomials", "Epsilon-Delta Continuity"). Write it in the language named below: Title Case in English, sentence case in Norwegian ("Egenverdier og egenvektorer"). If the notes cover two topics, join the two main ones with "and" ("og"); if more, name the broader subject. No date, no "Lecture" or "Notes" or "Introduction to", no quotation marks, no final full stop.
DIGEST: ONE line of at most 200 characters: the topics, methods and results in the order they come.
STRESSED: ONE line of at most 200 characters: what the notes mark as important or as relevant to the exam, or "-" when nothing is. A result that is only underlined does not count.
HARD: ONE line of at most 200 characters: what the learner wrote that they did not understand or were unsure of, or "-" when nothing is.`;

/** No lecture is near this (the longest real one is 14,000 characters); it only bounds the call. */
const LECTURE_MAX_CHARS = 100_000;

export interface BlockInput {
	title: string;
	date: string;
	images: { data: string; mimeType: string }[];
	/** The text of the block before this one: it shows which task and which symbols the page is in the middle of. */
	previous?: string;
}

/** The heading level of a task's number, whatever the model gave it: "1)" is 2, "a)" 3, "(a)" and "(i)" 4. Each block is read by itself, so only a rule can keep them alike. */
function headingLevel(title: string): number | null {
	if (/^\d{1,3}\s?[).:]?$/.test(title)) return 2;
	if (/^[a-zæøå]\s?[).]$/i.test(title)) return 3;
	return /^\((?:[a-zæøå]|[ivx]{1,4})\)$/i.test(title) ? 4 : null;
}

/** The reply as it goes into the file: no code fence around the whole of it, task numbers at their heading level, a formula on lines of its own. Pure. */
export function cleanTranscript(reply: string): string {
	const t = reply.trim();
	return (/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/.exec(t)?.[1] ?? t)
		.split(/\r?\n/)
		.map((line) => {
			const heading = /^#{1,6}\s+(.+?)\s*$/.exec(line)?.[1];
			if (heading !== undefined) {
				const level = headingLevel(heading);
				return `${level ? "#".repeat(level) : line.startsWith("# ") ? "##" : /^#+/.exec(line)![0]} ${heading}`;
			}
			const formula = /^\$\$((?:(?!\$\$).)+)\$\$[ \t]*(.*)$/.exec(line);
			return formula ? `$$\n${formula[1]!.trim()}\n$$${formula[2] ? `\n\n${formula[2]}` : ""}` : line;
		})
		.join("\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}

/** Read one block. Throws when the model cannot be reached or answers nothing. */
export async function transcribeBlock(input: BlockInput, opts: MaterialProfilerOptions): Promise<string> {
	const content: (TextContent | ImageContent)[] = [
		{
			type: "text",
			text: `Lecture: ${input.title} (${input.date}).${input.previous ? `\nThe part of the page above this one ended with:\n<above>\n${input.previous.slice(-800)}\n</above>\nIt is there so you know the task and the symbols. Do not copy it.` : ""}`,
		},
		...input.images.map((img) => ({ type: "image" as const, data: img.data, mimeType: img.mimeType })),
	];
	return cleanTranscript(await completeOnce(opts, BLOCK_INSTRUCTIONS, content));
}

export interface LectureLabel {
	topic: string | null;
	digest: string;
	stressed: string;
	hard: string;
}

/** The lecture's title (its topic) and its lines for the index, from its text. Any of them may be empty when the model did not give it. */
export async function labelLecture(input: { title: string; date: string; text: string; language: string }, opts: MaterialProfilerOptions): Promise<LectureLabel> {
	if (input.text.trim() === "") return { topic: null, digest: "", stressed: "", hard: "" };
	const reply = await completeOnce(opts, LECTURE_INSTRUCTIONS, [
		{ type: "text", text: `Language: ${input.language}.\nLecture: ${input.title} (${input.date}).\n<notes>\n${input.text.slice(0, LECTURE_MAX_CHARS)}\n</notes>` },
	]);
	return splitLectureReply(reply);
}

/** The labelled lines of the lecture reply (a reply without any is taken as the digest). Pure. */
export function splitLectureReply(reply: string): LectureLabel {
	const line = (label: string) => new RegExp(`^\\s*${label}\\s*:[^\\S\\r\\n]*(.*)$`, "im").exec(reply)?.[1]?.trim();
	const some = (v: string | undefined) => (v === undefined || /^[-–—]?$/.test(v) ? "" : cutDigest(v));
	const title = line("TITLE");
	const digest = line("DIGEST");
	return { topic: title ? cleanTopic(title) : null, digest: cutDigest(digest ?? (title ? "" : reply)), stressed: some(line("STRESSED")), hard: some(line("HARD")) };
}
