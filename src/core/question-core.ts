/**
 * question-core — the question contract + pure grading logic. No framework
 * imports, no UI: everything here is deterministic and unit-testable.
 *
 * The TypeBox schemas below are the tool INPUT contracts (agent/tools
 * declares the tools against them); the browser validates, shuffles, and
 * grades with these functions, then sends the verdict back as the tool
 * output via addToolOutput:
 *   1. The teacher model calls the `quiz` tool (question + options +
 *      correctAnswer + explanation). No server execute → the call lands in
 *      the UI as a typed tool part in `input-available` state.
 *   2. The learner answers in the card; the client grades with this module.
 *   3. addToolOutput sends the verdict (selection + correctness + note —
 *      never the explanation, the model authored that) back to the model.
 *
 * Because the pending question IS a persisted message part, a session can be
 * exited and resumed mid-question for free.
 */

import { Type, type Static } from "typebox";
import { FRESH_CASE } from "./answer-rules.ts";
import { stripModelValueDebris } from "./value-debris.ts";
import type { SketchRef } from "./contracts/sketch.ts";
import { expandCitationsForModel } from "./citations.ts";
import type { PluginSubmissionImages } from "./plugin-submissions.ts";

// ─── shared types ───────────────────────────────────────────────────────────

export interface QuizOption {
	label: string;
	value: string;
	description?: string;
}

// ─── tool input schemas (the question contract) ─────────────────────────────
// Parameter names mirror the prompt docs exactly — keep them in sync.

/** One quiz answer option. Owner ruling (2026-09-26): NO `description`
 *  field — the model reliably used it to leak correctness ("that's not the
 *  gradient", "close but…"), making quizzes answerable by elimination.
 *  Neutral elaboration belongs in the question text or the post-answer
 *  explanation; the option is a bare claim. */
const quizOptionProps = {
	label: Type.String({ description: "Display label for the answer option — a bare claim, no reasoning" }),
	value: Type.Optional(
		Type.String({
			description: "Optional machine-readable value returned for the option. Defaults to the label.",
		}),
	),
};

/** One ask answer option — keeps `description`: ask is ungraded preference
 *  collection, there is no correctness to leak. */
const askOptionProps = {
	...quizOptionProps,
	description: Type.Optional(
		Type.String({ description: "Optional extra detail shown below the option" }),
	),
};

/** GLM wobble guard (owner-approved, 2026-09-26): models sometimes emit
 *  `options` as a JSON-ENCODED STRING instead of an array. Parse it before
 *  use. Shared by the tools' prepareArguments (server, pre-validation) and
 *  normalizeOptions (client — the persisted call keeps the raw string, so
 *  the dock must coerce again). Returns the input untouched when it isn't
 *  a parseable array — validation then reports honestly. */
export function parseOptionsIfString<T>(options: string | T[] | undefined): unknown {
	if (typeof options !== "string") return options;
	try {
		const parsed: unknown = JSON.parse(options);
		if (Array.isArray(parsed)) return parsed;
	} catch {
		/* not JSON — fall through untouched */
	}
	return options;
}

// ─── cross-field authoring validation (tool-schema refinements) ──────────
// Enforced at the tool-call boundary (see the superRefines below): an invalid
// question NEVER reaches the learner — the SDK returns the validation error
// to the teacher as a tool result and the teacher retries. The rules mirror
// the grading path exactly (normalizeOptions / coerceCorrectAnswer /
// resolveCorrect), so schema-valid ⇔ gradeable.

/** Option sanity shared by quiz + ask: labels non-empty, resolved values
 *  (trimmed `value`, falling back to the trimmed label — exactly how
 *  normalizeOptions keys them) distinct. Returns the problems plus the
 *  resolved keys for the correctAnswer check. */
function optionProblems(
	options: Array<{ label: string; value?: string }>,
): { problems: string[]; keys: string[] } {
	const problems: string[] = [];
	const keys: string[] = [];
	options.forEach((option, i) => {
		const label = option.label.trim();
		if (label.length === 0) {
			problems.push(`options[${i}].label is empty — every option needs a label.`);
			return;
		}
		const key = option.value?.trim() || label;
		if (keys.includes(key)) {
			problems.push(`Two options resolve to the same value "${key}" — options must be distinct.`);
		}
		keys.push(key);
	});
	return { problems, keys };
}

/** ask options: the shared sanity, nothing more (ask is not graded). */
export function askOptionProblems(options: Array<{ label: string; value?: string }>): string[] {
	return optionProblems(options).problems;
}

/** The full quiz authoring contract: option sanity + correctAnswer must be
 *  gradeable. Empty result = a quiz the dock can arm and grade faithfully. */
export function quizInputProblems(input: {
	options: Array<{ label: string; value?: string }>;
	correctAnswer: string | string[];
	multiSelect?: boolean;
}): string[] {
	const { problems, keys } = optionProblems(input.options);

	// Preserve exact option keys before trying copy-syntax cleanup — the
	// same option-aware coercion runs at the display and grading seams.
	const entries = coerceCorrectAnswer(input.correctAnswer, keys);
	const unique = [...new Set(entries)];
	if (unique.length === 0 || unique.some((v) => v.length === 0)) {
		problems.push("correctAnswer is required — provide the value (or label) of the correct option(s).");
		return problems;
	}
	for (const v of unique) {
		if (!keys.includes(v)) {
			problems.push(
				`correctAnswer "${v}" does not match any option value. Valid values: ${keys.map((k) => `"${k}"`).join(", ")}. ` +
					"Copy the exact value (or label) of the intended option — never a paraphrase or slug.",
			);
		}
	}
	if (unique.length > 1 && input.multiSelect !== true) {
		problems.push(
				`correctAnswer lists ${unique.length} values but multiSelect is not true — a single-select question with several ` +
					"correct answers can never be answered correctly. Set multiSelect: true, or make exactly one option correct.",
		);
	}
	return problems;
}

