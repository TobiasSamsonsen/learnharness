/**
 * THE PRACTICE TOOLS (practice sessions, owner design 2026-10-04): the
 * practice agent's interaction tools — `problem` (pose: terminates the turn;
 * the commitment rides the call's arguments, hidden from the learner UI)
 * and `conclude` (end the problem: normal result, allowing closing prose).
 * The registry also carries side tools. The gating law (owner
 * ruling): an agent cannot pose while a problem is active and cannot
 * conclude with nothing active — activeProblemOf is the single fold both
 * gates read.
 *
 * Mechanics-only descriptions (the doctrine ruling, 2026-10-04): the tool
 * descriptions carry WHAT to pass and WHAT happens — the theory, the
 * commit-before-pose law, the hint ladder all live in the system prompt
 * (prompts/practice/10-doctrine.md).
 */

import { Type, type Static } from "typebox";
import { practiceProblemInputSchema } from "../../core/practice-problems.ts";
import type { AgentMessage, AgentTool } from "@earendil-works/pi-agent-core";
import { resolveTargetId } from "../../core/chains.ts";
import { readTool } from "./read.ts";
import { lsTool } from "./ls.ts";
import { findTool } from "./find.ts";
import { grepTool } from "./grep.ts";
import { jobTools, type JobToolContext } from "./jobs.ts";
import { proberGraphTools, type GraphToolContext } from "./graph.ts";
import { createShowImageTool } from "./show-image.ts";
import type { ChatStore } from "../../core/ports.ts";
import { activeProblemOf } from "../../core/native-messages.ts";
import { givenConcludeProblems, hintOutcomeProblems, practiceHintsOf, type HintSize } from "../../core/hints.ts";
import { figureInputProblems, sliderAnswerProblems, sliderQuestionProblems } from "../../core/figures/index.ts";
import { circuitSolveTool, figureGuideTool } from "./figures.ts";
import type { LhMessage } from "../../core/native-messages.ts";
import { concludeResult, invalidInputResult, problemResult } from "../tool-execute.ts";
import { solutionVerifier } from "../solution-verify.ts";
import { healEncodedArguments, healToolRecord } from "./heal.ts";
import { readSketchTool } from "./sketch.ts";
import { markWorkTool } from "./mark-work.ts";
import { typedLineCount } from "../../core/line-marks.ts";
import { fullStatementOf, partProblems, partsDoneOf, problemPartsOf } from "../../core/problem-parts.ts";
import { noteSketchRead, sketchConcludeProblems, sketchGateOf, sketchIdsOf, type SketchGate } from "../../core/sketch-gate.ts";
import { difficultyInfo, maxSkillsFor, shortStatementProblems, type Difficulty } from "../../core/difficulty.ts";
import type { ResolvedModelSpec } from "../models.ts";


/** The record-reading context the gates need (the plan-tools idiom). */
export interface PracticeToolContext {
	chatId: string;
	chatStore: { getChat(id: string): { messages: LhMessage[]; kind?: string } | null } & Partial<Pick<ChatStore, "saveImageSnapshot">>;
	/** The WHOLE-graph node list, read fresh per pose (owner round 9 — the
	 *  mastery-trace contract): targets validate against every proposition,
	 *  not just the session's picks, so pickless sessions and future
	 *  graph-tools poses stay valid. Absent (tests) = no validation. */
	graphNodes?: () => ReadonlyArray<Pick<import("../../core/contracts/graph.ts").GraphNode, "id" | "name">>;
	/** THE RARELY-NEEDED SET (owner round 10, 2026-10-05): the map readers
	 *  behind the SAME settings gate as the prober's (graphToolsEnabled at
	 *  the composition root); the research + pdf jobs (both keyless).
	 *  Each absent context (tests) = absent from the registry. */
	graph?: GraphToolContext;
	jobs?: JobToolContext;
	/** COURSE SESSIONS (fork addition — docs/courses.md §1.4): the
	 *  session's skills. Present → the problem tool carries a `skills`
	 *  field, validated against exactly these (names normalize to ids).
	 *  Absent → the field does not exist. */
	courseSkills?: () => ReadonlyArray<{ id: string; name: string }>;
	/** The session's problem difficulty (fork addition, 2026-11-07 — core/difficulty.ts), resolved per turn.
	 *  Present → the problem tool rejects more skill tags than the level allows (course sessions, where
	 *  skills exist). Absent → no cap. */
	difficulty?: Difficulty;
	/** The model the session runs on (owner, 2026-11-13): the practice grader's fallback when its own
	 *  model fails (agent/practice-grade.ts). Absent → no fallback. */
	sessionModel?: ResolvedModelSpec;
}

