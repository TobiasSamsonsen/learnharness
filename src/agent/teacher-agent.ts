import { createAppAgent } from "./app-agent.ts";
import { ANTIGRAVITY_PROVIDER } from "./antigravity/constants.ts";
import type { AcpFrontendOptions } from "./antigravity/acp-agent.ts";
import type { AfterToolCallContext, AgentEvent, AgentMessage, AgentTool, BeforeToolCallContext, PrepareNextTurnContext } from "@earendil-works/pi-agent-core";
import { invalidInputResult, questionResult } from "./tool-execute.ts";
import { providerEventObserver } from "./provider-events.ts";
import {
	createAssistantMessageEventStream,
	type Api,
	type AssistantMessage,
	type Model,
	type StreamFunction,
	type Usage,
} from "@earendil-works/pi-ai";
import { CUSTOM_PROVIDER } from "../core/auth-keys.ts";
import { PATHS } from "../../config.ts";
import { APP_IDENTITY, piEngineFor, type PiEngine, type ResolvedModelSpec } from "./models.ts";
import { effectivePromptSegments, SAVED_SESSION_EVIDENCE_SEGMENT } from "./prompt-segments.ts";
import {
	askUserQuestionTool,
	createProberTools,
	createTeacherTools,
	type ProbeDoneContext,
	type ProberToolContext,
	type TeacherToolContext,
} from "./tools.ts";
import { practiceTools, createPracticeGate, type PracticeGate, type PracticeToolContext } from "./tools/practice.ts";
import { pluginProblemTools, isPluginProblemPoseAcknowledgment, type NativePluginProblemContribution } from "./plugin-problem-tools.ts";
import { placementProbeTool, placementRecallTool } from "./tools/course.ts";
import { placementGradeAfterReadSketchHook } from "./placement-grade.ts";
import { FINISH_LESSON_TOOL, FINISH_SESSION_TOOL } from "../core/course-session.ts";
import { finishVocabularyProblem, lessonCoverageAtFinish, vocabularyRefusalText, type LessonVocabulary } from "../core/vocabulary-ledger.ts";
import { messagesSeenAtFinish } from "../core/learner-seen.ts";
import { hasUnreadPlacementSketch, placementProgressOf, type PlacementProgress, type PlacementSkillInfo } from "../core/placement-frontier.ts";
import { healToolRecord, withArgumentHeal } from "./tools/heal.ts";
import { sendToUserApplies, sendToUserTool } from "./tools/send-to-user.ts";
import { createQuerySessionsTool } from "./tools/query-sessions.ts";
import { createGrepSessionsTool, GREP_SESSIONS_TOOL } from "./tools/grep-sessions.ts";
import type { SessionMemory } from "../core/session-evidence.ts";
import { makeNarrationGuard, narrationGuardApplies, SEND_TO_USER_DELIVERY_RULE } from "./narration-guard.ts";
import { CLAUDE_CODE_PROVIDER } from "./claude-code/constants.ts";
import { CLAUDE_CODE_TOOL_NAMES_RULE } from "./claude-code/tool-names-rule.ts";
import { createReadTool, readTool } from "./tools/read.ts";
import { quizInputObject, quizInputProblems } from "../core/question-core.ts";
import { figureInputProblems } from "../core/figures/index.ts";
import { circuitSolveTool, figureGuideTool } from "./tools/figures.ts";
import { PLACEMENT_READ_SKETCH_ACK, readSketchTool } from "./tools/sketch.ts";
import { markWorkTool } from "./tools/mark-work.ts";
import { MARK_WORK_TOOL, typedLineCount } from "../core/line-marks.ts";
import { READ_SKETCH_TOOL, isDoubtfulReadResult, sketchIdsOf, sketchStatesOf } from "../core/sketch-gate.ts";
import { isHintPageId } from "../core/sketch.ts";
import { QUERY_SESSIONS_TOOL, QUESTION_TOOLS, TOGGLEABLE_TOOLS, type EnabledTools } from "../core/pending.ts";
import type { PluginToolContext } from "../core/plugins.ts";
import { toLlmMessages, nativeInputCause, newCheckNudgeMarker, PRACTICE_PROBLEM_TOOL, sendToUserText, type HintPageResolver, type LhMessage, type SketchImageResolver } from "../core/native-messages.ts";
import { PROSE_GATED_TOOLS, proseGateBlocks, proseGateReason, proseGateRefusedLast } from "../core/prose-gate.ts";
import { leadFloorBlocks, leadFloorReason } from "../core/lead-floor-gate.ts";
import { needsCheckNudge } from "../core/check-nudge.ts";
import { figureNudgeText, textFigureProblems } from "../core/figure-nudge.ts";
import { verdictGateProblem, verdictGateReason } from "../core/verdict-gate.ts";
import { VISUAL_GATE_REASON, visualGateBlocks } from "../core/visual-gate.ts";
import { SHOW_FIGURE_TOOL } from "../core/figure-show.ts";
import { createShowFigureTool } from "./tools/show-figure.ts";
import type { ChatGPTRequestCycle } from "./chatgpt-request-cycle.ts";
import { usageWasAdmitted } from "./subscription-request-cycle.ts";
import { PluginQuestionLedger, type NativePluginQuestionContribution } from "./plugin-question-tools.ts";
import { DEFAULT_LESSON_LANGUAGE, withLanguageDirective, type LessonLanguage } from "../core/language.ts";
import { lessonLengthSection } from "../core/lesson-length.ts";
import { difficultySection, type Difficulty } from "../core/difficulty.ts";
import { practiceGradeHook } from "./practice-grade.ts";
import { withSolutionCheck } from "./solution-verify.ts";
import { lessonGradeHook } from "./lesson-grade.ts";
import { finishGateProblem, finishGateReason } from "../core/final-problem.ts";
import { sourcesGateProblem, sourcesGateReason } from "../core/sources-gate.ts";

/**
 * The two teaching-side agents (docs/archive/probe-teach-split.md): the PROBER and
 * the TEACHER. Same transcript, different prompts and tool sets; the
 * chat-handler constructs ONE per request off the transcript's seam
 * (probe_done = teacher) — the STATELESS per-turn engine (docs/
 * docs/archive/pi-engine-swap.md §2): the persisted record is the source of truth, the
 * agent is rebuilt from it every POST and discarded at turn end.
 *
 * Engines are injectable so tests can pass a scripted faux engine and drive
 * deterministic lessons (see tests/chat-flow.test.ts).
 *
 * System prompts are COMPOSED per agent: system-prompt.md (the shared base:
 * agent, voice, philosophy, accuracy) + every numeric-prefix fragment in
 * that agent's directory (src/agent/prompts/prober/ or
 * src/agent/prompts/teacher/), in sorted filename order, then the shared/
 * fragments as a trailing appendix (question tools, learner files,
 * formatting) — the 2026-09-27 reorder: the agent's job and method lead,
 * the mechanics trail. Joined with `---` separators.
 *
 * ONLY numeric-prefix files load — the loader enforces the convention, so
 * non-fragment documentation (README.md, …) can live in the directories
 * without ever leaking into the model's prompt.
 */