// The SHARED quiz authoring fields — everything except `nodeId`. The probe
// and teach agents use DIFFERENT tools under the same name (docs/probe-teach-
// split.md §1): the prober's quiz has NO nodeId field at all (there is no
// map to position on), the teacher's adds it (the position signal — the
// per-session tree validation runs in the tool's execute, tools.ts).
// Grading rules are identical, single-sourced here. The cross-field
// authoring contract (quizInputProblems, above) is enforced at the
// tool-call boundary in execute — TypeBox carries the structure to the
// model, the problems function carries the refinements.
//
// Argument-order ruling (owner, 2026-09-25; tightened 2026-10-25): the
// explanation is REASONING, and reasoning happens BEFORE the answer is
// chosen — models emit tool args in schema order. 2026-10-25 moved it
// before the OPTIONS too: with options written first, the model twice
// worked out an answer in the explanation, found it missing from the
// options it had already written, and committed a wrong key anyway (the
// ITGK lesson). Solved first, the options are built around the answer.
// (All consumers read by key; the order is authoring guidance, nothing else.)
export const quizInputBase = Type.Object({
	question: Type.String({
		description:
			"The single quiz question to ask. " +
			"Write the INSTANCE he works on (the matrix, function, numbers) in full HERE or in `details`, never only in `lead`: the sketch view shows only this question and `details`.",
	}),
	explanation: Type.String({
		description:
			"REQUIRED. The worked solution, written FIRST — before any option exists: reason the question all the way " +
			"to its answer. The options are then built around the answer this reaches: the correct option states exactly " +
			"that answer (if none would, the options are wrong — fix them, never the reasoning). Revealed AFTER the " +
			"learner answers, whether they got it right or wrong.",
	}),
	verify: Type.Optional(
		Type.String({
			description:
				"Optional, never shown: a short Python program that COMPUTES the answer and prints exactly the correct option's label " +
				"(multi-select: each correct label on its own line). It is run before the question is posed, and the call is returned " +
				"to you when it prints anything else. Use it whenever the answer is computable but is not simply the printed output " +
				"of the question's own code block (that block is run automatically) — a blank to fill, a value after a loop, a raised error, a numeric result.",
		}),
	),
	figureCheck: Type.Optional(
		Type.Object(
			{
				figure: Type.String({ description: "The id of a ```blocks, ```plot or ```circuit figure in this question (its fence: ```blocks id=loop1)." }),
				quantity: Type.String({
					description:
						"What the key is, read off that figure: steady(y), overshoot(y) (in %), peak(y), peaktime(y), settling(y) (2 % band), " +
						"rise(y) (10–90 %), tau(y) (63 %), or y(t=2). y is a diagram signal, or a plot curve's name (loop1.y for a response). " +
						"For a circuit: V(b), V(a,b), I(R1), P(R1), R(a,b), V(c, t=1m), tau(V(c)), … (SI units: V, A, W, Ω, s).",
				}),
				input: Type.Optional(Type.String({ description: 'Diagrams only: the excitation, e.g. "step r" or "step(2) d". Default: a unit step on the first input.' })),
			},
			{
				description:
					"Optional, never shown: when the correct option is a number read off a figure, name the figure and the quantity. " +
					"The app computes it before the question is posed and returns the call to you when the correct option's number disagrees.",
			},
		),
	),
	options: Type.Array(Type.Object(quizOptionProps), {
		minItems: 2,
		description:
			"REQUIRED. The answer options (2 or more) as a JSON ARRAY of option objects — never a " +
			"JSON-encoded string. Options only — there is no free-text mode. " +
			"Give each option a stable `value`; you reference the correct one by that value in correctAnswer. " +
			"Never add your own 'I don't know' option — that choice is added for you.",
	}),
	multiSelect: Type.Optional(
		Type.Boolean({
			description: "Set to true when more than one option is correct and the learner must select all of them.",
		}),
	),
	correctAnswer: Type.Union([Type.String(), Type.Array(Type.String())], {
		description:
			"REQUIRED. The correct answer as the option value(s) — the `value` field of the option you intend. " +
			'Single-select: a single string (e.g. "mercury"). Multi-select: an array of strings (e.g. ["belize", "niue"]); ' +
			"the learner is only correct if their selection matches this set exactly. " +
			"Always pass the value, not a position number — this is self-checking and prevents miscounting. " +
			"A value that matches no option fails validation and the call is returned to you to fix.",
	}),
	details: Type.Optional(
		Type.String({ description: "Optional extra context or instructions shown under the question." }),
	),
});

// The TEACH-side quiz object: the shared base + the plan-position field
// + the ROLE field (owner design 2026-10-03, "two questions per teaching
// unit"): `type` declares the question's role in the cycle. The ROLE
// DOCTRINE lives in the system prompt (owner: tool descriptions stay
// purely MECHANICAL — no instructions on what the questions should be);
// the enum's one-liners below say only WHEN each kind fires.
// nodeId means "this question is ABOUT this node" — a position signal,
// never a completion signal (docs/archive/probe-teach-split.md §3). BOTH teaching
// types carry it. The cross-field authoring contract (the Gate-3
// hardening: a quiz whose correctAnswer can't be graded NEVER reaches the
// learner — schema-valid ⇔ gradeable, the rules exactly what the grading
// path accepts) runs at the CALL BOUNDARY in the tool's execute:
// quizInputProblems here, the per-session plan-nodeId validation in
// tools.ts (it reads the live chat record, which this core never touches).
/** "final" and "recall" (owner, 2026-11-13) are the explain tool's alone: a course lesson's unaided final problem
 *  (core/final-problem.ts) and its recall opener on an earlier skill. */
export const QUIZ_QUESTION_TYPES = ["predict", "check", "final", "recall"] as const;
export type QuizQuestionType = (typeof QUIZ_QUESTION_TYPES)[number];

/** Normalize a persisted quiz `type` (display seam): old records carry
 *  none, and unhealable wobble degrades to undefined — callers render
 *  "Quiz" and the check-style card. The debris strip (whitehead,
 *  2026-10-09) heals the recorded `"\"predict\""` wobble — a raw
 *  persisted record displays its intended role. */
export function normalizeQuizType(raw: unknown): QuizQuestionType | undefined {
	if (typeof raw !== "string") return undefined;
	const v = stripModelValueDebris(raw);
	return v === "predict" ? "predict" : v === "check" ? "check" : v === "final" ? "final" : v === "recall" ? "recall" : undefined;
}

