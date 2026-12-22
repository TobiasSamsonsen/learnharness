/**
 * PROBLEMS IN PARTS (owner, 2026-12-22, docs/ui-overhaul-round-2-plan.md step 4): a problem may ask 2 to 4 questions that
 * build on one setup. The statement holds the setup, `parts` the questions. Every part can be read from the start; the
 * tutor's mark_work says when one is done, and the problem still ends as a whole (conclude).
 *
 * Nothing is stored: which parts are done is folded from the record's clean mark_work calls. Pure.
 */

import type { LhMessage } from "./native-messages.ts";
import { healEncodedArguments } from "./argument-heal.ts";
import { MARK_WORK_TOOL } from "./line-marks.ts";

export const PARTS_MIN = 2;
export const PARTS_MAX = 4;
export const PART_LABEL_MAX = 8;

export interface ProblemPart {
	label: string;
	ask: string;
}

/** A pose's parts, read defensively (records keep the model's raw arguments); [] for a problem with one question. */
export function problemPartsOf(input: unknown): ProblemPart[] {
	const raw = (input as { parts?: unknown } | null | undefined)?.parts;
	if (!Array.isArray(raw)) return [];
	const parts = raw.flatMap((p): ProblemPart[] => {
		const { label, ask } = (p ?? {}) as { label?: unknown; ask?: unknown };
		return typeof label === "string" && label.trim() !== "" && typeof ask === "string" && ask.trim() !== "" ? [{ label: partLabel(label), ask: ask.trim() }] : [];
	});
	return parts.length >= PARTS_MIN ? parts : [];
}

/** A label as it is compared and shown: "a)", "(a)" and "A" are all "a". */
export function partLabel(label: string): string {
	return label.replace(/[()*.:\s]/g, "").toLowerCase().slice(0, PART_LABEL_MAX);
}

/** The whole problem as text, parts included: what the export, the graders and every other reader of a statement get. */
export function fullStatementOf(input: unknown): string {
	const statement = (input as { statement?: unknown } | null | undefined)?.statement;
	const text = typeof statement === "string" ? statement : "";
	return [text, ...problemPartsOf(input).map((p) => `**${p.label})** ${p.ask}`)].filter((s) => s !== "").join("\n\n");
}

const LABEL = (letter: string) => new RegExp(`(?:^|\\n)\\s*(?:\\*\\*|__)?\\(?${letter}\\)(?:\\*\\*|__)?\\s`, "i");
const A = LABEL("a");
const B = LABEL("b");
/** The statement's own text is split into "a)" and "b)", bold or not. */
export function hasPartLabels(statement: string): boolean {
	return A.test(statement) && B.test(statement);
}

/** Why a pose's parts cannot stand, one line each for the model; [] = fine. */
export function partProblems(input: { statement?: unknown; parts?: unknown }): string[] {
	const problems: string[] = [];
	if (typeof input.statement === "string" && hasPartLabels(input.statement)) {
		problems.push('the statement lists parts "a)" and "b)" itself. Put what they share in the statement, and each question in `parts`');
	}
	if (input.parts === undefined) return problems;
	const parts = problemPartsOf(input);
	if (!Array.isArray(input.parts) || input.parts.length < PARTS_MIN || input.parts.length > PARTS_MAX) {
		problems.push(`give ${PARTS_MIN} to ${PARTS_MAX} parts, or omit \`parts\` for a single question`);
	} else if (parts.length !== input.parts.length || parts.some((p) => p.label === "")) {
		problems.push("every part needs a label and what it asks");
	} else if (new Set(parts.map((p) => p.label)).size !== parts.length) {
		problems.push("two parts have the same label");
	}
	return problems;
}

/** The parts of one posed problem that the tutor has marked done, from its clean mark_work calls. */
export function partsDoneOf(messages: readonly LhMessage[], problemCallId: string): Set<string> {
	const clean = new Set<string>();
	let from = -1;
	messages.forEach((m, i) => {
		const r = m as { role?: string; toolCallId?: string; isError?: boolean; content?: unknown };
		if (r.role === "toolResult" && !r.isError && r.toolCallId) clean.add(r.toolCallId);
		if (r.role === "assistant" && Array.isArray(r.content) && r.content.some((b: { type?: string; id?: string }) => b.type === "toolCall" && b.id === problemCallId)) from = i;
	});
	const done = new Set<string>();
	if (from < 0) return done;
	for (const m of messages.slice(from)) {
		const { role, content } = m as { role?: string; content?: unknown };
		if (role !== "assistant" || !Array.isArray(content)) continue;
		for (const b of content as Array<{ type?: string; id?: string; name?: string; arguments?: unknown }>) {
			if (b.type !== "toolCall" || b.name !== MARK_WORK_TOOL || !b.id || !clean.has(b.id)) continue;
			const label = donePartOf(b.arguments);
			if (label) done.add(label);
		}
	}
	return done;
}

/** The part a mark_work call finished, if it finished one. */
export function donePartOf(rawArgs: unknown): string | null {
	const args = healEncodedArguments(rawArgs, { properties: { partDone: { type: "boolean" } } }) as { part?: unknown; partDone?: unknown } | null;
	return args?.partDone === true && typeof args.part === "string" && partLabel(args.part) !== "" ? partLabel(args.part) : null;
}

/** The part the learner is on: the one they chose while it is still open, else the first that is not done, else the last. */
export function activePartOf(parts: readonly ProblemPart[], done: ReadonlySet<string>, chosen: string | null): string | null {
	if (parts.length === 0) return null;
	if (chosen !== null && !done.has(chosen) && parts.some((p) => p.label === chosen)) return chosen;
	return (parts.find((p) => !done.has(p.label)) ?? parts.at(-1)!).label;
}