/** TURN-SCOPED GATE STATE (the BKT incident, 2026-10-05): the gates used
 *  to read the STORED record — but the record freezes at the turn's
 *  write-ahead (persistTurn lands only at turn END), so a mid-turn
 *  conclude → pose pair could never see each other: every conclude
 *  succeeded against the stale record and every following pose died on
 *  "a problem is already active" until the model gave up ("the problem
 *  slot is stuck"). The gate seeds ONCE from the record at construction
 *  (one practiceTools per turn — chat-handler builds the agent per
 *  request, so there is no cross-turn leakage), and the executes flip
 *  this closure — the intra-turn truth the record cannot hold yet. */
export interface PracticeGate {
	problemActive: boolean;
	/** The newest problem's call id: its solution check is looked up by it (agent/solution-verify.ts). */
	callId?: string;
	/** The active problem's tagged skill ids (a course session); conclude
	 *  must grade exactly these. Absent/empty = nothing to grade. */
	skills?: string[];
	/** The active problem's newest sketch and its reading state (Android
	 *  plan M2): conclude as solved waits on it. Null/absent = nothing to
	 *  gate. */
	sketch?: SketchGate | null;
	/** The Hint-button hints already recorded on the active problem (core/hints.ts): conclude may not contradict their sizes. */
	hints?: { size: HintSize }[];
	/** True when the learner pressed "I don't know" on the active problem. */
	surrendered?: boolean;
	/** The active problem's parts and the ones marked done (core/problem-parts.ts): a solve waits for all of them. */
	parts?: string[];
	partsDone?: Set<string>;
}

/** Seed the turn's gate from the record (result-aware activeProblemOf —
 *  only a cleanly-posed problem counts). */
export function createPracticeGate(ctx: PracticeToolContext): PracticeGate {
	const record = ctx.chatStore.getChat(ctx.chatId);
	const active = record ? activeProblemOf(record.messages) : null;
	const tagged = (active?.input as { skills?: unknown } | undefined)?.skills;
	// ids, whatever the record kept: a name the pose was normalized from still
	// resolves, so a conclude can never be refused for grading "the wrong" skill
	const list = ctx.courseSkills?.() ?? [];
	const surrendered = Boolean(
		record &&
			active &&
			record.messages.some((m) => {
				if (m.role !== "custom" || m.customType !== "practice-thinking") return false;
				const d = m.details as { problemCallId?: unknown; dontKnow?: unknown } | null | undefined;
				return d?.problemCallId === active.toolCallId && d.dontKnow === true;
			}),
	);
	return {
		problemActive: active !== null,
		callId: active?.toolCallId,
		skills: Array.isArray(tagged) ? [...new Set(tagged.filter((s): s is string => typeof s === "string").map((s) => resolveSkillId(s, list) ?? s))] : [],
		sketch: record ? sketchGateOf(record.messages as unknown as AgentMessage[], active?.toolCallId ?? null) : null,
		hints: record && active ? practiceHintsOf(record.messages, active.toolCallId) : [],
		surrendered,
		parts: problemPartsOf(active?.input).map((p) => p.label),
		partsDone: record && active ? partsDoneOf(record.messages, active.toolCallId) : new Set(),
	};
}

