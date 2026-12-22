import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fitsReadably, unitNote } from "../components/course/course-map.tsx";
import { blockLayout, chartMeasure } from "../components/plan-layout.ts";
import { unitMapOf, unitSkillsOf, type CourseSkillView, type PathState, type PathUnit } from "../src/core/index.ts";

// THE MAP OF A LARGE COURSE (owner, 2026-12-22, round 2 step 6).

const skill = (id: string, requires: string[] = []) => ({ id, name: `Skill ${id}`, requires }) as unknown as CourseSkillView;
const unit = (label: string | null, ...skills: Array<[CourseSkillView, PathState]>): PathUnit =>
	({ label, skills: skills.map(([s, state]) => ({ skill: s, state })), learned: skills.filter(([, s]) => s === "learned" || s === "due").length });

const units = [
	unit("One", [skill("a"), "learned"], [skill("b", ["a"]), "due"]),
	unit("Two", [skill("c", ["b"]), "next"], [skill("d", ["c", "a", "elsewhere"]), "todo"]),
	unit("Three", [skill("e", ["d"]), "todo"]),
];

describe("units as a map", () => {
	it("each box counts its own; one arrow between two units, however many skills lean on each other", () => {
		const map = unitMapOf(units);
		assert.deepEqual(map.nodes.map((n) => [n.label, n.learned, n.total, n.due, n.next]), [["One", 2, 2, 1, false], ["Two", 0, 2, 0, true], ["Three", 0, 1, 0, false]]);
		assert.deepEqual(map.edges, [{ from: 0, to: 1 }, { from: 1, to: 2 }]);
	});

	it("when two units lean on each other, the arrow follows their order", () => {
		const both = [unit("One", [skill("a", ["c"]), "todo"], [skill("b"), "todo"]), unit("Two", [skill("c"), "todo"], [skill("d", ["b"]), "todo"])];
		assert.deepEqual(unitMapOf(both).edges, [{ from: 0, to: 1 }]);
		const back = [unit("One", [skill("a", ["c"]), "todo"]), unit("Two", [skill("c"), "todo"])];
		assert.deepEqual(unitMapOf(back).edges, [{ from: 1, to: 0 }]);
	});

	it("a unit's own map links to the skills of other units it builds on, and leaves out other courses", () => {
		const own = unitSkillsOf(units, 1);
		assert.deepEqual(own.skills.map((s) => s.skill.id), ["c", "d"]);
		assert.deepEqual(own.outside.map((o) => [o.skill.id, o.unit]), [["b", 0], ["a", 0]]);
		assert.deepEqual(own.edges, [{ from: "b", to: "c" }, { from: "c", to: "d" }, { from: "a", to: "d" }]);
		assert.deepEqual(unitSkillsOf(units, 9), { skills: [], outside: [], edges: [] });
	});

	it("says what is learned and due, or how many match a search", () => {
		assert.equal(unitNote({ learned: 3, total: 8, due: 0 }), "3 of 8 learned");
		assert.equal(unitNote({ learned: 3, total: 8, due: 2 }), "3 of 8 learned · 2 due");
		assert.equal(unitNote({ learned: 3, total: 8, due: 2 }, 1), "1 match");
		assert.equal(unitNote({ learned: 3, total: 8, due: 2 }, 0), "0 matches");
	});
});

describe("when the units are used", () => {
	const chain = (n: number) => ({ nodes: Array.from({ length: n }, (_, i) => ({ id: `${i}`, title: `Skill number ${i}` })), edges: Array.from({ length: n - 1 }, (_, i) => ({ from: `${i}`, to: `${i + 1}` })) });
	it("a small course is one map; a long one is not, at any width", () => {
		const small = chain(5), long = chain(50);
		assert.equal(fitsReadably(small.nodes, small.edges, { w: 976, h: 576 }), true);
		for (const w of [328, 676, 976]) assert.equal(fitsReadably(long.nodes, long.edges, { w, h: 660 }), false, `${w}`);
	});
	it("a note adds one line to a box; a box without one is what it was", () => {
		const at = (note?: string) => blockLayout([{ id: "x", title: "A skill with a name that takes two lines", ...(note ? { note } : {}) }], [], chartMeasure);
		assert.ok(Math.abs(at("Due").nodeH.get("x")! - at().nodeH.get("x")! - at().lineH) < 1e-6);
		assert.ok(at("a note much longer than the name of the skill it is written under").nodeW.get("x")! > at().nodeW.get("x")!);
	});
});
