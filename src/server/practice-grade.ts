import { resolveConversationSpec, resolveRoleSpec } from "../core/settings-resolution.ts";
import { piEngineForSpec, type ResolvedModelSpec } from "../agent/models.ts";
import type { GradeOutcome } from "../agent/practice-grade.ts";
import { gradeProblem, type GradeInput } from "../agent/subagents/grader.ts";
import { emit } from "../core";
import { resolveDifficulty } from "../core/difficulty.ts";
import { gradeFailureReason, isUngraded, NO_GRADER_MODEL } from "../core/grade-failure.ts";
import { GRADES, type Grade } from "../core/mastery.ts";
import type { ChatRecord } from "../core/contracts/chat.ts";
import { gradeAppealOf, type GradeAppeal } from "../core/solution-check.ts";
import { reviewGrade } from "../agent/subagents/grade-appeal.ts";
import { FINISH_LESSON_TOOL } from "../core/course-session.ts";
import { PRACTICE_CONCLUDE_TOOL, type LhMessage } from "../core/native-messages.ts";
import { finalClarifyBlock, finalProblemSpanOf, lessonHintsBlock, renderFinalProblemSpan } from "../core/final-problem.ts";
import { problemSpanOf, renderProblemSpan, taggedSkillsOf } from "../core/practice-grading.ts";
import { compactionInFlight } from "./compaction.ts";
import { courseForTurn } from "./courses.ts";
import { effectiveSettings, stores } from "./stores.ts";
import { isTurnRunning } from "./turn-liveness.ts";

/**
 * The real practice grader (owner, 2026-11-09), installed by chat-handler
 * (agent/practice-grade.ts has the seam): the `grader` role grades each tagged
 * skill of a concluded problem.
 *
 * Fallback (owner, 2026-11-13, after a grader slot ran out of credit and nine
 * problems went ungraded unseen): when the grader's model is missing, errors or
 * passes its 2-minute limit, the session's own model grades once, with a
 * 1-minute limit, and the outcome says so. When that fails too, or the session
 * runs on the grader's model anyway, the outcome carries no grades and the
 * reason. It never throws for a model failure, so the turn is never blocked;
 * only a stopped turn (the caller's signal) throws.
 */

const GRADER_TIMEOUT_MS = 120_000;
const FALLBACK_TIMEOUT_MS = 60_000;

type Grades = Array<{ skill: string; grade: Grade }>;
type Attempt = { ok: true; grades: Grades } | { ok: false; reason: string };

/** One grading run on one model; throws on any failure. */
export type GradeRun = (spec: ResolvedModelSpec, signal: AbortSignal) => Promise<Grades>;

async function attempt(spec: ResolvedModelSpec | undefined, run: GradeRun, limitMs: number, signal?: AbortSignal): Promise<Attempt> {
	if (!spec) return { ok: false, reason: NO_GRADER_MODEL };
	const timeout = AbortSignal.timeout(limitMs);
	try {
		const grades = await run(spec, AbortSignal.any([...(signal ? [signal] : []), timeout]));
		return { ok: true, grades };
	} catch (err) {
		if (signal?.aborted) throw err;
		const message = err instanceof Error ? err.message : String(err);
		console.warn(`[practice-grade] grading on ${spec.provider}/${spec.id} failed: ${message}`);
		return { ok: false, reason: gradeFailureReason(message, { provider: spec.provider, timedOut: timeout.aborted }) };
	}
}

/** The grader's model first, then the session's own when it is a different one. Pure but for `run`. */
export async function gradeWithFallback(
	specs: { grader: ResolvedModelSpec | undefined; session: ResolvedModelSpec | undefined },
	run: GradeRun,
	signal?: AbortSignal,
	limits: { graderMs: number; fallbackMs: number } = { graderMs: GRADER_TIMEOUT_MS, fallbackMs: FALLBACK_TIMEOUT_MS },
): Promise<GradeOutcome> {
	const { grader, session } = specs;
	const first = await attempt(grader, run, limits.graderMs, signal);
	if (first.ok) return { grades: first.grades };
	const sameModel = grader !== undefined && session !== undefined && grader.provider === session.provider && grader.id === session.id;
	if (!session || sameModel) return { grades: [], gradeError: first.reason };
	const second = await attempt(session, run, limits.fallbackMs, signal);
	if (second.ok) return { grades: second.grades, gradedBy: "session", gradeError: first.reason };
	return { grades: [], gradeError: first.reason };
}