// ─── problem: the pose ───────────────────────────────────────────────────────

/** The native pose: the shared fields plus `parts` (owner, 2026-12-22) and `code` (owner, 2026-12-13), the native dock's code
 *  editor; plugin poses keep the shared fields only (they bring their own editors). */
export const problemInputObject = Type.Object({
	...practiceProblemInputSchema.properties,
	parts: Type.Optional(
		Type.Array(Type.Object({ label: Type.String(), ask: Type.String() }), {
			description:
				"Only when the problem has separate questions that build on one setup: 2 to 4 parts, each with a label (\"a\", \"b\", …) and what it asks. " +
				"The statement then holds only the shared setup, and never lists the parts itself. Omit for a single question.",
		}),
	),
	sliderAnswer: Type.Optional(
		Type.Array(Type.Number(), {
			description:
				"REQUIRED when a vectors3d figure in the statement has a slider: every slider value that would answer the problem, or an empty list if none does. " +
				"The slider's start value must not be one of them.",
		}),
	),
	verify: Type.Optional(
		Type.String({
			description:
				"Whenever the final answer can be computed or tested: a short Python program that checks your model solution before the learner sees the problem. " +
				"Compute the answer another way than the solution does, or put the solution's answer back into the problem's conditions, and print OK as the last line only when it holds; otherwise print what you found. " +
				"The standard library only, no files or network. Omit it for proofs and explanations: a second model solves those.",
		}),
	),
	code: Type.Optional(
		Type.String({
			description:
				"Set when the learner must WRITE CODE to solve the problem: the language, e.g. \"python\". The thinking field becomes a " +
				"code editor (Enter is a newline, Tab indents) and his submissions reach you as fenced blocks in that language. Omit otherwise.",
		}),
	),
});

export type ProblemInput = Static<typeof problemInputObject>;

/** The course-session pose (docs/courses.md §1.4): the same problem plus
 *  the skills it tests — the evidence the course's boxes fold over. */
export const courseProblemInputObject = Type.Object({
	...problemInputObject.properties,
	skills: Type.Array(Type.String(), {
		minItems: 1,
		description:
			"REQUIRED in a course session — the skill id(s) this problem tests, from the session context's skill list. " +
			"Only the skills solving it genuinely requires; the outcome you conclude with moves exactly these skills' review boxes.",
	}),
});

/** A skill reference → its id: an exact id, else a case-insensitive name. */
function resolveSkillId(ref: string, skills: ReadonlyArray<{ id: string; name: string }>): string | null {
	const trimmed = ref.trim();
	if (skills.some((s) => s.id === trimmed)) return trimmed;
	const byName = skills.filter((s) => s.name.toLowerCase() === trimmed.toLowerCase());
	return byName.length === 1 ? byName[0]!.id : null;
}

