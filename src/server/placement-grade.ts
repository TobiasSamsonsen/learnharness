import type { AssistantMessage } from "@earendil-works/pi-ai";
import { piEngineForSpec, type ResolvedModelSpec } from "../agent/models.ts";
import { buildPlacementGradeInput, type PlacementGradeOutcome } from "../agent/placement-grade.ts";
import { gradePlacementAnswer, type PlacementGradeInput } from "../agent/subagents/placement-grader.ts";
import { emit } from "../core/events.ts";
import { gradeFailureReason, NO_GRADER_MODEL } from "../core/grade-failure.ts";
import type { Grade } from "../core/mastery.ts";
import type { LhMessage } from "../core/native-messages.ts";
import type { QuestionAnswerData } from "../core/question-core.ts";
import { readSketchCall } from "../core/sketch-gate.ts";
import { resolveConversationSpec, resolveRoleSpec } from "../core/settings-resolution.ts";
import { compactionInFlight } from "./compaction.ts";
import { courseForTurn } from "./courses.ts";
import { effectiveSettings, stores } from "./stores.ts";
import { isTurnRunning } from "./turn-liveness.ts";

const GRADER_TIMEOUT_MS = 90_000;
const FALLBACK_TIMEOUT_MS = 60_000;

type Attempt = { ok: true; grade: Grade } | { ok: false; reason: string };

async function attempt(
	spec: ResolvedModelSpec | undefined,
	run: (spec: ResolvedModelSpec, signal: AbortSignal) => Promise<Grade>,
	limitMs: number,
	signal?: AbortSignal,
): Promise<Attempt> {
	if (!spec) return { ok: false, reason: NO_GRADER_MODEL };
	const timeout = AbortSignal.timeout(limitMs);
	try {
		const grade = await run(spec, AbortSignal.any([...(signal ? [signal] : []), timeout]));
		return { ok: true, grade };
	} catch (err) {
		if (signal?.aborted) throw err;
		const message = err instanceof Error ? err.message : String(err);
		console.warn(`[placement-grade] grading on ${spec.provider}/${spec.id} failed: ${message}`);
		return { ok: false, reason: gradeFailureReason(message, { provider: spec.provider, timedOut: timeout.aborted }) };
	}
}

export async function gradePlacementSubmissionServer(
	input: PlacementGradeInput,
	signal?: AbortSignal,
	session?: ResolvedModelSpec,
): Promise<PlacementGradeOutcome> {
	const grader = resolveRoleSpec("grader", stores.settingsStore.readSettings());
	const first = await attempt(grader, (spec, runSignal) => gradePlacementAnswer(input, { engine: piEngineForSpec(spec), signal: runSignal }), GRADER_TIMEOUT_MS, signal);
	if (first.ok) return { grade: first.grade };
	const sameModel = grader !== undefined && session !== undefined && grader.provider === session.provider && grader.id === session.id;
	if (!session || sameModel) return { gradeError: first.reason };
	const second = await attempt(session, (spec, runSignal) => gradePlacementAnswer(input, { engine: piEngineForSpec(spec), signal: runSignal }), FALLBACK_TIMEOUT_MS, signal);
	if (second.ok) return { grade: second.grade, gradedBy: "session", gradeError: first.reason };
	return { gradeError: first.reason };
}

export type PlacementRegradeResult = { ok: true } | { ok: false; status: number; error: string };

const PLACEMENT_BUSY: PlacementRegradeResult = { ok: false, status: 409, error: "The tutor is writing right now. Try again when it has finished." };
const isPlacementBusy = (chatId: string): boolean => isTurnRunning(chatId) || compactionInFlight(chatId);
const PLACEMENT_TOOL_NAMES = new Set(["probe", "recall", "read_sketch"]);

type ToolResultMsg = LhMessage & { role: "toolResult"; toolCallId: string; toolName: string; isError?: boolean; details?: unknown };
const isPlacementResult = (m: LhMessage, callId: string): m is ToolResultMsg => {
	const r = m as Partial<ToolResultMsg>;
	return r.role === "toolResult" && r.toolCallId === callId && PLACEMENT_TOOL_NAMES.has(r.toolName ?? "") && r.isError !== true;
};

function needsPlacementRegrade(details: unknown): boolean {
	if (!details || typeof details !== "object") return true;
	const pg = (details as { placementGrade?: { grade?: unknown; gradeError?: unknown } }).placementGrade;
	if (!pg) return true;
	return typeof pg.grade !== "string" || Boolean(pg.gradeError);
}