/** Which agent's prompt directory to compose. Practice (2026-10-04)
 *  composes ONLY its own directory — see prompt-segments.ts. */
export type AgentKind = "prober" | "teacher" | "practice" | "placement";

/** Reserve conversation builtins even when role/mechanics/settings gates hide them.
 * New builtin names must join this catalog; actual turn tools are reserved too. */
export const CONVERSATION_TOOL_NAMES = Object.freeze([
	...QUESTION_TOOLS, ...TOGGLEABLE_TOOLS, QUERY_SESSIONS_TOOL, GREP_SESSIONS_TOOL, "probe_done", "read", "ls", "find", "grep",
	"plan_init", "list_sessions", "list_propositions", "problem", "conclude", sendToUserTool.name,
	// The fork's builtins: reserved so no plugin can shadow them (the actual turn's tools are reserved too, this covers the gated-out ones).
	"read_sketch", "mark_work", "figure_guide", "circuit_solve", "probe",
	// show_figure (owner, 2026-11-12 — core/figure-show.ts): rides every teacher, like read_sketch.
	"show_figure",
] as const);

// P2 (2026-09-19): segment discovery + override resolution live in ONE
// canonical place now — src/store/prompt-overrides.ts (listSourceSegments
// mirrors this loader's rules, shared/ included). The agent imports it for
// the static-file seam; the local fragment discovery helpers are retired.

/** Compose source/override segments in discovery order. Tool-gated doctrine
 * follows actual registration, including any override at that segment key. */
export function composeInstructions(kind: AgentKind, switches?: Record<string, boolean>, hasSessionMemory = false): string {
	const segments = effectivePromptSegments(kind, switches ?? {});
	return segments
		.filter(segment => hasSessionMemory || segment.path !== SAVED_SESSION_EVIDENCE_SEGMENT)
		.map((s) => (s.enabled ? s.overrideText! : s.sourceText))
		.map((t) => t.trim())
		.filter(Boolean)
		.join("\n\n---\n\n");
}

// Cache bare source composition per kind. Live turns re-read override files;
// any agent with the session memory tools also composes the gated fragment.
const composedInstructions: Record<AgentKind, string> = {
	prober: composeInstructions("prober"),
	teacher: composeInstructions("teacher"),
	practice: composeInstructions("practice"),
	placement: composeInstructions("placement"),
};

// Money channel (wave 4): the chat-handler passes a per-turn collector;
// every model call's usage lands in the chat record's turns log
// (ChatStore.appendTurnUsage). The narrow param keeps the seam honest.
export type StepUsageCollector = (usage: Usage) => void;

/** Per-request construction options (the handler wires all of these). */
export interface AgentBuildOptions {
	/** Model + stream function — tests inject a scripted faux engine. */
	engine?: PiEngine;
	callPurpose?: { background: boolean };
	requestCycle?: ChatGPTRequestCycle;
	/** Native session cache authority remains with the server-owned record. */
	acpResume?: Pick<AcpFrontendOptions, "resume" | "invalidateResume" | "historyHandoff">;
	/** Tentative context is consumed only when the native prompt was sent. */
	onNativePromptDispatched?: (messages: readonly AgentMessage[]) => void;
	/** Offline ACP transport fixture, analogous to an injected Pi stream. */
	runAcp?: AcpFrontendOptions["runAcp"];
	/** The initial transcript, as pi messages (the record IS agent state). */
	messages?: AgentMessage[];
	/** Money channel: one call per model request. */
	onUsage?: StepUsageCollector;
	/** Append-only reference updates before each already-scheduled internal
	 * model call. Does not schedule an extra call or interrupt live output. */
	contextUpdates?: (messages: readonly AgentMessage[]) => AgentMessage[];
	/** Validate the actual selected context after prepared/queued messages
	 * join, before dispatch. Throws through the SDK's normal failed-response
	 * lifecycle, never through the conversion seam. */
	validateContext?: (messages: readonly AgentMessage[]) => void;
	/** Tests may pass a bare tool registry to drive deterministic flows.
	 *  An explicit registry is NEVER toggle-filtered — the caller owns it. */
	tools?: Record<string, AgentTool<any>>;
	/** Server-owned per-turn resolver. Additive only; explicit tools test overrides
	 * bypass contributions entirely. No conversation identity means no factory call. */
	pluginContributions?: (context: PluginToolContext, reservedToolNames: readonly string[]) => {
		instructions: readonly string[];
		tools: readonly AgentTool<any>[];
		questionTypes?: readonly NativePluginQuestionContribution[];
		problemTypes?: readonly NativePluginProblemContribution[];
	};
	/** Per-user tool settings from chat-handler. An explicit false hides
	 *  the affected builtin; the main-session memory tools share one switch. */
	toolToggles?: EnabledTools;
	/** Host read ports supplied together, only for main session turns. */
	sessionMemory?: SessionMemory;
	/** Per-segment system-prompt override SWITCHES (the settings record's
	 *  agent.prompts map, absent key = off — same keys the settings routes
	 *  and effectivePromptSegments use). Provided → the prompt composes
	 *  fresh per turn, honoring enabled overrides (switch on + file
	 *  exists); absent → the cached pure-source composition. */
	promptSwitches?: Record<string, boolean>;
	/** The lesson's language (fork addition): its core/language.ts
	 *  conversation directive is appended to the prompt. Absent = English. */
	language?: LessonLanguage;
	/** The lesson's length and the learner's minutes per question (core/lesson-length.ts). Only the prober and the
	 *  teacher get it; no limit and no exam adds nothing to the prompt. */
	length?: { minutes: number; minutesPerQuestion: number; /** A course session's exam, "14 Dec 2026, 30 days left" (core/exam-plan.ts examWhen). */ exam?: string };
	/** The session's problem difficulty (fork addition, 2026-11-07 — core/difficulty.ts). Only the practice
	 *  agent is sized by it; absent adds nothing. */
	difficulty?: Difficulty;
	/** The session's frozen `<learner>` block (fork addition, 2026-11-11 — ChatSettings.learnerProfile). Only the teacher
	 *  and the practice agent get it (not the prober, not the placement test); absent or empty adds nothing. */
	learner?: string;
	/** The lesson's source material (fork addition): its system-prompt
	 *  section (core/materials.ts materialsPromptSection) and the lookup
	 *  tools (tools/materials.ts), added to every conversation agent. */
	materials?: { section: string; tools: AgentTool<any>[] };
	/** The open problem's model solution is in doubt (core/solution-check.ts): the practice agent solves it again. */
	solutionDoubt?: string;
	/** The time the session has, and what kind of session it is (server/courses.ts courseForTurn notes); every agent of the chat. */
	notes?: string;
	/** The course section (fork addition — docs/courses.md §4): a course
	 *  session's per-turn rules (core/course-session.ts), appended after
	 *  the material, and its tools (a Learn session's finish_lesson —
	 *  tools/course.ts), added to the registry. */
	course?: { section: string; tools?: AgentTool<any>[] };
	/** Sketch answers (fork addition, 2026-10-26): loads a stored sketch
	 *  page for the model projection (server/sketches.ts sketchImagesFor).
	 *  Absent → sketches reach the model as text stubs. */
	sketchImages?: SketchImageResolver;
	/** The pages a lesson hint was written from (owner, 2026-11-19): shown to the tutor with the hinted answer, until it has read them. */
	hintPages?: HintPageResolver;
	/** Native conversation identity: the existing persisted chat id, reused
	 * across reconstructed prober, teacher, and practice Agents.
	 * Debug: when set AND LH_PROVIDER_EVENTS=1, raw provider stream events
	 *  (pre-normalization) append to data/debug/provider-events/
	 *  <chatId>.jsonl via providerEventObserver — the GLM-truncation /
	 *  DeepSeek-id incident layer. Absent or env-off → no observer. */
	chatId?: string;
}