export function problemTool(
	gate: PracticeGate,
	graphNodes?: PracticeToolContext["graphNodes"],
	courseSkills?: PracticeToolContext["courseSkills"],
	difficulty?: PracticeToolContext["difficulty"],
	chatId?: string,
): AgentTool<typeof problemInputObject> {
	const parameters = courseSkills ? courseProblemInputObject : problemInputObject;
	return {
		name: "problem",
		label: "problem",
		description:
			"Pose one practice problem. Ends the turn — the learner works in the thinking field; their thinking " +
			"traces and answer commits arrive back as labeled messages. The modelSolution rides this call's " +
			"arguments and stays hidden from the learner until you conclude (conclude shows it verbatim — the " +
			"reveal needs no new field). Only one problem may be active — conclude it before posing the next." +
			(difficulty === "short"
				? " This session is SHORT: one procedure and one result, no parts, and no check by substituting the answer back into the equation (a check of one value at most). Such a statement is refused."
				: ""),
		parameters: parameters as typeof problemInputObject,
		executionMode: "sequential",
		prepareArguments: (args: unknown) => {
			const healed = withSkillIds(healEncodedArguments(args, parameters), courseSkills);
			// TARGET NORMALIZATION (owner round 9): names silently become ids —
			// the RECORD carries canonical ids (the mastery trace groups on
			// them); unresolvable strings pass through for execute to reject.
			// UNTAGGED PROBLEMS (owner round 12): an explicit empty list is
			// the model saying "no targets" — healed AWAY, so the record's
			// canonical form is tagged-or-absent, never [].
			if (!graphNodes) {
				const bare = (healed as { target?: unknown }).target;
				return Array.isArray(bare) && bare.length === 0
					? ({ ...(healed as Record<string, unknown>), target: undefined } as never)
					: (healed as never);
			}
			const target = (healed as { target?: unknown }).target;
			if (!Array.isArray(target) || target.length === 0) {
				return { ...(healed as Record<string, unknown>), target: undefined } as never;
			}
			const list = graphNodes();
			const normalized = target.map((t) =>
				typeof t === "string" ? (resolveTargetId(t, list) ?? t) : t,
			);
			if (normalized.every((t, i) => t === target[i])) return healed as never;
			return { ...(healed as Record<string, unknown>), target: normalized } as never;
		},
		execute: async (toolCallId, input, signal) => {
			// The author's program runs first: a wrong solution is refused before the learner sees the problem. Calls are sequential,
			// so nothing can pose in between.
			const checks = solutionVerifier();
			const program = input.verify?.trim();
			let confirmed = false;
			if (checks && program && !gate.problemActive) {
				const problems = await checks.verify(program, signal);
				if (problems && problems.length > 0) return invalidInputResult("problem", problems);
				confirmed = problems !== null;
			}
			const refused = admitPracticeProblem(gate, input, graphNodes, "problem", { courseSkills, difficulty });
			if (refused) return refused;
			gate.callId = toolCallId;
			if (confirmed) return { ...problemResult(), details: { solutionCheck: { by: "python", agrees: true } } as never };
			if (checks && chatId) checks.watch({ chatId, callId: toolCallId, statement: fullStatementOf(input), modelSolution: input.modelSolution });
			return problemResult();
		},
	};
}

/** Normalize skill names to ids at the seam (the target-normalization
 *  idiom): the RECORD carries canonical ids — the box fold groups on
 *  them. Unresolvable entries pass through for execute to reject. */
function withSkillIds(healed: unknown, courseSkills: PracticeToolContext["courseSkills"]): unknown {
	if (!courseSkills) return healed;
	const skills = (healed as { skills?: unknown }).skills;
	if (!Array.isArray(skills)) return healed;
	const list = courseSkills();
	const normalized = [...new Set(skills.map((s) => (typeof s === "string" ? (resolveSkillId(s, list) ?? s) : s)))];
	return { ...(healed as Record<string, unknown>), skills: normalized };
}

/** What an admission needs beyond the gate: the session's skills and difficulty (fork), read per pose. */
export interface PracticeAdmissionContext {
	courseSkills?: PracticeToolContext["courseSkills"];
	difficulty?: PracticeToolContext["difficulty"];
	/** A native `problem` call must tag its skills in a course session. A plugin-posed problem carries whatever its own
	 *  schema defines: skills are validated when present and not demanded when absent. */
	requireSkills?: boolean;
}

/**
 * One synchronous admission for native AND plugin poses; no await can split the gate. Every posed problem passes the
 * same checks: the gate, the session's skill tags and difficulty cap (fork), the target ids, and the figures.
 */
