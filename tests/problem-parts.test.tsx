import React from "react";
(globalThis as { React?: typeof React }).React = React;
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ProblemParts, partsLabel } from "../components/workspace/problem-parts.tsx";
import { checksOf, workReplyOf } from "../components/workspace/work-reply.ts";
import { MARK_WORK_ACK, markedPartProblems, markWorkTool } from "../src/agent/tools/mark-work.ts";
import { concludeTool, problemTool, type PracticeGate } from "../src/agent/tools/practice.ts";
import { activePartOf, fullStatementOf, hasPartLabels, inputAppends, newThinkingMessage, parseChatInput, partProblems, partsDoneOf, problemPartsOf, shortStatementProblems, type ChatRecord, type LhMessage } from "../src/core/index.ts";

// PROBLEMS IN PARTS (owner, 2026-12-22, round 2 step 4).

const parts = [{ label: "a", ask: "Find $k$." }, { label: "b", ask: "Write $v_3$." }];
const pose = { statement: "Three vectors.", parts, mode: "recall", modelSolution: "s" };
const text = (r: { content: Array<{ type: string; text?: string }> }) => r.content.map((c) => c.text ?? "").join("");
const failed = (r: unknown) => (r as { isError?: boolean; details?: { error?: unknown } }).isError === true || /Invalid|invalid/.test(text(r as never));
const run = <T,>(tool: { execute: (...args: never[]) => Promise<T> }, input: unknown) => tool.execute("t" as never, input as never);

const call = (id: string, name: string, args: unknown, isError = false): LhMessage[] => [
	{ id: `a-${id}`, role: "assistant", content: [{ type: "toolCall", id, name, arguments: args }], timestamp: 1 } as unknown as LhMessage,
	{ id: `r-${id}`, role: "toolResult", toolCallId: id, toolName: name, content: [], isError, timestamp: 1 } as unknown as LhMessage,
];
const mark = (id: string, extra: object, isError = false) => call(id, "mark_work", { lines: [{ n: 1, text: "x", mark: "right" }], ...extra }, isError);

describe("reading a problem's parts", () => {
	it("one question has none; labels are compared bare; broken parts are left out", () => {
		assert.deepEqual(problemPartsOf({ statement: "x" }), []);
		assert.deepEqual(problemPartsOf({ parts: [{ label: "(A)", ask: " One " }, { label: "b)", ask: "Two" }] }), [{ label: "a", ask: "One" }, { label: "b", ask: "Two" }]);
		assert.deepEqual(problemPartsOf({ parts: [{ label: "a", ask: "only one" }] }), []);
		assert.deepEqual(problemPartsOf({ parts: "junk" }), []);
	});

	it("every reader gets the whole problem as text; without parts it is the statement, untouched", () => {
		assert.equal(fullStatementOf(pose), "Three vectors.\n\n**a)** Find $k$.\n\n**b)** Write $v_3$.");
		assert.equal(fullStatementOf({ statement: "  Just this. " }), "  Just this. ");
		assert.equal(fullStatementOf(undefined), "");
	});

	it("a part is done by its own clean mark, on this problem only", () => {
		const messages = [...call("p0", "problem", pose), ...mark("m0", { part: "b", partDone: true }), ...call("p1", "problem", pose), ...mark("m1", { part: "a" }), ...mark("m2", { part: "a", partDone: true }), ...mark("m3", { part: "b", partDone: true }, true)];
		assert.deepEqual([...partsDoneOf(messages, "p1")], ["a"], "a refused call and an earlier problem do not count");
		assert.deepEqual([...partsDoneOf(messages, "nope")], []);
	});

	it("the active part: the learner's choice while it is open, else the first open one, else the last", () => {
		const list = problemPartsOf(pose);
		assert.equal(activePartOf(list, new Set(), null), "a");
		assert.equal(activePartOf(list, new Set(), "b"), "b");
		assert.equal(activePartOf(list, new Set(["b"]), "b"), "a");
		assert.equal(activePartOf(list, new Set(["a", "b"]), null), "b");
		assert.equal(activePartOf([], new Set(), null), null);
	});
});