/** The reveal law as a pure predicate (owner 2026-10-03; explain joined
 *  2026-10-09): a teach-phase CHECK collapses behind the "Check your
 *  understanding" reveal — a prediction NEVER does (it precedes the
 *  teaching and gates it; collapsing it would invert the cycle), and
 *  neither do probe/plan questions or ask. Both teach quizzing tools
 *  (quiz and explain) obey the same law. chat.tsx calls this for its
 *  pending question; the reading-thinking field mounts on the same
 *  truth. Records that predate the `type` field carry none — they render
 *  as checks, the standing default. */
export function questionNeedsReveal(tool: string, rawInput: unknown, phase: string): boolean {
	if ((tool !== "quiz" && tool !== "explain") || phase !== "teach") return false;
	const type = normalizeQuizType((rawInput as { type?: unknown } | null)?.type);
	// a final problem and a recall opener arrive open like a prediction: they follow no teaching to collapse behind
	return type !== "predict" && type !== "final" && type !== "recall";
}

/** The teaching-cycle role field, shared VERBATIM by both teach quizzing
 *  tools (owner, 2026-10-09: explain gains the cycle's types — a
 *  free-recall check collapses behind the reveal exactly like a quiz
 *  check; a prediction never does). Bare words, never quoted (the
 *  quote-copy wobble — see the whitehead pins, tests/tool-heal.test.ts). */
const predictCheckType = Type.Union([Type.Literal("predict"), Type.Literal("check")], {
	description:
		"REQUIRED — the question's role in the teaching cycle, as a bare word (no quotes): predict = posed BEFORE " +
		"you teach the step (arrives open, never collapsed); check = posed AFTER the step's teaching is complete " +
		"(arrives collapsed behind the Check your understanding reveal)."
});


/** The explain tool's `type`: the teaching-cycle roles plus "final", a course lesson's unaided final problem. */
const explainType = Type.Union([Type.Literal("predict"), Type.Literal("check"), Type.Literal("final"), Type.Literal("recall")], {
	description:
		"REQUIRED — the question's role, as a bare word (no quotes): predict = posed BEFORE you teach the step; check = posed AFTER " +
		"the step's teaching is complete; final = the ONE unaided problem that ends a course lesson (a fresh case taking the whole " +
		"skill, no hint anywhere in `lead`; a separate grader rates it when you call finish_lesson); recall = a course lesson's OPENER: a short question on a skill he learned earlier (set `skill` to its id), posed before the new material, no hint; the grader rates it when the lesson finishes.",
});

/** The text the learner reads before a teach question (owner, 2026-10-27).
 *  The tutor drafted its reply in thinking and fired the next question with no
 *  visible text, so the reply now rides INSIDE the call: it cannot call without
 *  writing it. Teach tools only (probe/recall share the bases, not this). */
/** Returned to the model when a teach question arrives with no `question` field (agent/tools.ts). */
export const MISSING_QUESTION_MESSAGE =
	"The call has no `question`. `question` is a required field of its own: send the question itself there. " +
	"`lead` is only the text the learner reads before the question, so the question does not belong at the end of `lead` instead. " +
	"Write `lead` as ordinary text with real line breaks: never the two characters backslash-n, and LaTeX with single backslashes (\\frac, not a doubled backslash). " +
	"Send the call again straight away and do not mention the error to the learner.";

/** How the tutor graded the learner's last answer (owner, 2026-11-14): the verdict gate (core/verdict-gate.ts) reads it. */
const previousField = Type.Optional(
	Type.Union([Type.Literal("right"), Type.Literal("partly"), Type.Literal("wrong"), Type.Literal("skipped")], {
		description:
			"REQUIRED whenever the learner has answered a question since your last one (omit only on the first question): how his last answer " +
			"graded, as a bare word: right, partly or wrong (a \"don't know\" is wrong). When it is partly or wrong, this question must stay " +
			"on the same nodeId and be type check, and `lead` repairs the step first. `skipped` is only for a text answer that is not an attempt at the question (his sketch did not come through and he says so): it grades nothing, and the next question is the SAME question again (same nodeId and type).",
	}),
);

const leadField = Type.String({
	minLength: 1,
	description:
		"The text he reads before the question: respond to his last answer (what it shows; if it was wrong, diagnose " +
		"and repair it, and this question then asks that same step again on " + FRESH_CASE + "; if it was right, teach the next step). Markdown. The question itself goes in `question`, with the instance he works on " +
		"(the matrix, function, numbers) written out in full there: the lead may teach with a DIFFERENT example, but never states " +
		"the question's own instance and never carries out its steps. A one-line filler is " +
		"not a lead. `lead` is never the question: `question` is a REQUIRED field of its own, so never end `lead` with " +
		"the question and leave `question` out.",
});

/** The TEACH-side quiz object. The required pair leads the property
 *  order (owner, 2026-10-09): glm-5.3 dropped `type`/`nodeId` on long
 *  calls BECAUSE they trailed every content field — fields generated
 *  first get dropped least. The order is also the authoring order:
 *  commit to the node and the question's role, then write the question. */
export const quizInputObject = Type.Object({
	type: predictCheckType,
	nodeId: Type.String({
		description:
			"REQUIRED plan-tree node id this question is about — must EXACTLY match one of this session's " +
			"plan_init node slugs (validated at call time; a mismatched id is rejected back to you). " +
			"The lesson's position on the map derives from these tags (the node the latest tagged question is about is " +
			"where the map stands; earlier ones count as visited). A node takes as many questions as it deserves: stay on " +
			"one node for as many turns as the understanding needs — one reasoning step at a time, never rush forward. " +
			"For off-map checks use ask_user_question.",
	}),
	lead: leadField,
	previous: previousField,
	...quizInputBase.properties,
});

/** The PROBE-side quiz declaration: the shared authoring contract, no
 *  nodeId and no `type` field at all — the session's map doesn't exist
 *  yet, and probing has exactly ONE question role (owner 2026-10-03: the
 *  prober keeps its own tool; the teaching cycle's types stay with the
 *  teacher, so nothing invites misuse). Structurally identical to
 *  quizInputBase (the old superRefine never reached the wire — it ran at
 *  the call boundary, where quizInputProblems runs now). */
export const probeQuizInputSchema = quizInputBase;