export function admitPracticeProblem(
	gate: PracticeGate,
	input: { target?: string[]; skills?: unknown; statement?: unknown; parts?: unknown; sliderAnswer?: unknown },
	graphNodes?: PracticeToolContext["graphNodes"],
	toolName = "problem",
	admission: PracticeAdmissionContext = {},
) {
	const { courseSkills, difficulty, requireSkills = true } = admission;
	if (gate.problemActive) return invalidInputResult(toolName, ["a problem is already active — call conclude on it before posing the next one"]);
	// SKILL VALIDATION (course sessions): every tag must be one of the session's skills — the boxes fold over exactly these.
	if (courseSkills) {
		const tags = input.skills;
		const list = courseSkills();
		if (tags !== undefined || requireSkills) {
			const unknown = Array.isArray(tags) ? tags.filter((t) => typeof t !== "string" || resolveSkillId(t, list) === null) : [];
			if (!Array.isArray(tags) || tags.length === 0) {
				return invalidInputResult(toolName, ["skills is required in a course session — tag the skill id(s) this problem tests"]);
			}
			if (unknown.length > 0) {
				return invalidInputResult(toolName, [
					`skills ${JSON.stringify(unknown)} are not this session's skills — use ids from the session context's skill list: ${list.map((s) => s.id).join(", ")}`,
				]);
			}
			// DIFFICULTY (fork addition, 2026-11-07): the level caps how many skills one problem tests.
			if (difficulty && tags.length > maxSkillsFor(difficulty)) {
				return invalidInputResult(toolName, [
					`this session's difficulty is ${difficultyInfo(difficulty).label}: tag at most ${maxSkillsFor(difficulty)} skill(s) per problem (you tagged ${tags.length}) — pose a smaller problem that tests fewer skills, or tag only the skills it genuinely requires`,
				]);
			}
		}
	}
	// SHORT (owner, 2026-12-03): the countable parts of the Short yardstick are refused at the pose, not only asked for.
	if (difficulty === "short" && typeof input.statement === "string") {
		const short = shortStatementProblems(fullStatementOf(input));
		if (short.length > 0) return invalidInputResult(toolName, short);
	}
	// PARTS (owner, 2026-12-22): one kind of parts, the `parts` field. A plugin problem has none and keeps its own wording.
	if (toolName === "problem") {
		const parts = partProblems(input);
		if (parts.length > 0) return invalidInputResult(toolName, parts);
	}
	// TARGET VALIDATION (owner round 9, round 12): against the WHOLE graph, and ONLY when targets are present — absent
	// means an untagged problem (topic sessions), which poses freely. A one-line rejection: the proposition list already
	// sits in the agent's context (the [id] marker); the message teaches the exit: omitting always works.
	if (graphNodes && input.target?.length) {
		const list = graphNodes();
		const unknown = input.target.filter((target) => resolveTargetId(target, list) === null);
		if (unknown.length) return invalidInputResult(toolName, [`target ${JSON.stringify(unknown)} is not a known proposition — targets must be proposition ids from the session context; if the material is not in the map, omit target entirely`]);
	}
	// FIGURES (owner, 2026-10-26): every ```plot / ```blocks in the statement or solution parses before the learner sees it —
	// each field on its own (they render as separate cards).
	const figures = figureInputProblems(input, { perField: true });
	if (figures.length > 0) return invalidInputResult(toolName, figures);
	// a slider is shown only once the problem is over, but its start value stands in the figure from the beginning
	// (a plugin's pose has no field to say which values answer it, so it has no slider)
	const sliders = toolName === "problem" ? sliderAnswerProblems(fullStatementOf(input), input.sliderAnswer) : sliderQuestionProblems({ question: input.statement });
	if (sliders.length > 0) return invalidInputResult(toolName, sliders);
	gate.problemActive = true;
	gate.skills = Array.isArray(input.skills) ? input.skills.filter((s): s is string => typeof s === "string") : [];
	gate.sketch = null; // a fresh problem starts with no sketch
	gate.surrendered = false;
	gate.parts = toolName === "problem" ? problemPartsOf(input).map((p) => p.label) : [];
	gate.partsDone = new Set();
	return undefined;
}

