/** A lecture note as a page (owner plan, 2026-12-30): where the ink is cut, what is read again, and the headings of the file. Pure. */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BLOCK_MAX_HEIGHT, chooseBlock, editBlock, layoutBlocks, noteSections, pickSection, planReading, readBlock, unreadBlock, type NoteBlock } from "../src/core/lecture-note-page.ts";

const mark = (x: number, y: number, h = 30, w = 40) => ({ size: 4, points: [x, y, 0.5, x + w, y + h, 0.5] });
const heights = (blocks: { box: { y0: number; y1: number } }[]) => blocks.map((b) => [b.box.y0, b.box.y1]);

describe("cutting the page", () => {
	it("goes by place, not by the order of writing, and keeps the strokes of a block in write order", () => {
		const late = mark(0, 50);
		const [a, b] = layoutBlocks([mark(0, 0), mark(0, 2000), late]);
		assert.deepEqual(heights([a!, b!]), [[0, 80], [2000, 2030]]);
		assert.equal(a!.strokes[1], late);
	});

	it("cuts at the widest gap, so a heading stays with what follows it", () => {
		const lines = [0, 50, 100, 150, 200, 250, 300, 350, 400, 450, 500].map((y) => mark(0, y));
		const heading = mark(0, 700);
		const blocks = layoutBlocks([...lines, heading, ...[760, 810, 860, 910, 960, 1010, 1060, 1110].map((y) => mark(0, y))]);
		assert.deepEqual(heights(blocks), [[0, 530], [700, 1140]]);
		for (const b of blocks) assert.ok(b.box.y1 - b.box.y0 <= BLOCK_MAX_HEIGHT);
	});

	it("a margin line joins nothing and is not a block; a tall row stays whole", () => {
		const margin = mark(-50, 0, 3000, 5);
		assert.deepEqual(heights(layoutBlocks([margin, mark(0, 0), mark(0, 2000)])), [[0, 30], [2000, 2030]]);
		assert.deepEqual(layoutBlocks([margin]), []);
		assert.equal(layoutBlocks([mark(0, 0, 1500, 900)]).length, 1);
	});

	it("reads far-apart columns one after the other", () => {
		const blocks = layoutBlocks([mark(3000, 0), mark(0, 0), mark(0, 100), mark(3000, 100)]);
		assert.deepEqual(blocks.map((b) => b.box.x0), [0, 3000]);
	});

	it("keeps its earlier cuts, so a line added at the top does not move those below", () => {
		const ink = Array.from({ length: 60 }, (_, i) => mark(0, 200 + i * 50 + (i % 7 === 0 ? 0 : 8)));
		const before = layoutBlocks(ink);
		const after = layoutBlocks([...ink, mark(0, 0), mark(0, 60)], before.map((b) => b.box));
		const starts = new Set(after.map((b) => b.box.y0));
		for (const b of before.slice(1)) assert.ok(starts.has(b.box.y0));
	});
});

describe("what is read again", () => {
	const box = (y: number) => ({ x0: 0, y0: y, x1: 100, y1: y + 100 });
	const was = (id: string, y: number, over: Partial<NoteBlock> = {}): NoteBlock => ({ id, ink: id, box: box(y), text: `text ${id}`, at: "t", ...over });
	const now = (ink: string, y: number) => ({ id: ink, ink, box: box(y) });

	it("only a block whose ink changed, told which blocks stood there; or what is asked for", () => {
		const steps = planReading([was("a", 0), was("b", 200)], [now("a", 0), now("c", 210)]);
		assert.ok("keep" in steps[0]!);
		assert.deepEqual("from" in steps[1]! && steps[1].from.map((b) => b.id), ["b"]);
		assert.ok(planReading([was("a", 0)], [now("a", 0)], "all").every((s) => "from" in s));
		assert.deepEqual(planReading([was("a", 0), was("b", 200)], [now("a", 0), now("b", 200)], new Set(["b"])).map((s) => "keep" in s), [true, false]);
	});

	it("a block that was not read is read, whatever its ink", () => {
		assert.ok("from" in planReading([was("a", 0, { ink: "" })], [now("a", 0)])[0]!);
	});

	it("a correction survives a failed reading and then waits for a choice", () => {
		const mine = editBlock(was("a", 0), "mine");
		const failed = unreadBlock(now("b", 0), [mine], "t");
		assert.deepEqual([failed.ink, failed.edited], ["", "mine"]);
		const read = readBlock(now("b", 0), [failed], "new", "t");
		assert.deepEqual([read.kept, read.text], ["mine", "new"]);
		assert.deepEqual([chooseBlock(read, "mine").edited, chooseBlock(read, "mine").kept], ["mine", undefined]);
		assert.deepEqual([chooseBlock(read, "new").edited, chooseBlock(read, "new").kept], [undefined, undefined]);
		assert.equal(readBlock(now("b", 0), [failed], "mine", "t").kept, undefined, "read the same: nothing to choose");
		assert.equal(readBlock(now("b", 0), [was("a", 0)], "new", "t").kept, undefined, "nothing was corrected");
	});
});

describe("headings", () => {
	const s = noteSections("# T\n\n## 1)\nx\n### a)\ny\n### b)\nz\n## Taylor series\n### a)\nw");

	it("finds the sections and names them by their path", () => {
		assert.deepEqual(s.map((x) => [x.path, x.start, x.end]), [["1)", 2, 8], ["1) › a)", 4, 6], ["1) › b)", 6, 8], ["Taylor series", 8, 11], ["Taylor series › a)", 9, 11]]);
	});

	it("picks one by number, by name or by a part of it", () => {
		const path = (r: string) => { const p = pickSection(s, r); return Array.isArray(p) ? p.map((x) => x.path) : p.path; };
		assert.equal(path("1 a"), "1) › a)");
		assert.equal(path("1) › b)"), "1) › b)");
		assert.equal(path("taylor series"), "Taylor series");
		assert.deepEqual(path("a"), ["1) › a)", "Taylor series › a)"]);
		assert.deepEqual(path("nothing"), []);
	});
});