/**
 * The turn's question-stop rule (docs/archive/pi-engine-swap.md §2; Wave A
 * 2026-09-26, owner Option A): a question tool call (quiz /
 * ask_user_question) that RESOLVED — its synthetic "question posed" result
 * is not an error — ends the run: the learner's answer arrives as the next
 * POST. A call that FAILED authoring validation (error result) must NOT
 * stop the run — the model retries within the same turn, exactly the old
 * InvalidToolInputError semantics.
 *
 * Question results also carry terminate: true (tool-execute's
 * questionResult), so single-question batches stop natively at the pi
 * loop's own batch check; this finishTurn hook (0.87.1 rename of
 * shouldStopAfterTurn) is the
 * belt-and-suspenders HALF for the mixed batch (a question + other calls
 * in one message) that terminate-only semantics would let run on — the
 * learner cannot answer while a turn is in flight (per-chat 409), so a
 * cleanly-posed question MUST always end the turn. Practice's problem pose
 * has the same wait-for-the-learner contract, including mixed output/problem
 * batches; failed poses must still retry. Prober's `probe_done` has the same
 * clean-stop contract: once `probe_done` concludes cleanly (`!isError` and
 * `details.ok !== false`), the turn ends immediately so the queued handoff
 * steer wakes the teacher without a redundant closing turn. A batch with
 * only refused or errored `probe_done` calls can still retry; any matching
 * clean result has already concluded the probe. maxTurns is gone
 * (owner ruling 2026-09-25: no maximum-agent-turns net on the teaching
 * turn).
 */
function makeQuestionStopper(kind: AgentKind) {
	return (context: {
		message: { content: Array<{ type: string; id?: string; name?: string }> };
		toolResults: Array<{ toolCallId: string; toolName?: string; isError?: boolean; details?: unknown }>;
	}): boolean => {
		// A read_sketch that left doubts open ends the turn even in a mixed batch
		// (a refused conclude beside it would otherwise let the model carry on
		// and write the paragraph the card is waiting to hold back).
		if (context.toolResults.some(isDoubtfulReadResult)) return true;
		const questionCalled = new Set<string>();
		const probeDoneCalled = new Set<string>();
		for (const c of context.message.content) {
			if (c.type !== "toolCall" || c.name === undefined || c.id === undefined) continue;
			if ((QUESTION_TOOLS as readonly string[]).includes(c.name) || (kind === "practice" && c.name === PRACTICE_PROBLEM_TOOL)) {
				questionCalled.add(c.id);
			} else if (kind === "prober" && c.name === "probe_done") {
				probeDoneCalled.add(c.id);
			}
		}
		if (questionCalled.size === 0 && probeDoneCalled.size === 0) return false;
		const resultsById = new Map(context.toolResults.map((result) => [result.toolCallId, result]));
		const allQuestionsClean = questionCalled.size > 0 && [...questionCalled].every((id) => {
			const result = resultsById.get(id);
			return result !== undefined && !result.isError;
		});
		const anyProbeDoneClean = [...probeDoneCalled].some((id) => {
			const result = resultsById.get(id);
			return result !== undefined && !result.isError && (result.details as { ok?: unknown } | null | undefined)?.ok !== false;
		});
		return allQuestionsClean || anyProbeDoneClean;
	};
}

function isEmptyLengthResponse(message: AssistantMessage): boolean {
	if (message.stopReason !== "length") return false;
	return !message.content.some(
		(block) =>
			block.type === "toolCall" ||
			(block.type === "text" && block.text.trim().length > 0),
	);
}

function emptyLengthErrorMessage(model: Model<Api>): string {
	// The engine's model metadata is not necessarily the limit used by the
	// provider for this call (custom endpoint pins can change mid-run).
	const customGuidance = model.provider === CUSTOM_PROVIDER.id
		? " Check the model's maximum output in Settings → Accounts → Custom endpoint."
		: "";
	return `The model hit an output limit before this response produced a reply. Lower the thinking level if supported.${customGuidance} If Retry isn't available, send a new message to continue.`;
}

function normalizeEmptyLengthResponse(message: AssistantMessage, model: Model<Api>): AssistantMessage {
	if (!isEmptyLengthResponse(message)) return message;
	return {
		...message,
		stopReason: "error",
		errorMessage: emptyLengthErrorMessage(model),
	};
}

/**
 * Guard foreground turns against silent empty length-truncated responses
 * (issue #642): when a model spends its entire output budget on thinking
 * (or emits no visible text and no tool calls) and stops with `length`,
 * surface it as a retryable provider error instead of ending the turn
 * silently. Partial visible text and truncated tool calls pass through
 * untouched (pi-agent-core handles truncated tool calls via error results).
 */