// ─── conclude: the end of a problem ──────────────────────────────────────────

/** The tutor no longer grades (owner, 2026-11-09 — agent/practice-grade.ts: a second model grades each
 *  skill and the result carries the grades). A `grades` field sent out of habit is dropped, so the
 *  record never holds a second, lenient set of grades. */
function withoutGrades(healed: unknown): unknown {
	if (!healed || typeof healed !== "object" || !("grades" in healed)) return healed;
	const { grades: _dropped, ...rest } = healed as Record<string, unknown>;
	return rest;
}

export const concludeInputObject = Type.Object({
	outcome: Type.Union(
		[
			Type.Literal("solved"),
			Type.Literal("solvedWithHints"),
			Type.Literal("movedOn"),
			Type.Literal("surrendered"),
			Type.Literal("taught"),
			Type.Literal("dismissed"),
		],
		{
			description:
				"REQUIRED — the outcome: solved, solvedWithHints, movedOn, surrendered, or taught — bare words, no quotes " +
				"(dismissed is synthesized, never yours). taught = you showed the correction and taught the point yourself " +
				"instead of the learner reaching it.",
		},
	),
	verdict: Type.String({
		description: "REQUIRED — the plain-language verdict: what was credited, where it broke. On a wrong answer: localize the break, do NOT give the correction.",
	}),
	rung: Type.Union(
		[Type.Literal("R0"), Type.Literal("R1"), Type.Literal("R2"), Type.Literal("R3"), Type.Literal("R4"), Type.Literal("R5"), Type.Null()],
		{ description: "REQUIRED — the hint-ladder rung the problem needed: R0 through R5, or null = no hint was given (bare, no quotes)." },
	),
	missClass: Type.Union(
		[
			Type.Literal("cue"),
			Type.Literal("discrimination"),
			Type.Literal("execution"),
			Type.Literal("careless"),
			Type.Literal("structural"),
			Type.Null(),
		],
		{ description: "REQUIRED — the miss classification: cue, discrimination, execution, careless, or structural — or null = no miss (bare, no quotes)." },
	),
	retest: Type.Boolean({ description: "REQUIRED — true marks the problem for a fresh-surface retest before the session ends." }),
});

export type ConcludeInput = Static<typeof concludeInputObject>;

export function concludeTool(gate: PracticeGate): AgentTool<typeof concludeInputObject> {
	return {
		name: "conclude",
		label: "conclude",
		description:
			"Conclude the active problem: records the outcome + verdict, reveals the committed solution, and frees " +
			"the learner's composer. After the result, say your closing words about the learner's work if useful, then " +
			"END YOUR TURN — no further tool calls. The next problem is NEVER posed here: it waits for the learner's " +
			"explicit go-ahead (a *Next problem* message, or their own words asking for the next one). Between problems, " +
			"answer their questions about the concluded one. Nothing may conclude unless a problem is active.",
		parameters: concludeInputObject,
		prepareArguments: (args: unknown) => withoutGrades(healEncodedArguments(args, concludeInputObject)) as never,
		executionMode: "sequential",
		execute: async (_toolCallId, input) => {
			if (!gate.problemActive) {
				return invalidInputResult("conclude", ["no active problem to conclude — pose one first"]);
			}
			// THE SKETCH GATE (Android plan M2): a solved outcome waits on the
			// newest sketch being read, free of doubts, and undisputed. A refusal
			// is an error result — never mastery evidence.
			const waiting = sketchConcludeProblems(gate.sketch ?? null, input.outcome);
			if (waiting.length > 0) return invalidInputResult("conclude", waiting);
			// THE PARTS (owner, 2026-12-22, F8): a problem is solved when every part is; the other outcomes may end it early.
			const open = (gate.parts ?? []).filter((label) => !gate.partsDone?.has(label));
			if (open.length > 0 && (input.outcome === "solved" || input.outcome === "solvedWithHints")) {
				return invalidInputResult("conclude", [`part ${open.join(" and part ")} is not done yet. Let the learner finish it, or mark it done with mark_work if their work already answers it`]);
			}
			// THE HINT RULE (owner, 2026-11-17): a nudge or carry from the Hint button makes a solve a hinted solve; slips alone do not.
			const hintProblems = [
				...hintOutcomeProblems(input.outcome, input.rung, gate.hints ?? []),
				...givenConcludeProblems({ outcome: input.outcome, missClass: input.missClass ?? null, retest: input.retest }, { revealed: (gate.hints ?? []).some((h) => h.size === "reveal"), surrendered: gate.surrendered === true }),
			];
			if (hintProblems.length > 0) return invalidInputResult("conclude", hintProblems);
			gate.problemActive = false;
			gate.surrendered = false;
			return concludeResult();
		},
	};
}