export async function gradeConcludedProblem(input: GradeInput, signal?: AbortSignal, session?: ResolvedModelSpec): Promise<GradeOutcome> {
	const grader = resolveRoleSpec("grader", stores.settingsStore.readSettings());
	return gradeWithFallback({ grader, session }, (spec, runSignal) => gradeProblem(input, { engine: piEngineForSpec(spec), signal: runSignal }), signal);
}

export type RegradeResult = { ok: true } | { ok: false; status: number; error: string };

const BUSY: Exclude<RegradeResult, { ok: true }> = { ok: false, status: 409, error: "The tutor is writing right now. Try again when it has finished." };
const busy = (chatId: string): boolean => isTurnRunning(chatId) || compactionInFlight(chatId);

type ToolResult = LhMessage & { role: "toolResult"; toolCallId: string; toolName: string; isError?: boolean; details?: unknown };
const isConcludeResult = (m: LhMessage, callId: string): m is ToolResult => {
	const r = m as Partial<ToolResult>;
	return r.role === "toolResult" && r.toolCallId === callId && r.toolName === PRACTICE_CONCLUDE_TOOL && r.isError !== true;
};

/**
 * "Grade again" (owner, 2026-11-13): grade an ungraded concluded problem from
 * its stored transcript, with the same fallback, and write the grades into that
 * conclude result. This is the one place an earlier message is edited, so it is
 * refused while a turn or a compaction owns the record (their saves replace the
 * whole message list), and the sync merge keeps a graded result over an
 * ungraded copy of it (core/sync-merge.ts). A grading that fails again leaves
 * the record as it was.
 */
export async function regradeConcludedProblem(chatId: string, concludeCallId: string, grader: typeof gradeConcludedProblem = gradeConcludedProblem): Promise<RegradeResult> {
	const record = stores.chatStore.getChat(chatId);
	if (!record) return { ok: false, status: 404, error: "Unknown session" };
	const course = courseForTurn(chatId);
	if (!course?.skills) return { ok: false, status: 404, error: "Not a course practice session" };
	if (busy(chatId)) return BUSY;
	const stored = record.messages.find((m) => isConcludeResult(m, concludeCallId));
	if (!stored) return { ok: false, status: 404, error: "Unknown concluded problem" };
	if (!isUngraded(stored.details)) return { ok: false, status: 409, error: "This problem is already graded" };
	const span = problemSpanOf(record.messages, concludeCallId);
	const tagged = taggedSkillsOf(span);
	if (tagged.length === 0) return { ok: false, status: 400, error: "This problem has no skills to grade" };
	const names = new Map(course.skills().map((s) => [s.id, s.name]));
	const input: GradeInput = {
		skills: tagged.map((id) => ({ id, name: names.get(id) ?? id })),
		transcript: renderProblemSpan(span, concludeCallId),
		difficulty: resolveDifficulty(record.settings),
	};
	const session = resolveConversationSpec(record.settings, effectiveSettings().models.strong) ?? undefined;
	const outcome = await grader(input, undefined, session);
	if (outcome.grades.length === 0) {
		return { ok: false, status: 502, error: outcome.gradeError ? `The grader failed: ${outcome.gradeError}.` : "The grader gave no grades." };
	}
	// No await from here to the save: a turn that started while the grader ran owns the record.
	if (busy(chatId)) return BUSY;
	const fresh = stores.chatStore.getChat(chatId);
	if (!fresh || !fresh.messages.some((m) => isConcludeResult(m, concludeCallId) && isUngraded(m.details))) {
		return { ok: false, status: 409, error: "This problem is already graded" };
	}
	const messages = fresh.messages.map((m) => {
		if (!isConcludeResult(m, concludeCallId)) return m;
		const { grades: _grades, gradedBy: _gradedBy, gradeError: _gradeError, ...rest } = (typeof m.details === "object" && m.details !== null ? m.details : {}) as Record<string, unknown>;
		const details = { ...rest, grades: outcome.grades, ...(outcome.gradedBy ? { gradedBy: outcome.gradedBy } : {}), ...(outcome.gradeError ? { gradeError: outcome.gradeError } : {}) };
		return { ...m, details } as LhMessage;
	});
	stores.chatStore.saveMessages(chatId, messages);
	emit("record-changed", { chatId });
	// the course pages fold understanding from the records: tell them this one moved
	emit("courses-changed", {});
	return { ok: true };
}