/** The DISPLAY parse for persisted quiz calls (tool-parts.ts): the base
 *  + `type` as an OPTIONAL plain string (old records carry none, and
 *  Value.Clean keeps a key only when the schema knows it — the dock would
 *  otherwise lose the role it renders and gates by). Normalization is
 *  normalizeQuizType at the read seam; nodeId stays stripped (unknown
 *  key). The PROBE quiz parses against the bare base — probe calls carry
 *  no type. */
export const quizDisplayInputSchema = Type.Object({
	...quizInputBase.properties,
	type: Type.Optional(Type.String()),
	// OPTIONAL: old records carry none (Value.Clean would strip it otherwise)
	lead: Type.Optional(Type.String()),
});

// ─── the explain tool (free-recall quizzing, owner 2026-09-27) ─────────────
//
// Quiz mechanics WITHOUT options: the learner answers in his own words.
// The SYCOPHANCY MITIGATION is structural — the model commits to the full
// correct answer BEFORE posing (the commitment rides the persisted call
// args, is revealed to the learner on submit, and is restated in the answer
// result the model grades against; the client never grades free text).
// ONE committed answer, reasoning included (owner ruling 2026-09-27: the
// separate explanation field was quiz remnant — collapsed away).
// Mechanics doctrine lives in the TOOL DESCRIPTIONS (pi-native ruling),
// not in the system prompt.

export const explainInputBase = Type.Object({
	question: Type.String({
		description:
			"The single question to ask. " +
			"Write the INSTANCE he works on (the matrix, function, numbers) in full HERE or in `details`, never only in `lead`: the sketch view shows only this question and `details`.",
	}),
	correctAnswer: Type.String({
		description:
			"REQUIRED. The full correct answer in your own words, reasoning included — COMMITTED before the learner " +
			"ever sees the question. The commitment is immutable: when his answer returns, grade it strictly against this " +
			"text — never revise the commitment after seeing his words, and never mark a wrong answer right to be kind. " +
			"It is shown to him on submit; your next reply grades the nuance of what he wrote.",
	}),
	details: Type.Optional(
		Type.String({ description: "Optional extra context or instructions shown under the question." }),
	),
	code: Type.Optional(
		Type.String({
			description:
				"Set when the learner must WRITE CODE as the answer: the language, e.g. \"python\". The answer field becomes a code editor " +
				"(Enter is a newline, Tab indents) and his answer reaches you as a fenced block in that language. Omit for prose answers.",
		}),
	),
});

/** The TEACH-side explain object: base + the plan-position field (same
 *  semantics as the quiz's nodeId — the seam recognizes BOTH tools). */
/** The TEACH-side explain object: base + the teaching-cycle role field
 *  and the plan-position field (same semantics as the quiz's — the seam
 *  recognizes BOTH tools). The required pair leads the property order,
 *  exactly as the teach quiz's (owner, 2026-10-09). */
export const explainInputObject = Type.Object({
	type: explainType,
	nodeId: Type.String({
		description:
			"REQUIRED plan-tree node id this question is about — must EXACTLY match one of this session's " +
			"plan_init node slugs (validated at call time; a mismatched id is rejected back to you). " +
			"The lesson's position on the map derives from these tags (the node the latest tagged question is about is " +
			"where the map stands; earlier ones count as visited). A node takes as many questions as it deserves: stay on " +
			"one node for as many turns as the understanding needs — one reasoning step at a time, never rush forward. " +
			"For off-map checks use ask_user_question.",
	}),
	lead: leadField,
	previous: previousField,
	...explainInputBase.properties,
	// optional and LAST: the required fields lead the property order (the authoring order, owner 2026-10-09)
	skill: Type.Optional(
		Type.String({
			description: "Only with type recall: the id of the earlier skill the opener tests (one of the learned prerequisites the session context lists). Omit otherwise.",
		}),
	),
});

/** The DISPLAY parse for persisted explain calls (tool-parts.ts): the
 *  base + `type` as an OPTIONAL plain string — exactly the quiz display
 *  pattern. Old records carry none; questionNeedsReveal treats them as
 *  checks (the standing default). nodeId stays stripped (unknown key).
 *  The PROBE recall parses against the bare base. */
export const explainDisplayInputSchema = Type.Object({
	...explainInputBase.properties,
	type: Type.Optional(Type.String()),
	lead: Type.Optional(Type.String()),
});

/** The explain authoring contract: the commitment must exist. Empty
 *  result = an explain the dock can arm and the model can grade against. */
export function explainInputProblems(input: { correctAnswer: string }): string[] {
	if (input.correctAnswer.trim().length === 0) {
		return ["correctAnswer is required — commit to the full correct answer BEFORE posing the question."];
	}
	return [];
}

/** The tool names that carry the quizzing mechanic — the teach seam
 *  (phases), the plan-position fold, and the pending gate all recognize
 *  whichever is armed. */
export const QUIZ_TOOL_NAMES = ["quiz", "explain"] as const;

/** The TEACHER's quiz declaration (base + the position field). */
export const quizInputSchema = quizInputObject;

export const askInputSchema = Type.Object({
	// No `mode` param — the pi original has none: the mode is inferred from
	// whether options are present (the dock does exactly this). One less
	// knob for the model to misuse.
	question: Type.String({
		description: "The single question to ask the learner.",
	}),
	details: Type.Optional(
		Type.String({ description: "Optional extra context or instructions shown under the question." }),
	),
	options: Type.Optional(
		Type.Array(Type.Object(askOptionProps), {
			minItems: 2,
			description:
				"Optional multiple-choice options. Omit for free-form text input. " +
				"The learner can always choose 'Other' and type a custom answer when options are provided.",
		}),
	),
	multiSelect: Type.Optional(
		Type.Boolean({ description: "Set to true to allow multiple answers to the same question." }),
	),
});
// Ask's option sanity (labels non-empty, values distinct — ask is not
// graded, but duplicate values break the dock's value keying) runs at the
// call boundary in execute (askOptionProblems, above).

export type QuizToolInput = Static<typeof quizInputObject>;
export type AskToolInput = Static<typeof askInputSchema>;
export type ExplainToolInput = Static<typeof explainInputObject>;
export type ProbeExplainToolInput = Static<typeof explainInputBase>;


/** A real selected answer, in the order the options were displayed. */
export interface OptionAnswer {
	label: string;
	value: string;
	index: number; // 1-based display index
}