/** The practice toolset (the practice agent's whole registry). */
export function practiceTools(ctx: PracticeToolContext, gate: PracticeGate = createPracticeGate(ctx)): Record<string, AgentTool<any>> {
	// ONE gate per turn, shared by native/plugin poses and conclude.
	// THE RARELY-NEEDED SET (owner round 10): read/ls/find/grep over the
	// learner's files (always — the same read-only set the teacher and
	// prober carry), show_image when the snapshot port is present, the
	// research + pdf jobs (available without search keys; demo/visual stay
	// teach-only), and the prober's map readers when the settings gate opened. None are
	// toggle-filtered: problem/conclude are the session; these are
	// exceptions the doctrine says to reach for rarely.
	const jobs = ctx.jobs ? jobTools(ctx.jobs) : null;
	// healToolRecord (owner, 2026-10-09 — the whitehead generalization):
	// the standard argument heal over the WHOLE registry. problem/conclude
	// keep their own (target-normalizing) prepareArguments as the composed
	// inner pass; the double heal is idempotent by construction.
	return healToolRecord({
		problem: problemTool(gate, ctx.graphNodes, ctx.courseSkills, ctx.difficulty, ctx.chatId),
		conclude: concludeTool(gate),
		// The tutor's transcription of the learner's handwriting (Android
		// plan M2) — sketches are named from the record, fresh per call; a
		// read flips the conclude gate mid-turn.
		read_sketch: readSketchTool({
			known: () => sketchIdsOf((ctx.chatStore.getChat(ctx.chatId)?.messages ?? []) as unknown as AgentMessage[]),
			onRead: (sketchId, uncertain) => noteSketchRead(gate.sketch ?? null, sketchId, uncertain),
		}),
		// the marks beside the learner's lines (2026-12-22): a page of ink is read before it is marked
		mark_work: markWorkTool({
			lineCount: () => typedLineCount((ctx.chatStore.getChat(ctx.chatId)?.messages ?? []) as unknown as AgentMessage[]),
			unreadSketch: () => (gate.sketch && !gate.sketch.read ? gate.sketch.id : null),
			parts: () => gate.parts ?? [],
			onPartDone: (label) => {
				(gate.partsDone ??= new Set()).add(label);
				return (gate.parts ?? []).filter((p) => !gate.partsDone!.has(p));
			},
		}),
		figure_guide: figureGuideTool,
		circuit_solve: circuitSolveTool,
		read: readTool,
		ls: lsTool,
		find: findTool,
		grep: grepTool,
		...(jobs?.research ? { research: jobs.research } : {}),
		...(jobs ? { pdf: jobs.pdf! } : {}),
		...(ctx.graph ? proberGraphTools(ctx.graph) : {}),
		...(ctx.chatStore?.saveImageSnapshot
			? { show_image: createShowImageTool({ chatId: ctx.chatId, chatStore: { saveImageSnapshot: ctx.chatStore.saveImageSnapshot.bind(ctx.chatStore) }, canAnnotate: false }) }
			: {}),
	});
}
