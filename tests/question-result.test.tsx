import React, { act } from "react";
(globalThis as { React?: typeof React }).React = React;
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { escAbortTarget } from "../components/chat.tsx";
import { InteractionLayersProvider } from "../components/interaction-layers.tsx";
import { heldAt, holdsResult, QuestionResult } from "../components/question-result.tsx";
import { confidenceWord, type QuestionAnswerData } from "../src/core/index.ts";

// THE RESULT IN PLACE (owner, 2026-12-22, E1): the answered question stays in the dock with right and wrong, the explanation
// and Continue, and everything after it stays out of sight.

const dom = parseHTML("<html><body></body></html>");
Object.assign(globalThis, { window: dom.window, document: dom.document, Element: dom.window.Element,
	HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });

const input = { question: "Which planet is closest to the sun?", options: [{ label: "Venus" }, { label: "Mercury" }], correctAnswer: "Mercury", explanation: "Mercury is the innermost planet." };
const answer = (extra: Partial<QuestionAnswerData> = {}): QuestionAnswerData => ({
	kind: "quiz", tool: "quiz", questionText: input.question,
	options: [{ label: "Venus", value: "Venus", index: 1 }, { label: "Mercury", value: "Mercury", index: 2 }],
	answers: [{ label: "Venus", value: "Venus", index: 1 }], correctIndices: [2], correct: false, explanation: input.explanation, ...extra,
} as unknown as QuestionAnswerData);

let host: HTMLElement;
let root: Root;
let continued = 0;
async function show(data: QuestionAnswerData, expanded = true) {
	continued = 0;
	host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
	await act(async () => root.render(<InteractionLayersProvider><QuestionResult held={{ key: "k", toolCallId: "q1", messageId: "m1", input, answer: data }} expanded={expanded} onExpand={() => {}} onContinue={() => { continued++; }} /></InteractionLayersProvider>));
}
afterEach(async () => { if (root) await act(async () => root.unmount()); host?.remove(); });
const el = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);

test("a wrong answer: both marks, the explanation open, and Continue", async () => {
	await show(answer());
	assert.equal(el("question-result")!.dataset.verdict, "wrong");
	assert.deepEqual([...host.querySelectorAll("[data-mark]")].map((n) => n.getAttribute("data-mark")).sort(), ["check", "x"]);
	assert.match(el("question-result-why")!.textContent ?? "", /innermost planet/);
	await act(async () => el("question-continue")!.click());
	assert.equal(continued, 1);
});

test("I don't know is not called wrong; folded, Continue is still there", async () => {
	await show(answer({ answers: [], dontKnow: true }));
	assert.equal(el("question-result")!.dataset.verdict, "neutral");
	await act(async () => root.unmount());
	await show(answer({ correct: true, answers: [{ label: "Mercury", value: "Mercury", index: 2 }] }), false);
	assert.ok(el("question-result-bar"));
	assert.ok(el("question-continue"));
});

test("the Enter that sent the answer does not press Continue as well", async () => {
	await show(answer());
	await act(async () => { document.body.dispatchEvent(Object.assign(new dom.window.Event("keydown", { bubbles: true, cancelable: true }), { key: "Enter" })); });
	assert.equal(continued, 0);
});

test("only graded multiple choice holds; nothing holds while its answer is not in the conversation", () => {
	assert.equal(holdsResult(answer()), true);
	assert.equal(holdsResult(answer({ dismissed: true })), false);
	assert.equal(holdsResult({ kind: "explain", options: undefined } as never), false);
	assert.equal(holdsResult({ kind: "ask", options: [{}] } as never), false);
	const part = (state: string) => [{ parts: [{}] }, { parts: [{}, { toolCallId: "q1", sourceMessageId: "m1", state, output: answer() }, {}] }, { parts: [{}] }];
	assert.deepEqual(heldAt(part("output-available"), "q1", "m1"), { m: 1, p: 1 });
	assert.equal(heldAt(part("input-available"), "q1", "m1"), null, "a refused send: the question is back");
	assert.equal(heldAt(part("output-available"), null, null), null);
});

test("Escape on a result is Continue, never a stop of the reply behind it", () => {
	const base = { abortAsk: false, mermaidFocus: false, planOpen: false, setupOpen: false, pending: true, problem: false, busy: true };
	assert.equal(escAbortTarget({ ...base, held: true }), "result");
	assert.equal(escAbortTarget({ ...base, held: true, mermaidFocus: true }), "mermaid");
	assert.equal(escAbortTarget(base), "question");
});

test("how sure, in the button's word", () => {
	assert.deepEqual([30, 35, 50, 60, 70, 90, 95, 100].map(confidenceWord), ["Guess", "Guess", "Unsure", "Unsure", "Likely", "Sure", "Sure", "Certain"]);
});