export type QuestionKind = "quiz" | "ask" | "explain";
export type SelectMode = "single-select" | "multi-select";
export type QuestionMode = SelectMode | "text";

/** Displayed letter → one-based position in the authored options array. */
export type OptionOrder = Record<string, number>;

/** Full question data — stored in the `lh_question` custom entry. */
export interface QuestionData {
	id: string;
	kind: QuestionKind;
	/** quiz only (teach phase, owner 2026-10-03): the question's role in
	 *  the cycle — predict (before the teaching, never collapsed) or check
	 *  (after it, behind the reveal). Absent on probe quizzes and old
	 *  records — everything check-shaped. */
	questionType?: QuizQuestionType;
	question: string;
	context?: string;
	mode: QuestionMode;
	options: QuizOption[]; // display order (post-shuffle)
	optionOrder?: OptionOrder;
	// quiz only. NEVER send to the client before answering:
	correctIndices?: number[];
	// explain only. NEVER send to the client before answering:
	committedAnswer?: string;
	/** explain/recall only (owner, 2026-12-13): the answer is code in this language — the dock opens a code editor. */
	code?: string;
	// quiz only (the MC "why"). NEVER send to the client before answering:
	explanation?: string;
	createdAt: string;
}

/** The learner's answer — full structured record, stored in `lh_question_answered`.
 *  NO questionId (owner, tool-result diet 2026-10-02): it was the
 *  toolCallId restated — the toolResult message already carries it. */
export interface QuestionAnswerData {
	kind: QuestionKind;
	/** The persisted call's tool NAME (owner, 2026-10-09): probe-phase
	 *  calls are `probe`/`recall`, teach calls `quiz`/`explain` — the
	 *  cards label by it ("Probe"/"Recall"), so the phase boundary is
	 *  visible in the transcript. Absent on pre-rename records: they
	 *  keep the kind-based labels. */
	tool?: string;
	/** quiz only (teach phase): the role snapshot for rendering (a
	 *  prediction tucks its explanation) and later calibration splits.
	 *  Absent on old records and probe answers. */
	questionType?: QuizQuestionType;
	questionText: string;
	options?: { index: number; label: string }[]; // snapshot for rendering
	optionOrder?: OptionOrder; // snapshot; absent on older or unlettered answers
	dontKnow: boolean;
	answers: OptionAnswer[];
	other?: string; // ask: "Other" free text
	text?: string; // ask/explain: text-mode answer
	/** The learner's reasoning on the QUESTION (renamed from `note`, owner
	 *  2026-10-03 — "that's what it is"). */
	thinking?: string;
	/** @deprecated the pre-rename key — never written again; old records
	 *  replay through the same types, so it stays declared. Read via
	 *  `thinking ?? note`. */
	note?: string;
	/** The learner's thinking WHILE READING the teaching prose (owner
	 *  2026-10-03) — a separate channel from `thinking`, captured by the
	 *  reading field and riding the check answer. Absent when empty. */
	readingThinking?: string;
	/** Host-owned explicit image channels; never inferred from text or paths. */
	images?: PluginSubmissionImages;
	confidence?: number; // quiz only: the learner's stated probability (0-100, raw) that his selected answer is correct — never sent on "I don't know" (owner, 2026-10-01)
	correct?: boolean; // quiz only
	correctIndices?: number[]; // quiz only (rendering)
	committed?: string; // explain only (rendering): the model's committed answer
	explanation?: string; // quiz only (rendering)
	dismissed?: boolean;
	/** A STEER (owner, 2026-11-18): the learner set the question aside and wrote to the tutor instead. It is a dismissal (so every reader that
	 *  skips dismissed answers skips it: no grade, no mastery, no calibration) that carries his words, and it wakes the tutor. */
	steer?: string;
	/** The answer was sent while sketch ink on the page was NOT sent with it (the learner removed the sketch chip): the tutor is told, so
	 *  a "my drawing failed" message is not graded as work (owner, 2026-11-15). */
	sketchUnsent?: boolean;
	/** The learner's handwriting (fork addition, 2026-10-26): the stored
	 *  sketch's ref — the server derives it from the input's payload
	 *  (core/sketch.ts sketchRefOf); the images reach the model through
	 *  toLlmMessages, never through this record. In text mode it is (part
	 *  of) the answer; in select modes it is thinking. */
	sketch?: SketchRef;
	/** The hints the learner took on this question before answering, in order (owner, 2026-11-13 — core/hints.ts). */
	hints?: string[];
	answeredAt: string;
}

/** Client-facing question payload — deliberately omits the answer. */
export interface ClientQuestion {
	id: string;
	kind: QuestionKind;
	question: string;
	context?: string;
	mode: QuestionMode;
	options: QuizOption[];
}

/** What the server passes to the bridge when the learner answers. */
export interface AnswerRequest {
	dontKnow?: boolean;
	values?: string[]; // option values
	other?: string; // ask "Other"
	text?: string; // ask text-mode
	thinking?: string; // the reasoning-on-the-question channel (was `note`)
	readingThinking?: string; // the thinking-while-reading channel (check answers)
	confidence?: number; // quiz only: 0-100 raw probability, always chosen by the learner — the dock has no default (owner, 2026-10-25)
	sketch?: SketchRef; // the handwriting's ref (the payload itself rides the input event)
	hints?: string[]; // the hints taken on this question, in order (core/hints.ts)
	sketchUnsent?: boolean; // sketch ink was left off this answer on purpose of the learner's tap, not sent
}

/** The confidence slider's snap stops (owner, 2026-10-01): raw probability
 *  that the selected answer is correct, uneven on purpose — resolution
 *  concentrates at the top where the calibration signal lives (90 vs 100
 *  separates knows from mastered). 50 is a genuine coin flip. NO resting
 *  default (owner, 2026-10-25): an untouched 50 sank three correct
 *  placement answers below the known line, so the dock starts unset and
 *  a picked quiz answer cannot be sent until a stop is chosen. */
export const CONFIDENCE_STOPS: readonly number[] = [0, 30, 50, 70, 90, 100];