function guardEmptyLengthStream(streamFn: StreamFunction): StreamFunction {
	return (model, context, options) => {
		const source = streamFn(model, context, options);
		const output = createAssistantMessageEventStream();
		void (async () => {
			let terminal = false;
			try {
				for await (const event of source) {
					if (event.type === "done") {
						terminal = true;
						const normalized = normalizeEmptyLengthResponse(event.message, model);
						output.push(
							normalized === event.message
								? event
								: { type: "error", reason: "error", error: normalized },
						);
					} else {
						if (event.type === "error") terminal = true;
						output.push(event);
					}
				}
				if (!terminal) {
					const final = await source.result();
					output.end(normalizeEmptyLengthResponse(final, model));
					return;
				}
			} catch (err) {
				if (!terminal) {
					const reason = options?.signal?.aborted ? "aborted" : "error";
					output.push({
						type: "error",
						reason,
						error: {
							role: "assistant",
							api: model.api,
							provider: model.provider,
							model: model.id,
							content: [],
							usage: {
								input: 0,
								output: 0,
								cacheRead: 0,
								cacheWrite: 0,
								totalTokens: 0,
								cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
							},
							stopReason: reason,
							errorMessage: err instanceof Error ? err.message : String(err),
							timestamp: Date.now(),
						},
					});
				}
			} finally {
				output.end();
			}
		})();
		return output;
	};
}

/** How many times one teacher gate (prose, lead floor, visual) may refuse within one run before it lets the call through. */
export const GATE_REFUSAL_CAP = 3;

/** A refusal counter for one run: `refuse(gate, blocks, reason)` is the block result while `gate` has refused at most
 *  GATE_REFUSAL_CAP times, then undefined (the gate lets the call through). A gate that does not block is not counted. */
/** Gates allowed fewer refusals per run than the cap: `vocabulary` (the lesson-terms finish check, core/vocabulary-ledger.ts)
 *  refuses at most once per lesson, which the transcript decides; this is the in-run guard (ported from YasushikoX). */
const GATE_ALLOWANCES: Readonly<Record<string, number>> = { vocabulary: 1 };

export function makeGateRefusals(cap = GATE_REFUSAL_CAP) {
	const refusals: Record<string, number> = {};
	return (gate: string, blocks: boolean, reason: string): { block: true; reason: string } | undefined => {
		if (!blocks) return undefined;
		refusals[gate] = (refusals[gate] ?? 0) + 1;
		return refusals[gate]! > Math.min(cap, GATE_ALLOWANCES[gate] ?? cap) ? undefined : { block: true, reason };
	};
}

/** The force-text step (owner, 2026-10-27): after the prose gate refuses a
 *  question, the next request is sent without the gated tools, so only text
 *  can come back; the one after it gets them back. Not on Claude Code, for
 *  now: it cannot change tools inside a live session, so each change would
 *  respawn `claude` and replay the transcript. */
const FORCE_TEXT_OFF_PROVIDERS: readonly string[] = ["claude-code"];

const hasGatedTool = (list: ReadonlyArray<{ name: string }> | undefined): boolean =>
	(list ?? []).some((t) => PROSE_GATED_TOOLS.includes(t.name));

/** The length section for this agent: only the prober and the teacher get one (practice and the course
 *  placement test have their own prompts); "" when there is nothing to add. */
function lengthFor(kind: AgentKind, length: AgentBuildOptions["length"]): string {
	if (!length || (kind !== "prober" && kind !== "teacher")) return "";
	return lessonLengthSection(kind, length, length.exam);
}

/** The difficulty section: only the practice agent is sized by it (the teacher and the prober are not);
 *  "" when there is nothing to add. */
function difficultyFor(kind: AgentKind, difficulty: AgentBuildOptions["difficulty"]): string {
	if (!difficulty || kind !== "practice") return "";
	return difficultySection(difficulty);
}

/** The learner-profile block: the prober, the teacher, and the practice agent; "" when there is none. */
function learnerFor(kind: AgentKind, learner: string | undefined): string {
	return kind === "teacher" || kind === "practice" || kind === "prober" ? (learner ?? "") : "";
}

/** The conversation agent's composed system prompt for one turn — the single
 *  source for the agent itself and for a side call that must read the same
 *  prompt (the clarification call, server/clarify.ts). */
export function agentSystemPrompt(
	kind: AgentKind,
	opts: Pick<AgentBuildOptions, "promptSwitches" | "language" | "materials" | "course" | "length" | "difficulty" | "learner" | "solutionDoubt" | "notes">,
	hasSessionMemory = false,
): string {
	const composed = opts.promptSwitches || hasSessionMemory
		? composeInstructions(kind, opts.promptSwitches, hasSessionMemory)
		: composedInstructions[kind]!;
	return withLanguageDirective(
		[composed, opts.materials?.section, opts.course?.section, lengthFor(kind, opts.length), difficultyFor(kind, opts.difficulty), learnerFor(kind, opts.learner), opts.notes, kind === "practice" ? opts.solutionDoubt : undefined].filter(Boolean).join("\n\n"),
		opts.language ?? DEFAULT_LESSON_LANGUAGE,
		"conversation",
	);
}

