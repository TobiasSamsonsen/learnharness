/**
 * The lesson finish grading seam (owner, 2026-11-13 — core/final-problem.ts):
 * the teacher's `afterToolCall` hook in a course Learn session. When a
 * `finish_lesson` call succeeds, the installed practice grader (with its
 * fallback to the session's model) rates the final problem for the lesson's
 * skill, and the grade rides the finish result's details, where the fold
 * (core/mastery.ts) reads the skill's first rating.
 *
 * `again` turns the finish back: the result becomes an error telling the
 * teacher to repair the gap and pose a new final problem, so the transcript
 * holds no clean finish and the skill stays not learned. A grading that fails
 * altogether lets the finish stand with no grade (the fold counts it as hard)
 * and records the reason, like a concluded problem's. Nothing installed (unit
 * tests) leaves the result untouched.
 */

import type { AfterToolCallContext, AfterToolCallResult } from "@earendil-works/pi-agent-core";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { ClarifyThread } from "../core/contracts/chat.ts";
import { FINISH_LESSON_TOOL } from "../core/course-session.ts";
import { FINISH_GATE_REASON_NONE, FINISH_NOT_PASSED_TEXT, finalClarifyBlock, finalProblemSpanOf, lessonHintsBlock, recallOpenersOf, renderFinalProblemSpan } from "../core/final-problem.ts";
import { gradeFailureReason } from "../core/grade-failure.ts";
import type { Grade } from "../core/mastery.ts";
import type { LhMessage } from "../core/native-messages.ts";
import type { ResolvedModelSpec } from "./models.ts";
import { installedPracticeGrader } from "./practice-grade.ts";

export interface LessonGradeContext {
	/** The lesson's one skill. */
	skill: { id: string; name: string };
	/** The session's own model, the grader's fallback. */
	sessionModel?: ResolvedModelSpec;
	/** The learned prerequisites a recall opener may test (names for the grader's prompt). */
	openerSkills?: ReadonlyArray<{ id: string; name: string }>;
	/** Margin clarifications on this chat, inspected for mid-final help. */
	clarifyThreads?: () => readonly ClarifyThread[] | undefined;
}

async function gradeOpeners(
	grader: NonNullable<ReturnType<typeof installedPracticeGrader>>,
	openers: ReturnType<typeof recallOpenersOf>,
	ctx: LessonGradeContext,
	signal: AbortSignal | undefined,
): Promise<Array<{ skill: string; grade: Grade }>> {
	const names = new Map((ctx.openerSkills ?? []).map((s) => [s.id, s.name]));
	const graded = await Promise.all(
		openers
			.filter((o) => names.has(o.skill))
			.map(async (o) => {
				try {
					const outcome = await grader({ skills: [{ id: o.skill, name: names.get(o.skill)! }], transcript: o.transcript, difficulty: "recall opener of a lesson" }, signal, ctx.sessionModel);
					const grade = outcome.grades.find((g) => g.skill === o.skill)?.grade;
					return grade ? { skill: o.skill, grade } : null;
				} catch {
					return null;
				}
			}),
	);
	return graded.filter((g): g is { skill: string; grade: Grade } => g !== null);
}

export function lessonGradeHook(ctx: LessonGradeContext): (call: AfterToolCallContext, signal?: AbortSignal) => Promise<AfterToolCallResult | undefined> {
	return async ({ toolCall, assistantMessage, isError, context }, signal) => {
		const grader = installedPracticeGrader();
		if (toolCall.name !== FINISH_LESSON_TOOL || isError || !grader) return undefined;
		// the live list may not hold this assistant message yet: add it so the finish call is in the span
		const live = context.messages as unknown as LhMessage[];
		const holdsFinish = live.some((m) => (m as { role?: string }).role === "assistant" && (m as AssistantMessage).content.some((b) => b.type === "toolCall" && b.id === toolCall.id));
		const withFinish = holdsFinish ? live : [...live, assistantMessage as unknown as LhMessage];
		const span = finalProblemSpanOf(withFinish, toolCall.id);
		// no final problem in the transcript (e.g. finish gate refusal cap reached): refuse so mastery cannot default to `good`
		if (span.length === 0) {
			return {
				content: [{ type: "text", text: FINISH_GATE_REASON_NONE }],
				details: { grades: [], gradeError: "no final problem was posed" },
				isError: true,
			};
		}
		try {
			// the hints taken on the lesson's earlier checks ride after the final problem's lines (owner, 2026-11-19)
			const hints = lessonHintsBlock(withFinish, toolCall.id);
			const finalClarify = finalClarifyBlock(withFinish, ctx.clarifyThreads?.(), toolCall.id);
			const transcript = [renderFinalProblemSpan(span, toolCall.id), hints, finalClarify].filter(Boolean).join("\n\n");
			const outcome = await grader({
				skills: [ctx.skill],
				transcript,
				difficulty: "final problem of a lesson",
				lessonFinal: true,
				...(hints ? { lessonHints: true } : {}),
				...(finalClarify ? { lessonFinalClarify: true } : {}),
			}, signal, ctx.sessionModel);
			const details = { grades: outcome.grades, ...(outcome.gradedBy ? { gradedBy: outcome.gradedBy } : {}), ...(outcome.gradeError ? { gradeError: outcome.gradeError } : {}) };
			const gradeEntry = outcome.grades.find((g) => g.skill === ctx.skill.id) as { grade: Grade; reason?: string } | undefined;
			const grade = gradeEntry?.grade;
			if (grade === "again") {
				const why = gradeEntry?.reason ? `\nGrader reason: ${gradeEntry.reason}` : "";
				return { content: [{ type: "text", text: FINISH_NOT_PASSED_TEXT + why }], details, isError: true };
			}
			// The recall openers (owner, 2026-11-13) count as reviews of their skills. They are graded once, when the lesson
			// finishes; an opener the grader could not grade adds no evidence (nothing is guessed).
			const openers = await gradeOpeners(grader, recallOpenersOf(live, toolCall.id), ctx, signal);
			return { details: { ...details, ...(openers.length > 0 ? { openers } : {}) } };
		} catch (err) {
			if (signal?.aborted) return { details: { grades: [] } };
			const message = err instanceof Error ? err.message : String(err);
			console.warn(`[lesson-grade] grader failed, the lesson finishes with a cautious default grade: ${message}`);
			return { details: { grades: [], gradeError: gradeFailureReason(message) } };
		}
	};
}