const isFinishResult = (m: LhMessage, callId: string): m is ToolResult => {
	const r = m as Partial<ToolResult>;
	return r.role === "toolResult" && r.toolCallId === callId && r.toolName === FINISH_LESSON_TOOL && r.isError !== true;
};

/** What the grader reads of a lesson's final problem; null when the lesson has none. */
function finalGradeInput(record: ChatRecord, skill: { id: string; name: string }, finishCallId: string): GradeInput | null {
	const span = finalProblemSpanOf(record.messages, finishCallId);
	if (span.length === 0) return null;
	const hints = lessonHintsBlock(record.messages, finishCallId);
	const finalClarify = finalClarifyBlock(record.messages, record.clarifyThreads, finishCallId);
	return {
		skills: [skill],
		transcript: [renderFinalProblemSpan(span, finishCallId), hints, finalClarify].filter(Boolean).join("\n\n"),
		difficulty: "final problem of a lesson",
		lessonFinal: true,
		...(hints ? { lessonHints: true } : {}),
		...(finalClarify ? { lessonFinalClarify: true } : {}),
	};
}

/** The learner's objections being read right now: a second click waits for the first. */
const appealing = new Set<string>();

const gradesOn = (m: ToolResult): Grades => {
	const grades = (m.details as { grades?: unknown } | null | undefined)?.grades;
	return Array.isArray(grades) ? (grades as Grades).filter((g) => typeof g?.skill === "string" && (GRADES as readonly unknown[]).includes(g.grade)) : [];
};

/**
 * "I disagree with this grade" (docs/student-tools.md 6), on a graded practice problem or a finished lesson: another model
 * than the first grader's when there is one reads the same transcript with the learner's reason. The better grade of the two
 * is kept, with the reason and the answer, in the result the grade was read from. Once per problem.
 */
