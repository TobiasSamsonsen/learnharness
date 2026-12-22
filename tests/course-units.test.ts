import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { courseUnits, nextLessonOf, type CourseSkillView, type CourseView } from "../src/core/index.ts";

const NOW = Date.parse("2026-12-22T12:00:00Z");
const skill = (id: string, learned = false): CourseSkillView => ({ id, name: id, statement: "", requires: [], understanding: learned ? 4 : 0, learned, known: false, needsReview: false,
	reviewAt: learned ? "2027-02-01T00:00:00Z" : null, stability: null, lastReview: null, missing: [], weight: 1, priority: 1, propositions: [] });
const view = (over: { skills: CourseSkillView[]; review?: string[]; nextUp?: string[]; lessons?: string[]; tracks?: Array<{ label: string; skillIds: string[] }> }) => ({
	skills: over.skills,
	review: over.review ?? [],
	nextUp: over.nextUp ?? [],
	plan: { skillsLeft: 0, reviewDue: 0, reviewBatch: 0, lessons: over.lessons ?? [] },
	order: { mode: "path", path: { pinned: [], updatedAt: "", ...(over.tracks ? { tracks: over.tracks } : {}) } },
}) as unknown as CourseView;

describe("the course as a path", () => {
	it("follows the tracks in their order, and never loses a skill they left out", () => {
		const units = courseUnits(view({ skills: [skill("a", true), skill("b"), skill("c")], tracks: [{ label: "One", skillIds: ["b", "a", "gone"] }, { label: "Two", skillIds: ["b"] }] }), NOW);
		assert.deepEqual(units.map((u) => [u.label, u.skills.map((s) => s.skill.id), u.learned]), [["One", ["b", "a"], 1], ["Other skills", ["c"], 0]]);
	});

	it("without tracks it is one line without a heading", () => {
		assert.deepEqual(courseUnits(view({ skills: [skill("a"), skill("b")] }), NOW).map((u) => u.label), [null]);
	});

	it("marks what is due, the one skill that is next (today's lesson first), and locks nothing", () => {
		const v = view({ skills: [skill("a", true), skill("b", true), skill("c"), skill("d")], review: ["b"], nextUp: ["c", "d"], lessons: ["d"] });
		assert.equal(nextLessonOf(v), "d");
		assert.deepEqual(courseUnits(v, NOW)[0]!.skills.map((s) => s.state), ["learned", "due", "todo", "next"]);
	});
});
