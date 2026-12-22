/**
 * LINE MARKS (UI overhaul, 2026-12-22, docs/ui-overhaul-plan.md 3c): the tutor's marks on the learner's work, one per
 * line. The model names lines by number and says what they are; it never gives a position, so the app alone decides where
 * a mark is drawn. Only the FIRST real mistake is a `slip`; what follows correctly from it is `follows` (owner, C7).
 *
 * The tool call and its result are the record fact, like read_sketch; this module is the pure half: the rules a call must
 * pass, and the reading of recorded calls back for the page.
 */

import type { AgentMessage } from "@earendil-works/pi-agent-core";
import { healEncodedArguments } from "./argument-heal.ts";

export const MARK_WORK_TOOL = "mark_work";
export const LINE_MARKS = ["right", "slip", "follows", "unclear"] as const;
export type LineMarkKind = (typeof LINE_MARKS)[number];
/** Most lines one call marks, and how long a note may be (one short sentence). */
export const MARKED_LINES_MAX = 60;
export const LINE_NOTE_MAX = 200;

export interface LineMark {
	/** 1 = the first line that is not blank. */
	n: number;
	/** The line as it is written, for the typed copy beside handwriting. */
	text: string;
	mark: LineMarkKind;
	/** For `follows`: the line with the slip. */
	from?: number;
	/** One short sentence: where in the line it breaks, never the correction. */
	note?: string;
}

/** A submission's lines as the learner and the tutor count them: the ones that are not blank. */
export function workLines(text: string): string[] {
	return text.split(/\r?\n/).filter((l) => l.trim() !== "");
}

/**
 * A learner's line for the Markdown renderer: math in dollars stays math, every other character is what was typed (in
 * `2*2 + 1*3` the stars are times signs, not italics).
 */