function baseAgentOptions(
	kind: AgentKind,
	opts: AgentBuildOptions,
	tools: AgentTool<any, any>[],
	nodeExists?: (nodeId: string) => boolean,
	practice?: {
		gate: PracticeGate;
		graphNodes: PracticeToolContext["graphNodes"];
		/** The session's skills and difficulty: a plugin-posed problem passes the same admission as a native one. */
		courseSkills?: PracticeToolContext["courseSkills"];
		difficulty?: PracticeToolContext["difficulty"];
	},
	/** The grader's hook (fork): the practice agent's runs after a conclude, a course lesson's teacher's after finish_lesson. */
	afterToolCall?: ReturnType<typeof practiceGradeHook>,
	/** A course Learn session's teacher (owner, 2026-11-13): finish_lesson waits for an answered final problem, and
	 *  plan_init for a look in the course's sources. */
	lessonGates = false,
	/** A course Learn session's vocabulary (WP5, core/vocabulary-ledger.ts): with its `refuse` on (a setting, off by default)
	 *  finish_lesson is refused once when a listed core term is neither introduced nor deferred; either way a clean finish
	 *  records the lesson's coverage line. Absent: the class has no coverage, nothing is checked. */
	lessonVocabulary?: LessonVocabulary,
) {
	// Practice never reaches the role fallback (the handler ALWAYS injects
	// the session's conversation engine — practice rides the same
	// conversation-spec resolution as teaching); the cast keeps AgentKind
	// ("practice" is not a ModelRole) honest about that.
	const engine = opts.engine ?? piEngineFor(kind as "prober" | "teacher");
	const stopper = makeQuestionStopper(kind);
	const forceText = kind === "teacher" && !FORCE_TEXT_OFF_PROVIDERS.includes(engine.model.provider);
	// Upstream's narration guard (v0.5.0) rides beside the fork's prose gate: its delivery rule is
	// appended to the conversation prompt when it applies, its hooks are chained below.
	const narrationGuard = narrationGuardApplies(kind, engine.model, opts.tools !== undefined);
	const narrationHooks = narrationGuard ? makeNarrationGuard() : undefined;
	// The fork's own builtins join the registry BEFORE it is bound and reserved below, so plugins can neither shadow
	// them nor lose them. read_sketch (Android plan M2) rides EVERY agent, always — practice builds its own (it shares
	// the conclude gate). A caller-owned registry (opts.tools — the tests') is never touched.
	if (!opts.tools && !tools.some((t) => t.name === READ_SKETCH_TOOL)) {
		tools = [
			...tools,
			...Object.values(
				healToolRecord({
					read_sketch: readSketchTool({
						known: () => sketchIdsOf(opts.messages ?? []),
						...(kind === "placement" ? { ack: PLACEMENT_READ_SKETCH_ACK } : {}),
					}),
				}),
			),
		];
	}
	// mark_work (2026-12-22, core/line-marks.ts) rides the teacher, always: a lesson question answered in the learner's own
	// words is marked line by line like a practice problem. It reads the RUN's history, so a page read this turn counts as read.
	if (!opts.tools && kind === "teacher" && !tools.some((t) => t.name === MARK_WORK_TOOL)) {
		tools = [...tools, ...Object.values(healToolRecord({
			mark_work: markWorkTool({
				lineCount: () => typedLineCount(agent.state.messages),
				unreadSketch: () => {
					const states = sketchStatesOf(agent.state.messages);
					return [...sketchIdsOf(agent.state.messages)].filter((id) => !isHintPageId(id) && !states.get(id)?.read).at(-1) ?? null;
				},
			}),
		}))];
	}
	// show_figure (owner, 2026-11-12 — core/figure-show.ts) rides the teacher, always: a finished visual/demo stays
	// hidden until it is called. It reads the RUN's history (the agent's state), so a figure handed in mid-run is found.
	if (!opts.tools && kind === "teacher" && !tools.some((t) => t.name === SHOW_FIGURE_TOOL)) {
		tools = [...tools, ...Object.values(healToolRecord({ show_figure: createShowFigureTool({ messages: () => agent.state.messages }) }))];
	}
	if (opts.materials) tools = [...tools, ...opts.materials.tools];
	if (opts.course?.tools) tools = [...tools, ...opts.course.tools];
	// Bind native read and preserve the kind/model-aware Claude output gate
	// before resolving additive plugins. Explicit registries remain caller-owned.
	const memory = opts.tools === undefined && opts.chatId && opts.toolToggles?.[QUERY_SESSIONS_TOOL] !== false
		? opts.sessionMemory : undefined;
	const builtinTools = [
		...tools.map((tool) => tool.name === "read" && tool.execute === readTool.execute
			? { ...tool, execute: createReadTool(engine.model).execute as AgentTool<any>["execute"] }
			: tool),
		...(sendToUserApplies(kind, engine.model, opts.tools !== undefined)
			? [withArgumentHeal(sendToUserTool)]
			: []),
		...(memory ? [createQuerySessionsTool(memory.query), createGrepSessionsTool(memory.grep)] : []),
	];
	const composedPrompt = agentSystemPrompt(kind, opts, !!memory);
	// Appended in order: the narration rule (teacher), then the claude-code tool-name rule (every kind, claude-code only).
	const builtinPrompt = [
		composedPrompt,
		narrationGuard ? SEND_TO_USER_DELIVERY_RULE : undefined,
		engine.model.provider === CLAUDE_CODE_PROVIDER ? CLAUDE_CODE_TOOL_NAMES_RULE : undefined,
	].filter((part): part is string => part !== undefined).join("\n\n---\n\n");
	const contributions = kind !== "placement" && opts.tools === undefined && opts.chatId && opts.pluginContributions
		? opts.pluginContributions({ chatId: opts.chatId, agent: kind }, [...CONVERSATION_TOOL_NAMES, ...builtinTools.map(tool => tool.name)])
		: undefined;
	const questionLedger = contributions?.questionTypes?.length && opts.chatId
		? new PluginQuestionLedger(contributions.questionTypes, opts.chatId, nodeExists) : undefined;
	const problemTools = kind === "practice" && practice && opts.chatId
		? pluginProblemTools(contributions?.problemTypes ?? [], opts.chatId, practice.gate, practice.graphNodes, { courseSkills: practice.courseSkills, difficulty: practice.difficulty }) : [];
	// Never replace the builtin prompt or tools, or mutate an already-running Agent.
	const systemPrompt = contributions?.instructions.length
		? [builtinPrompt, ...contributions.instructions].join("\n\n---\n\n")
		: builtinPrompt;
	const agentTools = contributions ? [...builtinTools, ...contributions.tools, ...(questionLedger?.tools ?? []), ...problemTools] : builtinTools;
	// The force-text step (fork): after the prose gate refuses a question, hide the gated tools for one request, then give
	// the whole registry back (contributions included, so a plugin's tools are never lost to it).
	let nudged = false;
	let figureNudged = false;
	const forceTextUpdate = (turn: PrepareNextTurnContext) => {
		if (!hasGatedTool(agentTools)) return undefined;
		const hidden = !hasGatedTool(turn.context.tools);
		const refused = proseGateRefusedLast(turn.context.messages);
		if (refused && !hidden) {
			return { context: { ...turn.context, tools: (turn.context.tools ?? []).filter((t) => !PROSE_GATED_TOOLS.includes(t.name)) } };
		}
		if (!refused && hidden) return { context: { ...turn.context, tools: agentTools } };
		return undefined;
	};
	// Debug recorder (owner, 2026-10-04): raw provider events when
	// LH_PROVIDER_EVENTS=1 and the caller handed a chatId; undefined is
	// the normal no-observer path (tests, env-off).
	const providerEvents = opts.chatId ? providerEventObserver(opts.chatId, kind) : undefined;
	const seenInputs = new Set((opts.messages ?? []).map((m) => (m as { id?: string }).id).filter(Boolean));
	const nativeAcp = engine.model.provider === ANTIGRAVITY_PROVIDER;
	const agent = createAppAgent({
		identity: APP_IDENTITY,
		sessionId: opts.chatId,
		initialState: {
			systemPrompt,
			model: engine.model,
			thinkingLevel: engine.level,
			tools: agentTools,
			messages: opts.messages ?? [],
		},
		streamFn: guardEmptyLengthStream(engine.streamFn),
		...(providerEvents ? { onProviderStreamEvent: providerEvents } : {}),
		// All hooks share the SDK's one beforeToolCall, and none overwrites another. In order: the prose gate (owner,
		// 2026-10-25 — core/prose-gate.ts: the TEACHER's quiz/explain is refused when nothing visible reached the learner
		// since his last graded answer; the refusal is an error result the model retries on, in the same turn), the lead
		// floor (owner, 2026-11-10 — core/lead-floor-gate.ts: a miss needs a real explanation, not a one-line filler) and
		// the visual gate (core/visual-gate.ts: a plan that calls for a picture gets it dispatched before the first teach
		// question); then upstream's narration guard (narration-marked thinking is not delivery); then the plugin
		// question ledger's exact-occurrence binding, which never refuses.
		...(kind === "teacher" || kind === "placement" || questionLedger || narrationHooks ? (() => {
			// A refusal cap (owner, 2026-11-10): after GATE_REFUSAL_CAP refusals by one gate in this run, that gate lets
			// the call through, so a model that keeps failing it cannot loop. Run-local: the agent is built once per turn.
			const refuse = makeGateRefusals();
			// WP5 review 2: the vocabulary refusal of one assistant message, shown to every finish_lesson call in it. The
			// allowance of one is per lesson, counted in SETTLED refusals (vocabularyRefusedBefore): two calls in one message
			// are prepared before either result exists, so they are one refusal event and both get it.
			const vocabularyRefusalOf = new WeakMap<object, { block: true; reason: string }>();
			return {
				beforeToolCall: async (call: BeforeToolCallContext, signal?: AbortSignal) => {
					const { assistantMessage, toolCall, context } = call;
					if (kind === "placement" && (toolCall.name === "probe" || toolCall.name === "recall" || toolCall.name === FINISH_SESSION_TOOL)) {
						const unread = hasUnreadPlacementSketch(context.messages as unknown as LhMessage[]);
						if (unread) {
							return {
								block: true,
								reason: `A sketch (${unread.sketchId}) is attached to the learner's last answer — call read_sketch on it first before posing the next question or finishing.`,
							};
						}
					}
					if (kind === "teacher") {
						const refused =
							refuse("prose", proseGateBlocks(context.messages, assistantMessage, toolCall.id, toolCall.name), proseGateReason(toolCall.name))
							?? refuse("lead-floor", leadFloorBlocks(context.messages, assistantMessage, toolCall.id, toolCall.name), leadFloorReason(toolCall.name))
							?? refuse(
								"visual",
								visualGateBlocks(context.messages, toolCall.name, (context.tools ?? []).map((t) => t.name), assistantMessage, toolCall.id),
								VISUAL_GATE_REASON,
							);
						if (refused) return refused;
						// The verdict gate (owner, 2026-11-14 — core/verdict-gate.ts): after a miss the next question stays on the node.
						const verdictProblem = verdictGateProblem(context.messages, assistantMessage, toolCall.name, call.args);
						const verdictRefused = verdictProblem ? refuse("verdict", true, verdictGateReason(verdictProblem)) : undefined;
						if (verdictRefused) return verdictRefused;
						// The finish gate (owner, 2026-11-13 — core/final-problem.ts): a course lesson finishes only after an
						// answered final problem. Same refusal cap as the gates above.
						const finishProblem = lessonGates ? finishGateProblem(context.messages, toolCall.name, toolCall.id) : null;
						const finishRefused = finishProblem ? refuse("finish", true, finishGateReason(finishProblem)) : undefined;
						if (finishRefused) return finishRefused;
						// The vocabulary check (WP5): once per lesson at most, on its own gate and allowance (agent/refusal-budget.ts), so it
						// never spends a refusal of the final-problem requirement. It counts only what had reached the learner when the call
						// was made: this message's prose, not its sibling calls, which have not settled yet (core/learner-seen.ts).
						// A setting, off by default (general.refuseFinishWithUnintroducedTerms, read into lessonVocabulary.refuse).
						if (lessonGates && lessonVocabulary?.refuse === true && toolCall.name === FINISH_LESSON_TOOL) {
							const sibling = vocabularyRefusalOf.get(assistantMessage);
							if (sibling) return sibling;
							let missing: ReturnType<typeof finishVocabularyProblem> = null;
							try {
								const seen = messagesSeenAtFinish(context.messages as unknown as LhMessage[], assistantMessage as unknown as LhMessage);
								missing = finishVocabularyProblem(lessonVocabulary, seen, call.args);
							} catch {
								missing = null; // nothing in one chat may break a lesson turn: an unreadable transcript refuses nothing
							}
							const vocabularyRefused = missing ? refuse("vocabulary", true, vocabularyRefusalText(missing)) : undefined;
							if (vocabularyRefused) {
								vocabularyRefusalOf.set(assistantMessage, vocabularyRefused);
								return vocabularyRefused;
							}
						}
						// The sources gate (owner, 2026-11-13 — core/sources-gate.ts): the plan of a course lesson comes after a look
						// in the course's sources.
						const sourcesProblem = lessonGates
							? sourcesGateProblem(context.messages, toolCall.name, call.args, (context.tools ?? []).map((t) => t.name), assistantMessage, toolCall.id)
							: null;
						const sourcesRefused = sourcesProblem ? refuse("sources", true, sourcesGateReason(sourcesProblem)) : undefined;
						if (sourcesRefused) return sourcesRefused;
					}
					const guarded = await narrationHooks?.beforeToolCall?.(call, signal);
					if (guarded?.block) return guarded;
					questionLedger?.validatedCall(call);
					return undefined;
				},
			};
		})() : {}),
		// The narration guard's after-hook only notes a delivery and overrides nothing, so a grader hook beside it (a
		// course lesson's teacher) still decides the result. Also guards finish_session against double closing summaries.
		afterToolCall: async (call: AfterToolCallContext, signal?: AbortSignal) => {
			if (call.toolCall.name === FINISH_SESSION_TOOL && !call.isError) {
				const at = call.assistantMessage.content.findIndex((b) => b.type === "toolCall" && b.id === call.toolCall.id);
				const before = call.assistantMessage.content.slice(0, at < 0 ? call.assistantMessage.content.length : at);
				let proseLen = 0;
				for (const b of before) {
					if (b.type === "text") proseLen += b.text.trim().length;
					const sent = sendToUserText(b);
					if (sent) proseLen += sent.trim().length;
				}
				if (proseLen >= 120) {
					return {
						content: [{ type: "text", text: "Logged: the session is finished. You already gave your closing summary — end your turn with no further text or tool calls." }],
					};
				}
			}
			const noted = await narrationHooks?.afterToolCall?.(call, signal);
			const after = (await afterToolCall?.(call, signal)) ?? noted;
			// WP5: a clean finish records what the lesson covered of its listed terms, fixed as of now (the lesson result reads
			// it back, so later lessons never change it); counted exactly as the vocabulary check counts.
			if (lessonGates && lessonVocabulary && call.toolCall.name === FINISH_LESSON_TOOL && !(after?.isError ?? call.isError)) {
				let coverage: ReturnType<typeof lessonCoverageAtFinish> = null;
				try {
					coverage = lessonCoverageAtFinish(lessonVocabulary, messagesSeenAtFinish(call.context.messages as unknown as LhMessage[], call.assistantMessage as unknown as LhMessage));
				} catch {
					coverage = null; // no line rather than a broken finish
				}
				if (coverage) {
					const details = after?.details ?? call.result.details;
					return { ...(after ?? {}), details: { ...(details && typeof details === "object" ? details : {}), coverage } };
				}
			}
			return after;
		},
		// 0.87.1: shouldStopAfterTurn → finishTurn. Same call point (after
		// tool results attach, before turn_end) and `{ action: "end" }` still
		// exits BEFORE the steering poll — the parked-marker stranding our
		// Wave C registerLiveAgent-before-runPiTurn design depends on.
		// undefined preserves normal scheduling (the old boolean false).
		finishTurn: (turn) => {
			// A figure the learner could not see drawn (owner, 2026-11-25 — core/figure-nudge.ts): a text-only stop whose figures do not parse or
			// lay out gets ONE hidden reminder listing the problems; the question tools already refuse such a figure outright.
			if (!figureNudged && kind === "teacher") {
				const problems = textFigureProblems(turn.message);
				if (problems.length > 0) {
					figureNudged = true;
					agent.followUp(newCheckNudgeMarker(figureNudgeText(problems)) as unknown as AgentMessage);
					return undefined;
				}
			}
			// End a teaching turn with a check (owner, 2026-11-18 — core/check-nudge.ts): a text-only stop that replies to a teach answer gets ONE
			// hidden reminder per run, handed to pi as a follow-up, so the run continues at its own stop instead of ending with nothing to answer.
			if (!nudged && kind === "teacher" && hasGatedTool(agentTools) && needsCheckNudge(agent.state.messages, turn.message)) {
				nudged = true;
				agent.followUp(newCheckNudgeMarker() as unknown as AgentMessage);
				return undefined;
			}
			// A plugin question's acknowledgment (or a plugin problem's pose) ends the run, like a native question.
			if (turn.toolResults.some(result => questionLedger?.isAcknowledgment(result) || (kind === "practice" && isPluginProblemPoseAcknowledgment(result))) || stopper(turn)) return { action: "end" };
			// The forced text-only reply is in: one more request, tools back.
			if (
				forceText &&
				hasGatedTool(agentTools) &&
				!hasGatedTool(turn.context.tools) &&
				turn.message.stopReason === "stop" &&
				turn.message.content.some((b) => b.type === "text" && b.text.trim().length > 0) &&
				!turn.message.content.some((b) => b.type === "toolCall")
			)
				return { action: "continue" };
			return undefined;
		},
		// Wave C (2026-09-26, owner correction same day): markers handed to a
		// live run drain from pi's STEERING queue — the lesson loop is one
		// continuous teach→quiz→teach run, so delivery must inject at turn
		// boundaries INSIDE the run, not wait for it to stop (follow-ups).
		// "all" joins every handed marker at one boundary, matching the idle
		// wake's carry-everything semantics (the default "one-at-a-time"
		// would spend one teacher turn per marker).
		steeringMode: "all",
		// Wave B (owner-approved 2026-09-26): the model-facing conversion is
		// THE app seam — markers flatten to their canonical user text
		// (HANDOFF_TEXT / steer text, all single-sourced),
		// UI-only markers (plan-block) drop, the app's id fields strip, and
		// an abort's dangling question call gets its INTERRUPTED result. It
		// must never throw (pi's convertToLlm contract).
		convertToLlm: (messages) => toLlmMessages(messages, { sketchImage: opts.sketchImages, ...(opts.hintPages ? { hintPages: opts.hintPages } : {}) }),
		// Two sources may change the next request, and neither may silence the other (the later of two spreads would):
		// the force-text step (fork) and upstream's side-conversation updates (new exchanges appended before the request).
		...(forceText || opts.contextUpdates ? { prepareNextTurnWithContext: (turn: PrepareNextTurnContext) => {
			const forced = forceText ? forceTextUpdate(turn) : undefined;
			const messages = opts.contextUpdates?.((forced?.context ?? turn.context).messages as AgentMessage[]) ?? [];
			if (!forced && messages.length === 0) return undefined;
			return { ...(forced ?? {}), ...(messages.length ? { messages } : {}) };
		} } : {}),
		prepareRequest: (request) => {
			if (opts.callPurpose) {
				let learner = false, automatic = false;
				const messages = request.context.messages;
				for (const message of messages) {
					const id = (message as { id?: string }).id;
					const cause = nativeInputCause(message, messages.slice(0, messages.indexOf(message)));
					if (cause === "neutral") continue;
					if (id && seenInputs.has(id)) continue;
					if (id) seenInputs.add(id);
					if (cause === "learner" && id) learner = true;
					else automatic = true; // missing/unrecognized identity never grants foreground
				}
				if (automatic) opts.callPurpose.background = true;
				else if (learner) opts.callPurpose.background = false;
			}
			opts.requestCycle?.prepare(request);
			try { opts.validateContext?.(request.context.messages); }
			catch (error) {
				opts.requestCycle?.rejectLocalRequest();
				throw error;
			}
		},
	}, {
		chatId: opts.chatId, onUsage: opts.onUsage, runAcp: opts.runAcp, ...opts.acpResume,
		// Main tutoring/practice turns must actually reply or call a LearnHarness
		// tool. Background and worker adapters have independent completion rules.
		requireVisibleReply: nativeAcp && !!opts.chatId,
		onPromptDispatched: opts.onNativePromptDispatched,
		...(questionLedger ? {
			annotatedQuestionToolNames: questionLedger.tools.map(tool => tool.name),
			attestAnnotatedQuestionAck: (assistant, call, result) => questionLedger.attestNativeAck(assistant, call, result),
		} : {}),
		normalizeAssistant: (message) => normalizeEmptyLengthResponse(message, engine.model),
	});
	questionLedger?.bind(agent);
	// ACP reports aggregate prompt usage after streamed tool-call snapshots
	// have settled; its dedicated callback, not each snapshot, owns billing.
	if (opts.onUsage && !nativeAcp) {
		agent.subscribe((event: AgentEvent) => {
			if (event.type === "message_end" && event.message.role === "assistant" && "usage" in event.message) {
				// A cancelled call is not a billed step (partial/estimated
				// usage on an aborted message is not money spent).
				if (event.message.stopReason === "aborted" || !usageWasAdmitted(event.message.usage) || (opts.requestCycle && !opts.requestCycle.acceptsUsage(event.message))) return;
				opts.onUsage!(event.message.usage);
			}
		});
	}
	return agent;
}