/** "Grade again" on an ungraded or errored placement `probe` / `recall` / `read_sketch` result (P0.4, 2026-12-21). */
export async function regradePlacementAnswer(
	chatId: string,
	toolCallId: string,
	grader: typeof gradePlacementSubmissionServer = gradePlacementSubmissionServer,
): Promise<PlacementRegradeResult> {
	const record = stores.chatStore.getChat(chatId);
	if (!record) return { ok: false, status: 404, error: "Unknown session" };
	const course = courseForTurn(chatId);
	if (course?.mode !== "placement" || !course.skills) return { ok: false, status: 404, error: "Not a placement session" };
	if (isPlacementBusy(chatId)) return PLACEMENT_BUSY;
	const stored = record.messages.find((m) => isPlacementResult(m, toolCallId));
	if (!stored) return { ok: false, status: 404, error: "Unknown placement answer" };
	if (!needsPlacementRegrade(stored.details)) return { ok: false, status: 409, error: "This placement answer is already graded" };

	let callBlock: { name: string; arguments?: unknown } | undefined;
	let answer: QuestionAnswerData | undefined;
	let sketchReading: { reading: string; uncertain?: string[] } | undefined;
	const idx = record.messages.indexOf(stored);

	if (stored.toolName === "read_sketch") {
		let readCall: { arguments?: unknown } | undefined;
		for (const m of record.messages) {
			if (m.role !== "assistant") continue;
			const found = (m as AssistantMessage).content.find((b) => b.type === "toolCall" && b.id === toolCallId);
			if (found && found.type === "toolCall") {
				readCall = found;
				break;
			}
		}
		const parsedRead = readSketchCall(readCall?.arguments);
		if (!parsedRead) return { ok: false, status: 400, error: "Could not locate sketch reading for this call" };
		sketchReading = parsedRead.reading;
		for (let i = idx - 1; i >= 0; i--) {
			const m = record.messages[i]!;
			if (m.role !== "toolResult" || m.isError || (m.toolName !== "probe" && m.toolName !== "recall")) continue;
			const d = m.details as QuestionAnswerData | undefined;
			if (!d || typeof d !== "object") continue;
			answer = d;
			for (let j = i - 1; j >= 0; j--) {
				const pm = record.messages[j]!;
				if (pm.role !== "assistant") continue;
				const pc = (pm as AssistantMessage).content.find((b) => b.type === "toolCall" && b.id === m.toolCallId);
				if (pc && pc.type === "toolCall") {
					callBlock = pc;
					break;
				}
			}
			break;
		}
	} else {
		answer = (stored.details ?? {}) as unknown as QuestionAnswerData;
		for (const m of record.messages) {
			if (m.role !== "assistant") continue;
			const found = (m as AssistantMessage).content.find((b) => b.type === "toolCall" && b.id === toolCallId);
			if (found && found.type === "toolCall") {
				callBlock = found;
				break;
			}
		}
	}

	if (!callBlock || !answer) return { ok: false, status: 400, error: "Could not locate placement question for this call" };
	const rawSkill = (callBlock.arguments as { skill?: unknown } | undefined)?.skill;
	const skillId = typeof rawSkill === "string" ? rawSkill : "";
	const skill = course.skills().find((s) => s.id === skillId);
	if (!skill) return { ok: false, status: 400, error: "This placement question has no valid skill" };

	const input = buildPlacementGradeInput(callBlock, answer, skill, sketchReading);
	const session = resolveConversationSpec(record.settings, effectiveSettings().models.strong) ?? undefined;
	const outcome = await grader(input, undefined, session);
	if (!outcome.grade) {
		return { ok: false, status: 502, error: outcome.gradeError ? `The grader failed: ${outcome.gradeError}.` : "The grader gave no grade." };
	}
	if (isPlacementBusy(chatId)) return PLACEMENT_BUSY;
	const fresh = stores.chatStore.getChat(chatId);
	if (!fresh || !fresh.messages.some((m) => isPlacementResult(m, toolCallId) && needsPlacementRegrade(m.details))) {
		return { ok: false, status: 409, error: "This placement answer is already graded" };
	}
	const placementGrade = {
		skill: skill.id,
		grade: outcome.grade,
		...(outcome.gradedBy ? { gradedBy: outcome.gradedBy } : {}),
		...(outcome.gradeError ? { gradeError: outcome.gradeError } : {}),
	};
	const messages = fresh.messages.map((m) => {
		if (!isPlacementResult(m, toolCallId)) return m;
		const rest = (typeof m.details === "object" && m.details !== null ? m.details : {}) as Record<string, unknown>;
		return { ...m, details: { ...rest, placementGrade } } as LhMessage;
	});
	stores.chatStore.saveMessages(chatId, messages);
	emit("record-changed", { chatId });
	emit("courses-changed", {});
	return { ok: true };
}
