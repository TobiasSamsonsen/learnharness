/**
 * mark_work (UI overhaul, 2026-12-22, docs/ui-overhaul-plan.md 3c): the tutor marks the learner's work line by line, before
 * its reply. The call and its result ARE the record fact; the page draws the marks from it (core/line-marks.ts).
 *
 * Mechanics-only description (the doctrine ruling): when and how to mark lives in the prompt (shared/19-mark-work.md).
 * Registered ALWAYS for the teacher and the practice agent: toggling it would change the tool list, and claude-code
 * respawns (and the cache misses) on that.
 */

import { Type } from "typebox";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { MARK_WORK_TOOL, lineMarkProblems, type LineMark } from "../../core/line-marks.ts";
import { invalidInputResult } from "../tool-execute.ts";

export const markWorkInputObject = Type.Object({
	lines: Type.Array(
		Type.Object({
			n: Type.Integer({ minimum: 1, description: "REQUIRED — the line's number, counting only lines that are not blank, from the top." }),
			text: Type.String({ description: "REQUIRED — the line exactly as written, errors included; math as LaTeX in $…$." }),
			mark: Type.Union([Type.Literal("right"), Type.Literal("slip"), Type.Literal("follows"), Type.Literal("unclear")], {
				description: "REQUIRED — right, slip (the first real mistake, at most one), follows (correct reasoning from the slip) or unclear.",
			}),
			from: Type.Optional(Type.Integer({ minimum: 1, description: "For follows: the number of the line with the slip." })),
			note: Type.Optional(Type.String({ description: "One short sentence. On a slip: where in the line it is, never what it should be." })),
		}),
		{ description: "REQUIRED — the lines you have checked, in order." },
	),
});

export const MARK_WORK_ACK = "Marks recorded; the learner sees them beside the lines. Keep your reply to one or two sentences and do not repeat the marks.";

export interface MarkWorkContext {
	/** How many lines the newest submission has, when it is typed; undefined for handwriting or photos. */
	lineCount: () => number | undefined;
	/** The id of a sketch on the newest submission that has not been read yet. */
	unreadSketch: () => string | null;
}

export function markWorkTool(ctx: MarkWorkContext): AgentTool<typeof markWorkInputObject> {
	return {
		name: MARK_WORK_TOOL,
		label: MARK_WORK_TOOL,
		description: "Mark the learner's work line by line: right, slip (the first mistake only), follows, or unclear. The learner sees each mark beside its line.",
		parameters: markWorkInputObject,
		executionMode: "sequential",
		execute: async (_toolCallId, input) => {
			const lineCount = ctx.lineCount();
			const problems = lineMarkProblems(input.lines as LineMark[], { ...(lineCount !== undefined ? { lineCount } : {}), unreadSketch: ctx.unreadSketch() });
			if (problems.length > 0) return invalidInputResult(MARK_WORK_TOOL, problems);
			return { content: [{ type: "text", text: MARK_WORK_ACK }], details: { marked: input.lines.length, slip: input.lines.find((l) => l.mark === "slip")?.n ?? null } };
		},
	};
}