/**
 * The PROBER (agent A): the quizzing tool (quiz, or explain under free
 * recall — no nodeId either way) + ask + probe_done, lean on
 * probing doctrine. Its whole job is bracketing the learner's edge and
 * concluding with the assessment (probe_done) — which also queues the
 * handoff wake (see tools/probe.ts) and is the transcript seam the
 * handler keys teacher construction on.
 */
export function createProberAgent(ctx: ProberToolContext, opts: AgentBuildOptions = {}) {
	return baseAgentOptions("prober", opts, Object.values(createProberTools(ctx, opts.toolToggles)));
}

/**
 * The TEACHER (agent B): enters at planning (the probe is already
 * concluded — its assessment is in the transcript), owns plan_init and the
 * full toolset (teach questions with validated nodeId, the map, research,
 * demos).
 */
export function createTeacherAgent(
	// Optional so tests can construct a bare mock-driven agent (no storage
	// wiring): without ctx the tools fall back to the validation-free
	// question set. The handler ALWAYS passes ctx (the composition root).
	ctx?: TeacherToolContext,
	opts: AgentBuildOptions = {},
) {
	const tools = opts.tools ?? (ctx ? createTeacherTools(ctx, opts.toolToggles) : bareQuestionTools());
	// A course lesson (owner, 2026-11-13): the grader rates the final problem when finish_lesson goes through.
	const gradeHook = ctx?.lesson ? lessonGradeHook(ctx.lesson) : undefined;
	return baseAgentOptions("teacher", opts, Object.values(tools), ctx
		? nodeId => ctx.chatStore.getChat(ctx.chatId)?.tree?.nodes.some(node => node.id === nodeId) ?? false
		: undefined, undefined, gradeHook, ctx?.lesson !== undefined, ctx?.lesson?.vocabulary);
}

