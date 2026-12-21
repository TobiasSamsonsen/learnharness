/**
 * THE LEARNING ORDER (2026-12-21, core/learning-path.ts; docs/learning-order-implementation-plan.md): the pinned queue,
 * the active subject track, the graph-track fallback, the exam mode, the auto mode rule, the planner's sanitizer, the
 * prerequisite credit of a passed lesson (core/mastery.ts), the tutor's jumped-ahead block (core/course-session.ts) and
 * the sync merge of the learning path (core/sync-merge.ts). Pure.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	AUTO_EXAM_READINESS,
	AUTO_EXAM_WINDOW_DAYS,
	FALLBACK_TRACK_LABEL,
	autoOrderMode,
	resolveLearningOrder,
	sanitizeLearningPath,
	sanitizePathPlan,
	type ResolveOrderInput,
} from "../src/core/learning-path.ts";
import { foldSkills, partitionSkills, pickReviewSkills, type SkillEvent } from "../src/core/mastery.ts";
import { coursePromptSection } from "../src/core/course-session.ts";
import { mergeFile } from "../src/core/sync-merge.ts";
import type { LearningPath, Skill } from "../src/core/contracts/course.ts";
import type { SkillWeightValue } from "../src/core/exam-plan.ts";

// A combined course: Linear Algebra la1 → la2 → la3, Calculus c1 → c2 → c3 (each requires the one before).
const REQUIRES: Record<string, string[]> = { la1: [], la2: ["la1"], la3: ["la2"], c1: [], c2: ["c1"], c3: ["c2"] };
const ALL = ["la1", "c1", "la2", "c2", "la3", "c3"];
const requiresOf = (id: string) => REQUIRES[id] ?? [];
const TRACKS = [
	{ label: "Linear Algebra", skillIds: ["la1", "la2", "la3"] },
	{ label: "Calculus", skillIds: ["c1", "c2", "c3"] },
];
const DAY = 86_400_000;
const T0 = Date.UTC(2026, 11, 1);

function input(over: Partial<Omit<ResolveOrderInput, "learned">> & { learned?: string[]; lessons?: Record<string, number>; reviews?: Record<string, number> } = {}): ResolveOrderInput {
	const { learned = [], lessons = {}, reviews = {}, ...rest } = over;
	return {
		allIds: ALL,
		learned: new Set(learned),
		lastLessonBySkill: new Map(Object.entries(lessons)),
		lastReviewBySkill: new Map(Object.entries({ ...lessons, ...reviews })),
		requiresOf,
		priority: new Map<string, SkillWeightValue>(ALL.map((id) => [id, 1])),
		path: undefined,
		mode: "path",
		examOrder: { nextUp: ["la1", "c1"], notExamined: [] },
		...rest,
	};
}

const path = (over: Partial<LearningPath>): LearningPath => ({ pinned: [], updatedAt: "2026-12-21T00:00:00.000Z", ...over });

describe("resolveLearningOrder: the pinned queue", () => {
	it("puts pinned skills first in the learner's exact order, even with unlearned prerequisites or weight 0", () => {
		const priority = new Map<string, SkillWeightValue>(ALL.map((id) => [id, id === "la3" ? 0 : 1]));
		const out = resolveLearningOrder(input({ priority, path: path({ pinned: ["c3", "la3"], tracks: TRACKS }) }));
		assert.deepEqual(out.nextUp.slice(0, 2), ["c3", "la3"]);
		assert.ok(!out.notExamined.includes("la3"), "a pinned weight-0 skill is in Up next, not Not examined");
	});

	it("skips pinned skills already learned and unknown ids", () => {
		const out = resolveLearningOrder(input({ learned: ["c1"], lessons: { c1: T0 }, path: path({ pinned: ["c1", "nope", "c2"], tracks: TRACKS }) }));
		assert.equal(out.nextUp[0], "c2");
		assert.ok(!out.nextUp.includes("c1"));
	});
});

describe("resolveLearningOrder: the active track", () => {
	it("stays on Linear Algebra after a Linear Algebra lesson", () => {
		const out = resolveLearningOrder(input({ learned: ["la1"], lessons: { la1: T0 }, path: path({ tracks: TRACKS }) }));
		assert.deepEqual(out.nextUp, ["la2", "la3", "c1", "c2", "c3"]);
		assert.equal(out.activeTrack, "Linear Algebra");
	});

	it("switches to Calculus once the learner finishes a Calculus lesson", () => {
		const out = resolveLearningOrder(input({ learned: ["la1", "c1"], lessons: { la1: T0, c1: T0 + DAY }, path: path({ tracks: TRACKS }) }));
		assert.deepEqual(out.nextUp, ["c2", "c3", "la2", "la3"]);
		assert.equal(out.activeTrack, "Calculus");
	});

	it("a later review of a Linear Algebra skill does not switch the track back", () => {
		const out = resolveLearningOrder(input({ learned: ["la1", "c1"], lessons: { la1: T0, c1: T0 + DAY }, reviews: { la1: T0 + 3 * DAY }, path: path({ tracks: TRACKS }) }));
		assert.equal(out.activeTrack, "Calculus");
	});

	it("switches to the track of the last pinned skill at once", () => {
		const out = resolveLearningOrder(input({ learned: ["la1", "c1"], lessons: { la1: T0, c1: T0 + DAY }, path: path({ pinned: ["la3"], tracks: TRACKS }) }));
		assert.deepEqual(out.nextUp, ["la3", "la2", "c2", "c3"]);
		assert.equal(out.activeTrack, "Linear Algebra");
	});

	it("does not hold a skill back for a prerequisite in another track", () => {
		const requires: Record<string, string[]> = { ...REQUIRES, c1: ["la2"] };
		const out = resolveLearningOrder(input({ requiresOf: (id) => requires[id] ?? [], learned: ["la1"], lessons: { la1: T0 }, path: path({ pinned: ["c1"], tracks: TRACKS }) }));
		assert.deepEqual(out.nextUp, ["c1", "c2", "c3", "la2", "la3"]);
	});

	it("appends skills no track lists, and reports every skill's track", () => {
		const out = resolveLearningOrder(input({ learned: ["la1"], lessons: { la1: T0 }, path: path({ tracks: [TRACKS[0]!] }) }));
		assert.deepEqual(out.nextUp.slice(0, 2), ["la2", "la3"]);
		assert.deepEqual(new Set(out.nextUp.slice(2)), new Set(["c1", "c2", "c3"]));
		assert.equal(out.trackBySkill.get("la2"), "Linear Algebra");
		assert.equal(out.trackBySkill.get("c1"), undefined);
	});
});

describe("resolveLearningOrder: the graph-track fallback (no predicted tracks)", () => {
	it("continues down the anchor's chain before another subject", () => {
		const out = resolveLearningOrder(input({ learned: ["la1"], lessons: { la1: T0 } }));
		assert.deepEqual(out.nextUp, ["la2", "la3", "c1", "c2", "c3"]);
		assert.equal(out.activeTrack, undefined);
	});

	it("follows the other subject once its lesson is the latest", () => {
		const out = resolveLearningOrder(input({ learned: ["la1", "c1"], lessons: { la1: T0, c1: T0 + DAY } }));
		assert.deepEqual(out.nextUp.slice(0, 2), ["c2", "c3"]);
	});

	it("uses the exam order when there is no anchor yet", () => {
		const out = resolveLearningOrder(input());
		assert.deepEqual(out.nextUp, ["la1", "c1"]);
	});
});

describe("resolveLearningOrder: exam mode", () => {
	it("returns the exam order as it is and ignores the pins", () => {
		const out = resolveLearningOrder(input({ mode: "exam", path: path({ pinned: ["c3"], tracks: TRACKS }), examOrder: { nextUp: ["c1", "la1"], notExamined: ["x"] } }));
		assert.deepEqual(out.nextUp, ["c1", "la1"]);
		assert.deepEqual(out.notExamined, ["x"]);
		assert.equal(out.activeTrack, undefined);
	});
});

describe("autoOrderMode", () => {
	it("keeps the learner's own choice", () => {
		assert.deepEqual(autoOrderMode({ mode: "path" }, 3, 0.1), { mode: "path" });
		assert.deepEqual(autoOrderMode({ mode: "exam" }, undefined, undefined), { mode: "exam" });
	});

	it("picks Exam priority only within the window and below the readiness line", () => {
		assert.deepEqual(autoOrderMode(undefined, AUTO_EXAM_WINDOW_DAYS, AUTO_EXAM_READINESS - 0.01), { mode: "exam", auto: { daysLeft: AUTO_EXAM_WINDOW_DAYS, readiness: AUTO_EXAM_READINESS - 0.01 } });
		assert.equal(autoOrderMode(undefined, AUTO_EXAM_WINDOW_DAYS + 1, 0.1).mode, "path");
		assert.equal(autoOrderMode(undefined, 3, AUTO_EXAM_READINESS).mode, "path");
		assert.equal(autoOrderMode(undefined, -1, 0.1).mode, "path");
		assert.equal(autoOrderMode({ pinned: [] } as Pick<LearningPath, "mode">, undefined, 0.1).mode, "path");
	});
});

describe("sanitizePathPlan / sanitizeLearningPath", () => {
	it("drops unknown ids, dedupes, keeps every course skill in a track and pins only unlearned skills", () => {
		const out = sanitizePathPlan(
			{ pinned: ["la1", "c2", "c2", "zz"], tracks: [{ label: "Calc", skillIds: ["c1", "c2", "zz", "c1"] }, { label: "LA", skillIds: ["la1", "c2"] }, { label: "", skillIds: ["la2"] }], summary: " s " },
			ALL,
			new Set(["la1"]),
		);
		assert.deepEqual(out.pinned, ["c2"]);
		assert.deepEqual(out.tracks[0], { label: "Calc", skillIds: ["c1", "c2"] });
		assert.deepEqual(out.tracks[1], { label: "LA", skillIds: ["la1"] });
		const fallback = out.tracks.find((t) => t.label === FALLBACK_TRACK_LABEL)!;
		assert.deepEqual(new Set(fallback.skillIds), new Set(["la2", "la3", "c3"]));
		assert.equal(new Set(out.tracks.flatMap((t) => t.skillIds)).size, ALL.length);
		assert.equal(out.summary, "s");
	});

	it("cleans a stored path and keeps a missing mode missing", () => {
		const out = sanitizeLearningPath({ mode: "bogus", pinned: ["c1", "c1", "zz"], updatedAt: 5 }, ALL, "now")!;
		assert.deepEqual(out, { pinned: ["c1"], updatedAt: "now" });
		assert.equal(sanitizeLearningPath("x", ALL, "now"), undefined);
	});
});

describe("foldSkills: a passed lesson credits its unlearned prerequisites", () => {
	const ev = (skillId: string, at: number, outcome: SkillEvent["outcome"], grade?: SkillEvent["grade"]): SkillEvent => ({ skillId, at, outcome, placement: false, ...(grade ? { grade } : {}) });

	it("credits unlearned transitive prerequisites on good or easy", () => {
		for (const grade of ["good", "easy"] as const) {
			const states = foldSkills([ev("la3", T0, "finished", grade)], requiresOf);
			assert.ok(states.has("la1") && states.has("la2"), `credits on ${grade}`);
		}
	});

	it("does not credit on hard or again", () => {
		for (const grade of ["hard", "again"] as const) {
			const states = foldSkills([ev("la3", T0, "finished", grade)], requiresOf);
			assert.ok(!states.has("la1") && !states.has("la2"), `no credit on ${grade}`);
		}
	});

	it("leaves an already learned prerequisite's state alone", () => {
		const before = foldSkills([ev("la1", T0, "finished", "good")], requiresOf).get("la1")!;
		const after = foldSkills([ev("la1", T0, "finished", "good"), ev("la3", T0 + 5 * DAY, "finished", "good")], requiresOf).get("la1")!;
		assert.deepEqual(after, before);
	});

	it("never credits a prerequisite missed directly", () => {
		const states = foldSkills([ev("la1", T0, "placementMiss"), ev("la3", T0 + DAY, "finished", "good")], requiresOf);
		assert.ok(!states.has("la1"));
		assert.ok(states.has("la2"));
	});
});

describe("reviews stay global", () => {
	it("a due Linear Algebra skill is reviewed while Calculus is being learned", () => {
		const skills = new Map(ALL.map((id) => [id, { id, name: id, statement: id, requires: requiresOf(id) } as unknown as Skill]));
		const states = foldSkills([{ skillId: "la1", at: T0, outcome: "finished", grade: "good", placement: false }, { skillId: "c1", at: T0 + 60 * DAY, outcome: "finished", grade: "good", placement: false }], requiresOf);
		const p = partitionSkills(ALL, skills, states, T0 + 61 * DAY);
		assert.ok(p.review.includes("la1"));
		assert.ok(pickReviewSkills(p).includes("la1"));
	});
});

describe("coursePromptSection: the jumped-ahead block", () => {
	const skill = { id: "la3", name: "Eigenvalues", statement: "Find eigenvalues", understanding: 0 } as never;
	const prereqs = [{ id: "la2", name: "Determinants", statement: "Compute a determinant" }];

	it("tells a Learn tutor to probe and backfill the unlearned prerequisites", () => {
		const text = coursePromptSection("learn", "LinAlg", [skill], false, [], [], undefined, prereqs);
		assert.match(text, /jumped ahead to this skill/);
		assert.match(text, /Determinants \(la2\): Compute a determinant/);
	});

	it("tells a practice tutor too, but not a review", () => {
		assert.match(coursePromptSection("practice", "LinAlg", [skill], false, [], [], undefined, prereqs), /jumped ahead/);
		assert.doesNotMatch(coursePromptSection("review", "LinAlg", [skill], false, [], [], undefined, prereqs), /jumped ahead/);
	});

	it("adds nothing without unlearned prerequisites", () => {
		assert.doesNotMatch(coursePromptSection("learn", "LinAlg", [skill]), /jumped ahead/);
	});
});

describe("moveItem (the pinned queue's reorder)", () => {
	it("moves one item, clamps the target and copies", async () => {
		const { moveItem } = await import("../components/course-path-sheet.tsx");
		const list = ["a", "b", "c", "d"];
		assert.deepEqual(moveItem(list, 0, 2), ["b", "c", "a", "d"]);
		assert.deepEqual(moveItem(list, 3, 0), ["d", "a", "b", "c"]);
		assert.deepEqual(moveItem(list, 1, 99), ["a", "c", "d", "b"]);
		assert.deepEqual(list, ["a", "b", "c", "d"]);
	});
});

describe("mergeFile: the learning path", () => {
	const course = (over: Record<string, unknown>) => ({ id: "course_1", title: "C", createdAt: "1", updatedAt: "2026-01-01T00:00:00Z", status: "active", skills: ["a", "b"], version: 1, ...over });
	const j = (v: unknown) => JSON.stringify(v, null, "\t");
	const lp = (pinned: string[]) => ({ pinned, updatedAt: "2026-01-02T00:00:00Z" });

	it("takes a path edit from one device beside a title edit from the other", () => {
		const r = mergeFile({
			path: "courses/course_1.json",
			base: j(course({})),
			local: j(course({ learningPath: lp(["a"]), updatedAt: "2026-01-02T00:00:00Z" })),
			remote: j(course({ title: "T2", updatedAt: "2026-01-03T00:00:00Z" })),
			prefer: "local",
		});
		const out = JSON.parse(r.content ?? "null") as Record<string, unknown>;
		assert.deepEqual(out.learningPath, lp(["a"]));
		assert.equal(out.title, "T2");
		assert.equal(r.loser, null);
	});

	it("keeps the newer path when both devices changed it, and returns the other", () => {
		const local = course({ learningPath: lp(["a"]), updatedAt: "2026-01-02T00:00:00Z" });
		const r = mergeFile({ path: "courses/course_1.json", base: j(course({})), local: j(local), remote: j(course({ learningPath: lp(["b"]), updatedAt: "2026-01-03T00:00:00Z" })), prefer: "local" });
		assert.deepEqual((JSON.parse(r.content ?? "null") as Record<string, unknown>).learningPath, lp(["b"]));
		assert.equal(r.loser, j(local));
	});
});
