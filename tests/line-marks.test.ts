/**
 * line-marks: the tutor's marks on the learner's lines (docs/ui-overhaul-plan.md 3c): the rules a call must pass, the
 * reading of recorded calls, and the "still working" submission they often answer.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { currentLineMarks, lineMarkProblems, lineMarksOf, marksSummary, typedLineCount, typedLineSource, workLines, type LineMark } from "../src/core/line-marks.ts";
import { parseChatInput } from "../src/core/input-events.ts";
import { newThinkingMessage } from "../src/core/native-messages.ts";
import { markWorkTool } from "../src/agent/tools/mark-work.ts";

const right = (n: number): LineMark => ({ n, text: `line ${n}`, mark: "right" });
const slip = (n: number, note = "The slip is in the last entry."): LineMark => ({ n, text: `line ${n}`, mark: "slip", note });
const follows = (n: number, from: number): LineMark => ({ n, text: `line ${n}`, mark: "follows", from });

describe("a typed line as Markdown source", () => {
	it("keeps what was typed: no emphasis, lists, headings or links out of it", () => {
		assert.equal(typedLineSource("2*2 + 1*3"), "2\\*2 \\+ 1\\*3");
		assert.equal(typedLineSource("- 3 = x_1"), "\\- 3 = x\\_1");
		assert.equal(typedLineSource("1. a < b & c"), "1\\. a \\< b &amp; c");
		assert.equal(typedLineSource("[1, 2](3)"), "&#91;1, 2&#93;(3)");
	});
	it("leaves math in dollars alone", () => {
		assert.equal(typedLineSource("so $a_1 * b$ is 2*2"), "so $a_1 * b$ is 2\\*2");
		assert.equal(typedLineSource("$$x^2$$"), "$$x^2$$");
		assert.equal(typedLineSource("it costs $5"), "it costs \\$5");
	});
});

describe("what a call must keep to", () => {
	it("accepts right lines, one slip with a note, and what follows from it", () => {
		assert.deepEqual(lineMarkProblems([right(1), right(2), slip(3), follows(4, 3)], { lineCount: 4 }), []);
	});
	it("refuses a second slip, a slip without a note, and a line that is not there", () => {
		assert.match(lineMarkProblems([slip(1), slip(2)], {}).join(), /only the first mistake is a slip/);
		assert.match(lineMarkProblems([{ n: 1, text: "x", mark: "slip" }], {}).join(), /where in line 1/);
		assert.match(lineMarkProblems([right(5)], { lineCount: 2 }).join(), /there is no line 5: the work has 2 lines/);
	});
	it("refuses follows before the slip or without one, doubles, and marks on an unread page", () => {
		assert.match(lineMarkProblems([follows(1, 2), slip(2)], {}).join(), /line 1 can only follow/);
		assert.match(lineMarkProblems([follows(2, 1)], {}).join(), /line 2 can only follow/);
		assert.match(lineMarkProblems([right(1), right(1)], {}).join(), /marked twice/);
		assert.match(lineMarkProblems([right(1)], { unreadSketch: "sk_1" }).join(), /sk_1 is unread: call read_sketch/);
	});
	it("the tool refuses with the reasons and records a clean call", async () => {
		const tool = markWorkTool({ lineCount: () => 1, unreadSketch: () => null });
		const bad = await tool.execute("c1", { lines: [right(2)] } as never, undefined as never);
		assert.match(JSON.stringify(bad.content), /there is no line 2/);
		const good = await tool.execute("c2", { lines: [slip(1)] } as never, undefined as never);
		assert.deepEqual(good.details, { marked: 1, slip: 1 });
	});
});

describe("reading the record", () => {
	const call = (id: string, lines: unknown) => ({ role: "assistant", content: [{ type: "toolCall", id, name: "mark_work", arguments: { lines } }] });
	const result = (id: string, isError = false) => ({ role: "toolResult", toolCallId: id, toolName: "mark_work", isError, content: [] });
	const work = (text: string) => newThinkingMessage("p1", text);
	it("counts lines that are not blank", () => {
		assert.deepEqual(workLines("a\n\n  \nb\r\nc"), ["a", "b", "c"]);
		assert.equal(typedLineCount([work("a\n\nb")] as never), 2);
		assert.equal(typedLineCount([{ ...work("see page"), details: { problemCallId: "p1", text: "x", sketch: { id: "sk_1" } } }] as never), undefined, "ink is not countable");
	});
	it("heals a string of JSON and drops what is not a mark", () => {
		assert.deepEqual(lineMarksOf({ lines: JSON.stringify([{ n: 1, text: "a", mark: "right" }, { n: 0, mark: "right" }, { n: 2, mark: "nice" }]) }), [{ n: 1, text: "a", mark: "right" }]);
		assert.equal(lineMarksOf({}), null);
	});
	it("shows the newest marks, and none once the learner sends again", () => {
		const first = [work("a"), call("c1", [right(1)]), result("c1")];
		assert.deepEqual(currentLineMarks(first as never), [right(1)]);
		assert.equal(currentLineMarks([...first, work("a\nb")] as never), null);
		assert.equal(currentLineMarks([work("a"), call("c1", [right(1)]), result("c1", true)] as never), null, "a refused call marks nothing");
	});
	it("sums up in one line", () => {
		assert.deepEqual(marksSummary([right(1), right(2), right(3), slip(4)]), { tone: "slip", title: "Lines 1 to 3 are right", detail: "Line 4 has a slip." });
		assert.equal(marksSummary([slip(1)]).title, "Almost");
		assert.equal(marksSummary([right(1), { n: 2, text: "", mark: "unclear" }]).tone, "unclear");
		assert.equal(marksSummary([right(1), right(2)]).detail, "All 2 lines are right.");
	});
});

describe("still working", () => {
	const input = (extra: object) => parseChatInput({ type: "thinking", problemCallId: "p1", text: "a", ...extra });
	it("rides alone and tells the tutor no answer is claimed", () => {
		assert.equal((input({ unfinished: true }) as { unfinished?: true }).unfinished, true);
		assert.throws(() => input({ unfinished: true, confidence: 70 }), /rides alone/);
		const m = newThinkingMessage("p1", "a", undefined, { unfinished: true });
		assert.match(String(m.content), /still working/);
		assert.equal((m.details as { unfinished?: boolean }).unfinished, true);
	});
});
