/**
 * The path planner (2026-12-21, docs/learning-order-implementation-plan.md step 4): one model pass that predicts the
 * order a course's skills will be taught in, as coherent subject tracks ("Linear Algebra", then "Calculus"), and, when
 * the learner says what their course is on now ("Week 3: eigenvalues", a pasted semester plan, recent lecture notes),
 * which skills to put first ("Follow my course"). core/learning-path.ts orders Up next from it.
 *
 * A small agentic loop (runSubmitAgent): the material lookup tools and ONE submit_path call. The answer is cleaned by
 * core/learning-path.ts sanitizePathPlan (unknown ids dropped, every skill kept), so the validation here refuses only
 * an answer that names no known skill at all.
 */

import { Type, type Static } from "typebox";
import type { Usage } from "@earendil-works/pi-ai";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { LearningTrack } from "../../core/contracts/course.ts";
import { sanitizePathPlan } from "../../core/learning-path.ts";
import { withLanguageDirective, type LessonLanguage } from "../../core/language.ts";
import type { PiEngine } from "../models.ts";
import { runSubmitAgent } from "./submit-agent.ts";

const INSTRUCTIONS = `You predict the ORDER in which a university course teaches its skills, so a learner who follows the course's lectures can learn each skill when the course gets to it. You get the course's skill list (with prerequisites and whether the learner has learned each one already), what the learner pinned and learned recently, and sometimes a hint from the learner: this week's topic, a pasted semester plan, or digests of recent lecture notes.

Look up the course's sources with the lookup tools (material_search, material_read) for a syllabus, a semester plan, a lecture schedule or the "Approach and order" section of a material profile. Prefer the order those sources give; otherwise use the usual university order for the subject.

Group the skills into TRACKS: coherent subject strands that a course teaches as a block (for example "Linear Algebra" and "Calculus" in a combined course, or the units of a single-subject course). List the tracks in the order the course is expected to reach them, and each track's skills in the order they are expected to be taught (a skill after the skills it requires, when they are in the same track). Every listed skill belongs to exactly one track, learned skills included. Track labels are short (1-4 words) and in the course's language.

When the learner's hint names what the course is on now (a topic, a week, a lecture), put the skills that match it in "pinned", in the order to learn them, and only skills not learned yet. With no such hint, leave "pinned" empty.

DELIVERABLE: ONE submit_path call: the tracks, the pinned skills (or an empty list), and a one-sentence summary of what the order is based on.`;

const pathSchema = Type.Object({
	summary: Type.String({ minLength: 1, description: "One sentence: what the order is based on" }),
	pinned: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { description: "Skill ids to learn first, in order (only for a hint naming the course's current topic); else empty" })),
	tracks: Type.Array(
		Type.Object({
			label: Type.String({ minLength: 1, description: "Short subject label, 1-4 words" }),
			skillIds: Type.Array(Type.String({ minLength: 1 }), { minItems: 1, description: "The track's skill ids, in teaching order" }),
		}),
		{ minItems: 1, description: "The tracks in the order the course reaches them; every listed skill in exactly one" },
	),
});

type PathInput = Static<typeof pathSchema>;

export interface PlannedPath {
	pinned: string[];
	tracks: LearningTrack[];
	summary: string;
}

export interface PathPlannerInput {
	title: string;
	language: LessonLanguage;
	skills: ReadonlyArray<{ id: string; name: string; statement: string; requires: readonly string[]; learned: boolean }>;
	/** The learner's current pinned queue, in order. */
	pinned: readonly string[];
	/** The skills learned most recently (newest first): the track the learner is on. */
	recentlyLearned: readonly string[];
	/** The learner's hint: this week's topic or a pasted semester plan. */
	prompt?: string;
	/** Lecture notes the learner picked. */
	lectureNotes?: ReadonlyArray<{ title: string; date: string; topic?: string; digest: string }>;
	/** Only predict the tracks; never pin (the background pass after approval). */
	predictOnly?: boolean;
}