/** The dock's confidence BUTTONS (owner, 2026-10-28: Anki style, pressing one submits the answer). Five of the six stops:
 *  0 is never offered (a picked answer is never believed wrong), and "I don't know" is its own button. `index` points into
 *  CONFIDENCE_STOPS, which is what the dock's state and the colour ramp use. */
export const CONFIDENCE_LEVELS: readonly { label: string; stop: number; index: number }[] = [
	{ label: "Guess", stop: 30, index: 1 },
	{ label: "Unsure", stop: 50, index: 2 },
	{ label: "Likely", stop: 70, index: 3 },
	{ label: "Sure", stop: 90, index: 4 },
	{ label: "Certain", stop: 100, index: 5 },
];

/** How sure an answer was, in the buttons' own word (the slider can record any value). Pure. */
export function confidenceWord(value: number): string {
	return CONFIDENCE_LEVELS.reduce((best, l) => (Math.abs(l.stop - value) < Math.abs(best.stop - value) ? l : best)).label;
}

/** The index of the stop nearest a raw slider value (0–100). */
export function nearestConfidenceStop(value: number): number {
	let best = 0;
	for (let i = 1; i < CONFIDENCE_STOPS.length; i++) {
		if (Math.abs(CONFIDENCE_STOPS[i]! - value) < Math.abs(CONFIDENCE_STOPS[best]! - value)) best = i;
	}
	return best;
}

// ─── dock selection (the client state machine, pure for tests) ─────────────

/** The question dock's selection state (0-based indices in display order). */
export interface DockSelection {
	selected: Set<number>;
	otherSelected: boolean;
	dontKnow: boolean;
}

export const emptyDockSelection = (): DockSelection => ({ selected: new Set(), otherSelected: false, dontKnow: false });

/** In-memory submission snapshot: survives the question form's optimistic
 * unmount, never written to storage. Indices use the call's stable shuffle. */
export interface QuestionFormDraft {
	selection: DockSelection;
	thinking: string;
	other: string;
	text: string;
	confidenceIndex: number | null;
}

export interface QuestionDraft {
	form?: QuestionFormDraft;
	readingThinking?: string;
}

/**
 * Toggling a listed option. Single-select: the option becomes THE answer and
 * displaces "Other". Multi-select: the option toggles alongside its siblings
 * AND "Other" — selections are independent (picking options must never clear
 * a custom answer, and picking the custom row must never clear them).
 */
export function toggleOption(mode: SelectMode, sel: DockSelection, idx: number): DockSelection {
	if (mode === "multi-select") {
		const selected = new Set(sel.selected);
		if (selected.has(idx)) selected.delete(idx);
		else selected.add(idx);
		return { selected, otherSelected: sel.otherSelected, dontKnow: false };
	}
	return { selected: new Set([idx]), otherSelected: false, dontKnow: false };
}

/**
 * Toggling the ask "Other…" row. Single-select: picking it makes it THE
 * answer, displacing the listed options (the typed text always survives).
 * Multi-select: it toggles alongside the listed selections and clears
 * nothing.
 */
export function toggleOther(mode: SelectMode, sel: DockSelection): DockSelection {
	if (mode === "multi-select") return { ...sel, otherSelected: !sel.otherSelected, dontKnow: false };
	return { selected: new Set(), otherSelected: true, dontKnow: false };
}

/** The dock's submit gate. A picked quiz answer also needs its confidence
 *  (owner, 2026-10-25: no default); "I don't know" carries none, and
 *  text mode needs only its text. `needsConfidence` names why a picked
 *  answer still waits. */
export function dockSubmitGate(s: {
	kind: QuestionKind;
	mode: QuestionMode;
	sel: DockSelection;
	other: string;
	text: string;
	confidenceSet: boolean;
	/** A sketch is attached — in text mode it answers on its own. */
	hasSketch?: boolean;
	/** Placement open-ended `recall` also asks for stated confidence (text mode). */
	requireConfidence?: boolean;
}): { canSubmit: boolean; needsConfidence: boolean } {
	if (s.mode === "text") {
		if (s.sel.dontKnow) return { canSubmit: true, needsConfidence: false };
		const hasAnswer = s.text.trim().length > 0 || s.hasSketch === true;
		const needsConfidence = s.requireConfidence === true && hasAnswer && !s.confidenceSet;
		return { canSubmit: hasAnswer && !needsConfidence, needsConfidence };
	}
	if (s.sel.dontKnow) return { canSubmit: true, needsConfidence: false };
	const picked = (s.sel.otherSelected && s.other.trim().length > 0) || s.sel.selected.size > 0;
	const needsConfidence = picked && s.kind === "quiz" && !s.confidenceSet;
	return { canSubmit: picked && !needsConfidence, needsConfidence };
}

// ─── options ────────────────────────────────────────────────────────────────

type RawOptions = string | Array<{ label: string; value?: string; description?: string }> | undefined;

export function normalizeOptions(options: RawOptions): QuizOption[] {
	return normalizeWithPositions(options).map(({ option }) => option);
}

function normalizeWithPositions(options: RawOptions): { option: QuizOption; position: number }[] {
	const seen = new Set<string>();
	// The persisted tool call can carry GLM's string-encoded options —
	// parseOptionsIfString is the same coercion the server's
	// prepareArguments runs pre-validation (see parseOptionsIfString).
	const coerced = parseOptionsIfString(options);
	const list = Array.isArray(coerced)
		? (coerced as Array<{ label: string; value?: string; description?: string }>)
		: [];
	return list
		.map((option, i) => ({
			position: i + 1,
			option: {
				label: option.label.trim(),
				value: option.value?.trim() || option.label.trim(),
				description: option.description?.trim() || undefined,
			},
		}))
		.filter(({ option }) => {
			if (option.label.length === 0) return false;
			if (seen.has(option.value)) throw new Error(`duplicate option value "${option.value}"`);
			seen.add(option.value);
			return true;
		});
}

/** Fisher-Yates over a copy. correctAnswer is keyed by value, so display
 *  order can be shuffled safely before resolving indices. */
// ─── options ────────────────────────────────────────────────────────────────