describe("posing", () => {
	it("refuses parts written into the statement, bold or not, and odd parts", () => {
		assert.equal(hasPartLabels("x\na) one\nb) two"), true);
		assert.equal(hasPartLabels("x\n\n**a)** one\n\n**b)** two"), true);
		assert.equal(hasPartLabels("Take f(a) and g(b) as given."), false);
		assert.equal(partProblems({ statement: "x\na) one\nb) two" }).length, 1);
		assert.equal(partProblems(pose).length, 0);
		assert.equal(partProblems({ statement: "x", parts: [parts[0]] }).length, 1);
		assert.equal(partProblems({ statement: "x", parts: [parts[0], parts[0]] }).length, 1);
		assert.equal(partProblems({ statement: "x", parts: [parts[0], { label: "b", ask: " " }] }).length, 1);
	});

	it("Short has no parts, in the field or in the text", () => {
		assert.equal(shortStatementProblems(fullStatementOf(pose)).length, 1);
		assert.equal(shortStatementProblems("**a)** one\n\n**b)** two").length, 1);
	});

	it("the tool opens the gate with the parts, and a solve waits for all of them", async () => {
		const gate: PracticeGate = { problemActive: false };
		assert.equal(failed(await run(problemTool(gate), pose)), false);
		assert.deepEqual(gate.parts, ["a", "b"]);
		const marks = markWorkTool({ lineCount: () => 1, unreadSketch: () => null, parts: () => gate.parts!, onPartDone: (p) => { gate.partsDone!.add(p); return gate.parts!.filter((x) => !gate.partsDone!.has(x)); } });
		const solved = { outcome: "solved", verdict: "v", rung: null, missClass: null, retest: false };
		assert.match(text(await run(marks, { lines: [{ n: 1, text: "x", mark: "right" }], part: "a", partDone: true })), /still open: b/);
		assert.match(text(await run(concludeTool(gate), solved)), /part b is not done/);
		assert.equal(gate.problemActive, true);
		assert.match(text(await run(marks, { lines: [{ n: 1, text: "x", mark: "right" }], part: "b", partDone: true })), /Every part is done/);
		await run(concludeTool(gate), solved);
		assert.equal(gate.problemActive, false);
	});

	it("the learner may give up with parts open", async () => {
		const gate: PracticeGate = { problemActive: true, parts: ["a", "b"], partsDone: new Set() };
		await run(concludeTool(gate), { outcome: "taught", verdict: "v", rung: "R4", missClass: "structural", retest: true });
		assert.equal(gate.problemActive, false);
	});
});

describe("marking", () => {
	it("a part must exist, and partDone must name one", () => {
		assert.deepEqual(markedPartProblems({}, []), []);
		assert.deepEqual(markedPartProblems({ part: "B)", partDone: true }, ["a", "b"]), []);
		assert.equal(markedPartProblems({ partDone: true }, ["a", "b"]).length, 1);
		assert.equal(markedPartProblems({ part: "c" }, ["a", "b"]).length, 1);
		assert.equal(markedPartProblems({ part: "a" }, []).length, 1);
	});

	it("without parts the acknowledgement is what it was", async () => {
		assert.equal(text(await run(markWorkTool({ lineCount: () => 1, unreadSketch: () => null }), { lines: [{ n: 1, text: "x", mark: "right" }] })), MARK_WORK_ACK);
	});
});

describe("the check says its part", () => {
	const record = (input: unknown) => ({ id: "c", kind: "practice", messages: call("p1", "problem", input) }) as unknown as ChatRecord;
	it("travels, is told to the tutor and kept in the record; an unknown part is refused", () => {
		const input = parseChatInput({ type: "thinking", problemCallId: "p1", text: "k=4", confidence: 70, part: "b" });
		const marker = inputAppends(record(pose), input).at(-1) as unknown as { content: string; details: { part?: string } };
		assert.match(marker.content, /\[For part b\.\]/);
		assert.equal(marker.details.part, "b");
		assert.throws(() => inputAppends(record(pose), parseChatInput({ type: "thinking", problemCallId: "p1", text: "x", part: "c" })), /not a part/);
		assert.throws(() => inputAppends(record({ statement: "x" }), parseChatInput({ type: "thinking", problemCallId: "p1", text: "x", part: "a" })), /not a part/);
		assert.throws(() => parseChatInput({ type: "thinking", problemCallId: "p1", text: "x", part: "(a)" }), /label/);
		assert.doesNotMatch(newThinkingMessage("p1", "x").content as string, /For part/);
	});
});

describe("on the page", () => {
	it("all parts can be read; finished ones have a tick, the active one is marked, the rest can be picked", () => {
		const html = renderToStaticMarkup(<ProblemParts list={problemPartsOf({ parts: [...parts, { label: "c", ask: "Span?" }] })} done={new Set(["a"])} active="b" onPick={() => {}} />);
		assert.deepEqual([...html.matchAll(/data-state="(\w+)"/g)].map((m) => m[1]), ["done", "active", "open"]);
		assert.equal([...html.matchAll(/problem-part-pick/g)].length, 1);
		assert.match(html, /Span\?/);
		assert.equal(partsLabel("Problem", { list: [], done: new Set(), active: "b" }), "Problem · b");
		assert.equal(partsLabel("Problem"), "Problem");
	});

	it("the first check of each part is not a retry", () => {
		const sent = (part?: string) => ({ problemCallId: "p1", text: "x", ...(part ? { part } : {}) });
		assert.equal(checksOf([sent("a"), sent("b"), sent("c")]), 1);
		assert.equal(checksOf([sent("a"), sent("a"), sent("b")]), 2);
		assert.equal(checksOf([sent(), sent()]), 2);
	});

	it("the tutor's answer says which part it finished", () => {
		const reply = workReplyOf([
			{ role: "user", parts: [{ type: "data-practice-thinking", data: { problemCallId: "p1", text: "k=4" } }] },
			{ role: "assistant", parts: [{ type: "tool-mark_work", state: "output-available", input: { lines: [{ n: 1, text: "k=4", mark: "right" }], part: "a", partDone: true } }] },
		], "p1", false);
		assert.equal(reply?.partDone, "a");
	});
});