export interface PathPlannerDeps {
	engine: PiEngine | undefined;
	signal?: AbortSignal;
	/** The material lookup tools, keyed to the course. */
	tools: Record<string, AgentTool<any>>;
	onStep: (usage: Usage, model: string, step: number, finishReason: string, tools: string) => void;
	/** Debug recorder key. */
	courseId: string;
}

export function pathPlannerPrompt(input: PathPlannerInput): string {
	const names = new Map(input.skills.map((s) => [s.id, s.name]));
	const label = (id: string) => `${id} (${names.get(id) ?? id})`;
	const lines = [
		`Course: ${input.title}`,
		"",
		"The course's skills (id :: name — statement [requires] {learned}):",
		...input.skills.map((s) => `- ${s.id} :: ${s.name} — ${s.statement}${s.requires.length > 0 ? ` [requires ${s.requires.join(", ")}]` : ""}${s.learned ? " {learned}" : ""}`),
		"",
		`Pinned by the learner now: ${input.pinned.length > 0 ? input.pinned.map(label).join(", ") : "none"}`,
		`Learned most recently (newest first): ${input.recentlyLearned.length > 0 ? input.recentlyLearned.map(label).join(", ") : "none"}`,
	];
	const notes = input.lectureNotes ?? [];
	if (notes.length > 0) {
		lines.push("", "Recent lecture notes the learner picked:", ...notes.map((n) => `- ${n.date} · ${n.title}${n.topic ? ` (${n.topic})` : ""}: ${n.digest || "(not read yet)"}`));
	}
	const hint = input.prompt?.trim();
	if (hint) lines.push("", "The learner's hint:", "<hint>", hint, "</hint>");
	if (input.predictOnly) lines.push("", "Predict the tracks only: leave pinned empty.");
	return lines.join("\n");
}

/** Predict a course's tracks (and, with a hint, what to pin). Throws when the pass never submits an answer. */
export async function planLearningPath(input: PathPlannerInput, deps: PathPlannerDeps): Promise<PlannedPath> {
	const ids = input.skills.map((s) => s.id);
	const learned = new Set(input.skills.filter((s) => s.learned).map((s) => s.id));
	const known = new Set(ids);
	const planned = await runSubmitAgent<PlannedPath & { matched: number }>({
		role: "coursePlanner",
		chatId: deps.courseId,
		toolName: "submit_path",
		toolDescription: "Submit the predicted subject tracks in teaching order, the skills to pin first (or none), and a one-sentence summary.",
		parameters: pathSchema,
		fill: (raw: PathInput) => ({
			...sanitizePathPlan(raw, ids, learned),
			matched: raw.tracks.flatMap((t) => t.skillIds).filter((id) => known.has(id)).length,
		}),
		systemPrompt: withLanguageDirective(INSTRUCTIONS, input.language, "course"),
		prompt: pathPlannerPrompt(input),
		engine: deps.engine,
		signal: deps.signal,
		onStep: deps.onStep,
		neverSubmitted: "the path planner never submitted its order",
		// a weak model may send an array as one JSON string
		prepareArguments: (args) => {
			if (typeof args !== "object" || args === null) return args;
			const out: Record<string, unknown> = { ...(args as Record<string, unknown>) };
			for (const key of ["tracks", "pinned"]) {
				const v = out[key];
				if (typeof v !== "string") continue;
				try {
					const parsed: unknown = JSON.parse(v);
					if (Array.isArray(parsed)) out[key] = parsed;
				} catch {
					// left for validation
				}
			}
			return out;
		},
		extraTools: deps.tools,
		maxTurns: 20,
		// sanitizePathPlan always covers every skill; refuse only an answer whose own tracks named none of them
		validate: (value) =>
			ids.length > 0 && value.matched === 0 ? "None of the track skill ids is a listed skill id: use the ids from the list and submit again." : null,
	});
	return { pinned: input.predictOnly ? [] : planned.pinned, tracks: planned.tracks, summary: planned.summary };
}