/** mulberry32 seeded by a string — deterministic shuffle for hydration-safe rendering. */
export function seededRandom(seed: string): () => number {
	let h = 2166136261;
	for (let i = 0; i < seed.length; i++) {
		h ^= seed.charCodeAt(i);
		h = Math.imul(h, 16777619);
	}
	let a = h >>> 0;
	return () => {
		a |= 0;
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/**
 * Fisher–Yates with an injectable RNG. Pass `seededRandom(toolCallId)` in
 * rendered components: Math.random() shuffles differently on server vs client
 * and breaks hydration (React #418). A per-toolCallId seed keeps the order
 * stable across reloads while still varying it per question.
 */
export function shuffleOptions(options: QuizOption[], rand: () => number = Math.random): QuizOption[] {
	const out = [...options];
	for (let i = out.length - 1; i > 0; i--) {
		const j = Math.floor(rand() * (i + 1));
		const a = out[i]!;
		const b = out[j]!;
		out[i] = b;
		out[j] = a;
	}
	return out;
}

const OPTION_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** Shared by the pending dock and the open side-chat snapshot. Only
 *  quizzes shuffle; keep the shuffle seed and grading keys unchanged. */
export function questionDisplayOptions(raw: RawOptions, kind: QuestionKind, multi: boolean, toolCallId: string): {
	options: QuizOption[]; optionOrder?: OptionOrder;
} {
	const authored = normalizeWithPositions(raw);
	const options = authored.map(({ option }) => option);
	const displayed = kind === "quiz" ? shuffleOptions(options, seededRandom(toolCallId)) : options;
	if (kind === "explain" || multi || displayed.length === 0 || displayed.length > OPTION_LETTERS.length) return { options: displayed };
	const positions = new Map(authored.map(({ option, position }) => [option, position]));
	const optionOrder = Object.fromEntries(displayed.map((option, i) => [OPTION_LETTERS[i]!, positions.get(option)!]));
	return { options: displayed, optionOrder };
}

export function optionLetterAt(displayIndex: number): string | undefined {
	return OPTION_LETTERS[displayIndex - 1];
}

/** Resolve a letter from a mapping. Compact results only use the saved map. */
export function displayedOptionLetter(order: OptionOrder | undefined, displayIndex: number): string | undefined {
	const letter = optionLetterAt(displayIndex);
	return letter && order && Object.hasOwn(order, letter) ? letter : undefined;
}

// ─── quiz grading ───────────────────────────────────────────────────────────

/** Preserve an exact option key before trying copy-syntax cleanup: a
 *  label's final period, quotes, or backticks can be CONTENT (calculus
 *  incident, 2026-10-12), not model debris. The actual option values are
 *  required so no caller can strip a valid answer before membership.
 *  Non-matches keep the existing whitehead heal (`[":parmenides"]`) and
 *  JSON-stringified multi-select coercion. Shared by boundary, display,
 *  and grading; canonical option keys are never rewritten. */
export function coerceCorrectAnswer(
	correctAnswer: string | string[],
	optionValues: readonly string[],
): string[] {
	const clean = (value: string): string => {
		const trimmed = value.trim();
		return optionValues.includes(trimmed) ? trimmed : stripModelValueDebris(value);
	};
	if (Array.isArray(correctAnswer)) return correctAnswer.map(clean);
	const trimmed = correctAnswer.trim();
	// An exact string key can itself look like a JSON array.
	if (optionValues.includes(trimmed)) return [trimmed];
	if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
		try {
			const parsed = JSON.parse(trimmed);
			if (Array.isArray(parsed)) return parsed.map((v) => clean(String(v)));
		} catch {
			// not valid JSON — treat as a single literal value
		}
	}
	return [clean(correctAnswer)];
}

/** Resolve author-supplied value(s) to 1-based display indices. Keying by
 *  value (not position) makes a typo a hard error instead of a silent wrong
 *  grade. Must run AFTER shuffling. */
export function resolveCorrect(
	correctAnswer: string | string[] | undefined,
	options: QuizOption[],
): { indices: number[]; error?: string } {
	if (correctAnswer === undefined) return { indices: [], error: "correctAnswer is required" };
	const arr = coerceCorrectAnswer(correctAnswer, options.map((o) => o.value));
	if (arr.length === 0) return { indices: [], error: "correctAnswer is required" };
	const byValue = new Map(options.map((o, i) => [o.value, i + 1]));
	const indices: number[] = [];
	for (const raw of arr) {
		const v = typeof raw === "string" ? raw.trim() : raw;
		const idx = byValue.get(v);
		if (idx === undefined) {
			const known = options.map((o) => `"${o.value}"`).join(", ");
			return { indices: [], error: `correctAnswer "${v}" does not match any option value (${known})` };
		}
		indices.push(idx);
	}
	return { indices: Array.from(new Set(indices)).sort((a, b) => a - b) };
}

/** Exact-set match: same number of selections, same indices. */
export function isCorrect(selectedIndices: number[], correctIndices: number[]): boolean {
	if (selectedIndices.length !== correctIndices.length) return false;
	const a = [...selectedIndices].sort((x, y) => x - y);
	const b = [...correctIndices].sort((x, y) => x - y);
	return a.every((v, i) => v === b[i]);
}

// ─── arming + answering ─────────────────────────────────────────────────────

export function toClientQuestion(qd: QuestionData): ClientQuestion {
	return {
		id: qd.id,
		kind: qd.kind,
		question: qd.question,
		context: qd.context,
		mode: qd.mode,
		options: qd.options,
	};
}

function formatOptionRef(options: QuizOption[], index: number): string {
	const opt = options.find((o, i) => i + 1 === index);
	return `${index}. ${opt ? opt.label : "(unknown)"}`;
}

/**
 * Turn an AnswerRequest into the full answer record + the user message the
 * agent will see. Quiz answers are graded here; ask answers are not.
 */
export function buildAnswer(qd: QuestionData, req: AnswerRequest, tool?: string): QuestionAnswerData {
	const base: QuestionAnswerData = {
		kind: qd.kind,
		...(tool ? { tool } : {}),
		questionType: qd.questionType,
		questionText: qd.question,
		options: qd.options.map((o, i) => ({ index: i + 1, label: o.label })),
		...(qd.optionOrder ? { optionOrder: qd.optionOrder } : {}),
		dontKnow: req.dontKnow === true,
		answers: [],
		thinking: req.thinking?.trim() || undefined,
		readingThinking: req.readingThinking?.trim() || undefined,
		answeredAt: new Date().toISOString(),
	};
	// resolve selected option values → OptionAnswer (in display order)
	if (req.values && req.values.length > 0) {
		const byValue = new Map(qd.options.map((o, i) => [o.value, { ...o, index: i + 1 }]));
		for (const v of req.values) {
			const opt = byValue.get(v);
			if (!opt) continue; // unknown value — ignore
			base.answers.push({ label: opt.label, value: opt.value, index: opt.index });
		}
		base.answers.sort((a, b) => a.index - b.index);
	}
	if (req.other?.trim()) base.other = req.other.trim();
	if (req.text?.trim()) base.text = req.text.trim();
	if (req.sketch) base.sketch = req.sketch;
	if (req.hints && req.hints.length > 0) base.hints = [...req.hints];
	if (req.sketchUnsent) base.sketchUnsent = true;

	if (qd.kind === "quiz") {
		base.correctIndices = qd.correctIndices ?? [];
		base.explanation = qd.explanation;
		base.correct = base.dontKnow ? false : isCorrect(base.answers.map((a) => a.index), qd.correctIndices ?? []);
		// The confidence slider rides on real quiz answers only — never on
		// "I don't know" (no answer, no probability). Clamped defensively;
		// the dock snaps to the grid, the record accepts any integer.
		if (!base.dontKnow && req.confidence !== undefined) {
			base.confidence = Math.max(0, Math.min(100, Math.round(req.confidence)));
		}
	}
	if (qd.kind === "explain") {
		// No client grading — the model (or placement grader) grades against the
		// commitment. The commitment snapshots for the reveal + rendering.
		base.committed = qd.committedAnswer;
		if (!base.dontKnow && req.confidence !== undefined) {
			base.confidence = Math.max(0, Math.min(100, Math.round(req.confidence)));
		}
	}
	return base;
}

/**
 * The MODEL-VISIBLE answer record (owner, tool-result diet 2026-10-02):
 * the tool call already carries everything the model itself authored —
 * the question, every option, the correct answer, the explanation, the
 * explain commitment — so the result returns ONLY what the learner added:
 * his selection or words, the graded verdict, his stated confidence, his
 * note. The full graded QuestionAnswerData rides `details` for the record
 * and the UI; this is the JSON the agent actually reads.
 */
/** The dismissal record (ESC-abort from a pending question, owner
 *  2026-10-02): the minimum honest answer. The model sees
 *  {kind, dismissed:true} via compactAnswerForModel; the answered card
 *  renders a collapsed question card. Rides the same answer path —
 *  the teacher acknowledges the skip in its next turn, exactly like any
 *  answer. */
export function dismissedAnswer(kind: QuestionKind, questionText: string): QuestionAnswerData {
	return {
		kind,
		questionText,
		dontKnow: false,
		answers: [],
		dismissed: true,
		answeredAt: new Date().toISOString(),
	};
}

/** The steer record: the open question set aside, with what the learner wrote to the tutor and the hints he had taken on it. */
export function steeredAnswer(kind: QuestionKind, questionText: string, text: string, hints?: readonly string[]): QuestionAnswerData {
	return { ...dismissedAnswer(kind, questionText), steer: text.trim(), ...(hints && hints.length > 0 ? { hints: [...hints] } : {}) };
}

export function compactAnswerForModel(ad: QuestionAnswerData): Record<string, unknown> {
	if (ad.dismissed && typeof ad.steer === "string" && ad.steer !== "") {
		const out: Record<string, unknown> = { kind: ad.kind, dismissed: true, steer: expandCitationsForModel(ad.steer) };
		if (Array.isArray(ad.hints) && ad.hints.length > 0) out.hints = ad.hints.filter((h) => typeof h === "string");
		return out;
	}
	if (ad.dismissed) return { kind: ad.kind, dismissed: true };
	const out: Record<string, unknown> = { kind: ad.kind };
	if (ad.dontKnow) out.dontKnow = true;
	// The verdict + stated confidence are the learner's PERFORMANCE — new
	// information the model needs for its next move. (dontKnow implies
	// incorrect and carries no confidence: both stay implicit.) KEY ORDER
	// IS DELIBERATE (owner, 2026-10-25): the verdict leads, the pick
	// follows, the thinking comes last — a teacher once re-graded a
	// correct answer from dictated thinking that read the other options
	// aloud. JSON.stringify keeps insertion order.
	if (ad.correct !== undefined && !ad.dontKnow) out.correct = ad.correct;
	// Array.isArray: the seam is called with `unknown` answers (test
	// fixtures, foreign records) — degrade to omission, never crash.
	if (ad.optionOrder) out.optionOrder = ad.optionOrder;
	if (Array.isArray(ad.answers) && ad.answers.length > 0)
		out.answers = ad.answers.map((a) => {
			const letter = displayedOptionLetter(ad.optionOrder, a.index);
			return { index: a.index, label: a.label, ...(letter ? { letter } : {}) };
		});
	if (ad.text) out.text = expandCitationsForModel(ad.text);
	if (ad.other) out.other = expandCitationsForModel(ad.other);
	if (ad.confidence !== undefined) out.confidence = ad.confidence;
	// Two DISTINCT thinking channels, clearly keyed so the model never
	// conflates them (owner 2026-10-03): reasoning on the question vs
	// thinking while reading the teaching. `note` is the pre-rename key —
	// old records replay through here too, so both feed `thinking`.
	const thinking = ad.thinking ?? ad.note;
	if (thinking) out.thinking = expandCitationsForModel(thinking);
	if (ad.readingThinking) out.thinkingWhileReading = expandCitationsForModel(ad.readingThinking);
	// The hints he took (owner, 2026-11-13): what was already said to him, so the answer reads as aided.
	if (Array.isArray(ad.hints) && ad.hints.length > 0) out.hints = ad.hints.filter((h) => typeof h === "string");
	if (ad.sketchUnsent === true) out.sketchUnsent = true;
	// The handwriting LAST (verdict-first order): its pages ride as images
	// right after this JSON, each labeled with the id.
	if (ad.sketch) {
		out.sketch = { id: ad.sketch.id, pages: ad.sketch.pages.length, as: ad.kind === "quiz" || (ad.options?.length ?? 0) > 0 ? "thinking" : "answer" };
	}
	return out;
}