export async function appealGrade(chatId: string, callId: string, reason: string, review: typeof reviewGrade = reviewGrade): Promise<{ ok: true; raised: boolean } | Exclude<RegradeResult, { ok: true }>> {
	const record = stores.chatStore.getChat(chatId);
	if (!record) return { ok: false, status: 404, error: "Unknown session" };
	const course = courseForTurn(chatId);
	const isMine = (m: LhMessage): m is ToolResult => isConcludeResult(m, callId) || isFinishResult(m, callId);
	const stored = record.messages.find(isMine);
	if (!course || !stored) return { ok: false, status: 404, error: "Unknown problem" };
	if (busy(chatId)) return BUSY;
	const key = `${chatId}|${callId}`;
	const before = gradesOn(stored);
	if (before.length === 0) return { ok: false, status: 409, error: "This problem is not graded" };
	if (gradeAppealOf(stored.details) || appealing.has(key)) return { ok: false, status: 409, error: "A second grader has read this one already." };
	let input: GradeInput | null;
	if (stored.toolName === FINISH_LESSON_TOOL) input = course.lessonSkill ? finalGradeInput(record, course.lessonSkill, callId) : null;
	else {
		const names = new Map((course.skills?.() ?? []).map((s) => [s.id, s.name]));
		input = { skills: before.map((g) => ({ id: g.skill, name: names.get(g.skill) ?? g.skill })), transcript: renderProblemSpan(problemSpanOf(record.messages, callId), callId), difficulty: resolveDifficulty(record.settings) };
	}
	if (!input) return { ok: false, status: 400, error: "This problem cannot be graded again" };
	const settings = stores.settingsStore.readSettings();
	const first = resolveRoleSpec("grader", settings);
	const session = resolveConversationSpec(record.settings, effectiveSettings().models.strong) ?? undefined;
	const others = [session, resolveRoleSpec("checker", settings)].filter((s) => s && !(first && s.provider === first.provider && s.id === first.id));
	const spec = others[0] ?? first;
	if (!spec) return { ok: false, status: 502, error: `The grader failed: ${NO_GRADER_MODEL}.` };
	appealing.add(key);
	try {
		const verdict = await review({ ...input, before, reason }, { engine: piEngineForSpec(spec), signal: AbortSignal.timeout(GRADER_TIMEOUT_MS) });
		if (busy(chatId)) return BUSY;
		const fresh = stores.chatStore.getChat(chatId);
		if (!fresh?.messages.some(isMine)) return { ok: false, status: 404, error: "Unknown problem" };
		const appeal: GradeAppeal = { reason, at: new Date().toISOString(), before, raised: verdict.raised, answer: verdict.answer };
		// the reasons and hint weights of the grades that stand stay on them
		stores.chatStore.saveMessages(chatId, fresh.messages.map((m) => (isMine(m) ? ({ ...m, details: { ...(m.details as object), grades: verdict.grades, appeal } } as unknown as LhMessage) : m)));
		emit("record-changed", { chatId });
		emit("courses-changed", {});
		return { ok: true, raised: verdict.raised };
	} catch (err) {
		return { ok: false, status: 502, error: `The grader failed: ${gradeFailureReason(err instanceof Error ? err.message : String(err), { provider: spec.provider })}.` };
	} finally {
		appealing.delete(key);
	}
}

/** "Grade again" on an ungraded `finish_lesson` result (P0.4, 2026-12-21). */
export async function regradeLessonFinish(chatId: string, finishCallId: string, grader: typeof gradeConcludedProblem = gradeConcludedProblem): Promise<RegradeResult> {
	const record = stores.chatStore.getChat(chatId);
	if (!record) return { ok: false, status: 404, error: "Unknown session" };
	const course = courseForTurn(chatId);
	if (!course?.lessonSkill) return { ok: false, status: 404, error: "Not a course learn session" };
	if (busy(chatId)) return BUSY;
	const stored = record.messages.find((m) => isFinishResult(m, finishCallId));
	if (!stored) return { ok: false, status: 404, error: "Unknown finished lesson" };
	if (!isUngraded(stored.details)) return { ok: false, status: 409, error: "This lesson finish is already graded" };
	const input = finalGradeInput(record, course.lessonSkill, finishCallId);
	if (!input) return { ok: false, status: 400, error: "This lesson has no final problem to grade" };
	const session = resolveConversationSpec(record.settings, effectiveSettings().models.strong) ?? undefined;
	const outcome = await grader(input, undefined, session);
	if (outcome.grades.length === 0) {
		return { ok: false, status: 502, error: outcome.gradeError ? `The grader failed: ${outcome.gradeError}.` : "The grader gave no grades." };
	}
	if (busy(chatId)) return BUSY;
	const fresh = stores.chatStore.getChat(chatId);
	if (!fresh || !fresh.messages.some((m) => isFinishResult(m, finishCallId) && isUngraded(m.details))) {
		return { ok: false, status: 409, error: "This lesson finish is already graded" };
	}
	const messages = fresh.messages.map((m) => {
		if (!isFinishResult(m, finishCallId)) return m;
		const { grades: _grades, gradedBy: _gradedBy, gradeError: _gradeError, ...rest } = (typeof m.details === "object" && m.details !== null ? m.details : {}) as Record<string, unknown>;
		const details = { ...rest, grades: outcome.grades, ...(outcome.gradedBy ? { gradedBy: outcome.gradedBy } : {}), ...(outcome.gradeError ? { gradeError: outcome.gradeError } : {}) };
		return { ...m, details } as LhMessage;
	});
	stores.chatStore.saveMessages(chatId, messages);
	emit("record-changed", { chatId });
	emit("courses-changed", {});
	return { ok: true };
}