/** The bare teach question set (tests, bare agents): quiz with the shared
 *  authoring refinement (quizInputProblems, run in execute — returns an
 *  invalidInputResult isError result the model retries on, pi 1.0
 *  convention) but NO per-session nodeId check (no record to read),
 *  plus ask. */
export function bareQuestionTools(): Record<string, AgentTool<any>> {
	// A typed const (not an inline literal): the specific AgentTool typing
	// gives execute its precise Static input; heterogeneous records take
	// AgentTool<any>, whose loose Static would smudge it to unknown.
	const quiz: AgentTool<typeof quizInputObject> = {
		name: "quiz",
		label: "quiz",
		description: "Ask the learner a graded question.",
		parameters: quizInputObject,
		executionMode: "sequential",
		execute: async (_toolCallId, input) => {
			const problems = [...quizInputProblems(input), ...figureInputProblems(input)];
			if (problems.length > 0) return invalidInputResult("quiz", problems);
			return questionResult();
		},
	};
	// healToolRecord (owner, 2026-10-09 — the whitehead generalization):
	// the bare quiz carried NO prepareArguments at all — not even the
	// options-unwrap; now it gets the full standard heal like every tool.
	return healToolRecord({
		quiz,
		ask_user_question: askUserQuestionTool,
		figure_guide: figureGuideTool,
		circuit_solve: circuitSolveTool,
	});
}

