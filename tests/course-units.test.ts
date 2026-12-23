import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { courseUnits, nextLessonOf, openUnitOf, type CourseSkillView, type CourseView } from "../src/core/index.ts";

const NOW = Date.parse("2026-12-22T12:00:00Z");
const skill = (id: string, learned = false, known = false): CourseSkillView => ({ id, name: id, statement: "", requires: [], understanding: known ? 7 : learned ? 4 : 0, learned, known, needsReview: false,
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
		const units = courseUnits(view({ skills: [skill("a", true, true), skill("b", true), skill("c")], tracks: [{ label: "One", skillIds: ["b", "a", "gone"] }, { label: "Two", skillIds: ["b"] }] }), NOW);
		assert.deepEqual(units.map((u) => [u.label, u.skills.map((s) => s.skill.id), u.known]), [["One", ["b", "a"], 1], ["Other skills", ["c"], 0]]);
	});

	it("without tracks it is one line without a heading", () => {
		assert.deepEqual(courseUnits(view({ skills: [skill("a"), skill("b")] }), NOW).map((u) => u.label), [null]);
	});

	it("marks what is due, the one skill that is next (today's lesson first), and locks nothing", () => {
		const v = view({ skills: [skill("a", true), skill("b", true), skill("c"), skill("d")], review: ["b"], nextUp: ["c", "d"], lessons: ["d"] });
		assert.equal(nextLessonOf(v), "d");
		assert.deepEqual(courseUnits(v, NOW)[0]!.skills.map((s) => s.state), ["learning", "due", "todo", "next"]);
	});

	it("only a known skill is ticked; the unit to go on with is the one that opens", () => {
		const v = view({ skills: [skill("a", true, true), skill("b", true), skill("c")], nextUp: ["c"], tracks: [{ label: "One", skillIds: ["a", "b"] }, { label: "Two", skillIds: ["c"] }] });
		const units = courseUnits(v, NOW);
		assert.deepEqual(units[0]!.skills.map((s) => s.state), ["known", "learning"]);
		assert.equal(openUnitOf(units), 1);
		const later = view({ skills: [skill("a", true, true), skill("b", true)], review: ["b"], tracks: [{ label: "One", skillIds: ["a"] }, { label: "Two", skillIds: ["b"] }] });
		assert.equal(openUnitOf(courseUnits(later, NOW)), 1);
		assert.equal(openUnitOf(courseUnits(view({ skills: [skill("a", true, true)] }), NOW)), -1);
	});
});
