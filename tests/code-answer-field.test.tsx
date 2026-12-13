import React, { act } from "react";
(globalThis as { React?: typeof React }).React = React;
import assert from "node:assert/strict";
import { test } from "node:test";
import { Value } from "typebox/value";
import { codeLanguageOf, fencedCodeAnswer } from "../components/code-answer-field.tsx";
import { explainInputBase } from "../src/core/question-core.ts";

// The recall code mode (owner, 2026-12-13): the answer is code, sent as a fenced block in its language.

test("the language is the tutor's, else the question's first fenced example, else plain text", () => {
	assert.equal(codeLanguageOf(" python ", "```js\nx\n```"), "python");
	assert.equal(codeLanguageOf(undefined, "Skriv funksjonen.\n\nEksempel:\n```python\ndata = []\n```"), "python");
	assert.equal(codeLanguageOf(undefined, "no example", "~~~sql\nselect 1\n~~~"), "sql");
	assert.equal(codeLanguageOf(undefined, "Explain recursion."), "");
});

test("the answer is a fenced block that keeps every space of the indentation", () => {
	const code = "def f(x):\n    if x:\n        return 1\n    return 0\n\n";
	assert.equal(fencedCodeAnswer(code, "python"), "```python\ndef f(x):\n    if x:\n        return 1\n    return 0\n```");
	assert.equal(fencedCodeAnswer("   \n", "python"), "", "an empty editor is an empty answer");
	assert.equal(fencedCodeAnswer("a\r\nb", ""), "```\na\nb\n```");
	assert.equal(fencedCodeAnswer("s = '```'", "python"), "````python\ns = '```'\n````", "the fence outgrows backticks in the code");
});

test("recall accepts an optional code language", () => {
	const base = { question: "Write it", correctAnswer: "def f(): ..." };
	assert.equal(Value.Check(explainInputBase, base), true);
	assert.equal(Value.Check(explainInputBase, { ...base, code: "python" }), true);
	assert.equal(Value.Check(explainInputBase, { ...base, code: 3 }), false);
});

test("a recall answer offers the Code toggle; a quiz does not", async () => {
	const { parseHTML } = await import("linkedom");
	const dom = parseHTML("<html><body></body></html>");
	Object.assign(globalThis, { window: dom.window, document: dom.document, Element: dom.window.Element, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
	const { createRoot } = await import("react-dom/client");
	const { QuestionDock } = await import("../components/question-dock.tsx");
	const host = document.createElement("div"); document.body.append(host);
	const root = createRoot(host);
	try {
		await act(async () => root.render(<QuestionDock toolName="recall" toolCallId="r1" input={{ question: "Skriv funksjonen `f`.", correctAnswer: "def f(): pass" }}
			expanded dictationClaim={false} onExpand={() => {}} onSubmit={() => {}} />));
		const toggle = host.querySelector<HTMLButtonElement>('[data-testid="answer-code-toggle"]');
		assert.ok(toggle, "recall offers the toggle");
		assert.equal(toggle.getAttribute("aria-pressed"), "false", "off unless the tutor marks the question as code");
		await act(async () => root.render(<QuestionDock toolName="quiz" toolCallId="q1" input={{ question: "Pick", options: [{ label: "A" }, { label: "B" }], correctAnswer: "A", explanation: "A" }}
			expanded dictationClaim={false} onExpand={() => {}} onSubmit={() => {}} />));
		assert.equal(host.querySelector('[data-testid="answer-code-toggle"]'), null);
	} finally { await act(async () => root.unmount()); host.remove(); }
});
