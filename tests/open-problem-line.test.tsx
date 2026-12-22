import React from "react";
(globalThis as { React?: typeof React }).React = React;
import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { OpenProblemContext, ProblemCard } from "../components/practice-cards.tsx";

const part = { type: "tool-problem", state: "input-available", toolCallId: "p1", input: { statement: "Find $k$.\n\n$$x=1$$\n\nThen check it." } };
const card = (open: string | null) => renderToStaticMarkup(<OpenProblemContext.Provider value={open}><ProblemCard part={part} /></OpenProblemContext.Provider>);

test("the problem being worked on is one line in the conversation; every other one is its whole statement (owner, 2026-12-22)", () => {
	assert.match(card("p1"), /data-testid="problem-line"[^>]*aria-expanded="false"|aria-expanded="false"[^>]*data-testid="problem-line"/);
	assert.doesNotMatch(card("p1"), /data-testid="problem-card"/);
	for (const other of [null, "p2"]) {
		assert.match(card(other), /data-testid="problem-card"/);
		assert.match(card(other), /Then check it/);
	}
});