/**
 * The PRACTITIONER (practice sessions, owner design 2026-10-04): built
 * from turn 1 of a kind:"practice" session — no prober→teacher split,
 * no plan tools, no question tools. Its registry is problem + conclude
 * alongside file, image-display, research/PDF and gated graph-reader tools
 * (tools/practice.ts); the doctrine prompt (prompts/practice/) carries the
 * method. A successful problem pose ends
 * the run, natively for a problem-only batch and via the shared stop hook
 * for a mixed batch (including caller-injected legacy output tools).
 * Practice uses ordinary final prose, not the explicit output tool.
 */
export function createPracticeAgent(ctx: PracticeToolContext, opts: AgentBuildOptions = {}) {
	// The practice grader (owner, 2026-11-09): a concluded problem's per-skill grades come from a second model, written into the conclude result.
	const gradeHook = ctx.courseSkills ? practiceGradeHook({ courseSkills: ctx.courseSkills, ...(ctx.difficulty ? { difficulty: ctx.difficulty } : {}), ...(ctx.sessionModel ? { sessionModel: ctx.sessionModel } : {}) }) : undefined;
	// Explicit test registries bypass all builtin construction and contributions.
	if (opts.tools !== undefined) return baseAgentOptions("practice", opts, Object.values(opts.tools), undefined, undefined, gradeHook);
	const gate = createPracticeGate(ctx);
	return baseAgentOptions("practice", opts, Object.values(practiceTools(ctx, gate)), undefined,
		{ gate, graphNodes: ctx.graphNodes, courseSkills: ctx.courseSkills, difficulty: ctx.difficulty }, withSolutionCheck(ctx.chatId, () => gate.callId, gradeHook));
}

/**
 * The PLACEMENT TESTER (course placement test, owner 2026-10-25): a
 * conversation session built from turn 1 like practice — no probe→teach
 * split, no plan. Its registry is the skill-tagged multiple-choice probe
 * (tools/course.ts) + ask; its doctrine is prompts/placement/ plus the
 * course section. The answers are the evidence (core/mastery.ts).
 */
export function createPlacementAgent(
	ctx: {
		skills: () => ReadonlyArray<{ id: string; name: string }>;
		placementSkills?: readonly PlacementSkillInfo[];
		sessionModel?: ResolvedModelSpec;
	},
	opts: AgentBuildOptions = {},
) {
	let liveMessages: () => LhMessage[] = () => (opts.messages ?? []) as unknown as LhMessage[];
	const getProgress = (): PlacementProgress | undefined => (ctx.placementSkills ? placementProgressOf(liveMessages(), ctx.placementSkills) : undefined);
	const tools = opts.tools ?? healToolRecord({
		probe: placementProbeTool(ctx.skills, getProgress),
		recall: placementRecallTool(ctx.skills, getProgress),
		ask_user_question: askUserQuestionTool,
		figure_guide: figureGuideTool,
		circuit_solve: circuitSolveTool,
	});
	const gradeHook = ctx.placementSkills
		? placementGradeAfterReadSketchHook({ placementSkills: ctx.placementSkills, sessionModel: ctx.sessionModel })
		: undefined;
	const agent = baseAgentOptions("placement", opts, Object.values(tools), undefined, undefined, gradeHook);
	liveMessages = () => agent.state.messages as unknown as LhMessage[];
	return agent;
}

export type ProberAgent = ReturnType<typeof createProberAgent>;
export type TeacherAgent = ReturnType<typeof createTeacherAgent>;
export type PracticeAgent = ReturnType<typeof createPracticeAgent>;
export type PlacementAgent = ReturnType<typeof createPlacementAgent>;
export type TeachingAgent = ProberAgent | TeacherAgent | PracticeAgent | PlacementAgent;

