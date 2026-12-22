import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { marksByRow } from "../components/workspace/work-lines.tsx";
import { deviceLayoutOf } from "../components/workspace/use-device-layout.ts";
import { catalogRetryDelay } from "../components/model-catalog.ts";
import { fitScale } from "../components/workspace/fit-math.tsx";
import { solutionTitle } from "../components/workspace/solution-screen.tsx";
import { solvedProblemOf, workReplyOf } from "../components/workspace/work-reply.ts";

const sentPart = (text: string, problemCallId = "p1") => ({ type: "data-practice-thinking", data: { problemCallId, text } });
const pose = { role: "assistant", parts: [{ type: "tool-problem", toolCallId: "p1", state: "output-available", input: { statement: "Find k." } }] };
const marks = (mark: string) => ({ type: "tool-mark_work", state: "output-available", input: { lines: [{ n: 1, text: "a", mark }] } });

describe("the marks on typed lines", () => {
	it("a line keeps its mark only while it reads as it did when it was sent; blank lines do not count", () => {
		const held = marksByRow(["a", "", "b2"], "a\nb", [{ n: 1, text: "a", mark: "right" }, { n: 2, text: "b", mark: "slip" }]);
		assert.deepEqual([...held.keys()], [0]);
	});
});

describe("which page a screen gets", () => {
	it("narrow is a phone, touched is a tablet, the rest a computer", () => {
		assert.equal(deviceLayoutOf(412, true), "phone");
		assert.equal(deviceLayoutOf(1280, true), "tablet");
		assert.equal(deviceLayoutOf(1280, false), "computer");
	});
});

describe("the tutor's answer to the newest check", () => {
	it("is what came after it: the words and the marks, not those of the check before", () => {
		const messages = [pose, { role: "user", parts: [sentPart("a")] }, { role: "assistant", parts: [{ type: "text", text: "Old." }, marks("slip")] }, { role: "user", parts: [sentPart("a2")] }];
		assert.equal(workReplyOf([pose], "p1", false), null);
		assert.deepEqual(workReplyOf(messages, "p1", true), { busy: true, text: "", marks: null, sent: "a2", sentInk: false });
		const after = workReplyOf([...messages, { role: "assistant", parts: [{ type: "text", text: "Good." }, marks("right")] }], "p1", false);
		assert.equal(after?.text, "Good.");
		assert.equal(after?.marks?.[0]?.mark, "right");
	});

	it("the last screen gets every check and the statement; a dismissed problem has none", () => {
		const end = (outcome: string) => ({ role: "assistant", parts: [{ type: "tool-conclude", toolCallId: "c1", state: "output-available", input: { outcome } }] });
		const sent = { role: "user", parts: [sentPart("a")] };
		assert.equal(solvedProblemOf([pose, sent], "p1"), null, "still open");
		const solved = solvedProblemOf([pose, sent, sent, end("solved")], "p1");
		assert.equal(solved?.work.length, 2);
		assert.equal(solved?.statement, "Find k.");
		assert.equal(solvedProblemOf([pose, sent, end("dismissed")], "p1"), null);
	});

	it("names the ending honestly", () => {
		assert.equal(solutionTitle("solved", 1), "Solved");
		assert.equal(solutionTitle("solved", 3), "Solved after 2 checks");
		assert.equal(solutionTitle("solvedWithHints", 1), "Solved with a hint");
	});
});

describe("a formula alone on its line", () => {
	it("gets smaller when that keeps it on one line, and keeps its size when it fits or is far too wide", () => {
		assert.equal(fitScale(300, 328), 1);
		assert.equal(fitScale(345, 328), 0.95);
		assert.equal(fitScale(600, 328), 1);
		assert.equal(fitScale(0, 328), 1);
	});
});

describe("the model list after a failed read", () => {
	it("is read again, less often each time, at least every half minute", () => {
		assert.deepEqual([1, 2, 3, 4, 5, 20].map(catalogRetryDelay), [2000, 4000, 8000, 16000, 30000, 30000]);
	});
});