export function typedLineSource(line: string): string {
	return line
		.trim()
		.split(/(\$\$[^$]+\$\$|\$[^$]+\$|\\\(.+?\\\))/)
		.map((piece, i) => (i % 2 === 1 ? piece : piece.replace(/&/g, "&amp;").replace(/[\\`*_~<>$|#+-]/g, "\\$&").replace(/^(\d+)([.)])/, "$1\\$2").replace(/\[/g, "&#91;").replace(/\]/g, "&#93;")))
		.join("");
}

const DISPLAY_SCHEMA = { properties: { lines: { type: "array" } } };

/** A call's marks, read defensively (records keep the model's raw arguments). Null when nothing usable is there. */
export function lineMarksOf(rawArgs: unknown): LineMark[] | null {
	const args = healEncodedArguments(rawArgs, DISPLAY_SCHEMA) as { lines?: unknown } | null;
	if (!args || typeof args !== "object" || !Array.isArray(args.lines)) return null;
	const out: LineMark[] = [];
	for (const raw of args.lines) {
		const l = (raw ?? {}) as Record<string, unknown>;
		if (typeof l.n !== "number" || !Number.isInteger(l.n) || l.n < 1 || !(LINE_MARKS as readonly unknown[]).includes(l.mark)) continue;
		out.push({
			n: l.n,
			text: typeof l.text === "string" ? l.text : "",
			mark: l.mark as LineMarkKind,
			...(typeof l.from === "number" ? { from: l.from } : {}),
			...(typeof l.note === "string" && l.note.trim() !== "" ? { note: l.note.trim() } : {}),
		});
	}
	return out.length > 0 ? out : null;
}

/** What is wrong with a call, one line each for the model; [] = record it. `lineCount` is known for typed work only. */
export function lineMarkProblems(lines: readonly LineMark[], facts: { lineCount?: number; unreadSketch?: string | null }): string[] {
	const problems: string[] = [];
	if (facts.unreadSketch) problems.push(`the learner's sketch ${facts.unreadSketch} is unread: call read_sketch for it first, then mark its lines`);
	if (lines.length === 0) problems.push("mark at least one line");
	if (lines.length > MARKED_LINES_MAX) problems.push(`mark at most ${MARKED_LINES_MAX} lines`);
	const seen = new Set<number>();
	for (const l of lines) {
		if (seen.has(l.n)) problems.push(`line ${l.n} is marked twice`);
		seen.add(l.n);
		if (facts.lineCount !== undefined && l.n > facts.lineCount) problems.push(`there is no line ${l.n}: the work has ${facts.lineCount} line${facts.lineCount === 1 ? "" : "s"}`);
	}
	const slips = lines.filter((l) => l.mark === "slip");
	if (slips.length > 1) problems.push(`only the first mistake is a slip: lines ${slips.map((l) => l.n).join(" and ")} are both marked so. Mark the later one follows, or leave it out`);
	const slip = slips[0];
	if (slip && !slip.note) problems.push(`say in one short sentence where in line ${slip.n} the slip is, never what it should be`);
	for (const l of lines.filter((x) => x.mark === "follows")) {
		if (!slip || l.n <= slip.n) problems.push(`line ${l.n} can only follow from an earlier line marked slip`);
	}
	for (const l of lines) if ((l.note?.length ?? 0) > LINE_NOTE_MAX) problems.push(`the note on line ${l.n} is too long: one short sentence`);
	return problems;
}

/** How many lines the learner's newest typed work has; undefined when it carries handwriting, a photo or images (the app
 *  cannot count those). Practice work is a `practice-thinking` marker, a lesson answer the result of the question. */
export function typedLineCount(messages: readonly AgentMessage[]): number | undefined {
	for (let i = messages.length - 1; i >= 0; i--) {
		const m = messages[i] as { role?: string; customType?: string; details?: unknown };
		const d = (m.details ?? null) as { text?: unknown; sketch?: unknown; images?: unknown; kind?: unknown } | null;
		const work = (m.role === "custom" && m.customType === "practice-thinking") || (m.role === "toolResult" && (d?.kind === "explain" || d?.kind === "quiz"));
		if (!work) {
			if (m.role === "user") return undefined;
			continue;
		}
		return d?.sketch || d?.images || typeof d?.text !== "string" ? undefined : workLines(d.text).length;
	}
	return undefined;
}

/** One sentence for the page: what the marks add up to. Pure. */
export function marksSummary(lines: readonly LineMark[]): { tone: "slip" | "right" | "unclear"; title: string; detail: string } {
	const slip = lines.find((l) => l.mark === "slip");
	if (slip) {
		const before = lines.filter((l) => l.n < slip.n && l.mark === "right").length;
		const title = before === 0 ? "Almost" : before === slip.n - 1 ? (before === 1 ? "Line 1 is right" : before === 2 ? "Lines 1 and 2 are right" : `Lines 1 to ${before} are right`) : `${before} line${before === 1 ? " is" : "s are"} right`;
		return { tone: "slip", title, detail: `Line ${slip.n} has a slip.` };
	}
	const unclear = lines.filter((l) => l.mark === "unclear");
	if (unclear.length > 0) return { tone: "unclear", title: "Hard to read", detail: `Line ${unclear.map((l) => l.n).join(", ")}: write it again a little clearer.` };
	return { tone: "right", title: "No slips so far", detail: lines.length === 1 ? "Your line is right." : `All ${lines.length} lines are right.` };
}

/** The marks on the learner's newest submission, or null: a newer submission has none until the tutor marks it. */
export function currentLineMarks(messages: readonly AgentMessage[]): LineMark[] | null {
	const calls = new Map<string, LineMark[]>();
	let marks: LineMark[] | null = null;
	for (const m of messages) {
		const role = (m as { role?: string }).role;
		if (role === "user" || (role === "custom" && (m as { customType?: string }).customType === "practice-thinking")) marks = null;
		else if (role === "assistant") {
			for (const b of (m as { content?: Array<{ type?: string; id?: string; name?: string; arguments?: unknown }> }).content ?? []) {
				if (b.type !== "toolCall" || b.name !== MARK_WORK_TOOL || !b.id) continue;
				const lines = lineMarksOf(b.arguments);
				if (lines) calls.set(b.id, lines);
			}
		} else if (role === "toolResult") {
			const r = m as { toolCallId?: string; toolName?: string; isError?: boolean };
			if (r.toolName === MARK_WORK_TOOL && !r.isError && r.toolCallId) marks = calls.get(r.toolCallId) ?? marks;
		}
	}
	return marks;
}
