import assert from "node:assert/strict";
import { test } from "node:test";
import type { LhViewMessage } from "../src/core";
import { rowsOnShow } from "../components/transcript-rows";

const step = { type: "step-start" };
const failed = { type: "tool-quiz", state: "output-error", errorText: "Bad options" };
const text = (value: string) => ({ type: "text", text: value });
const rows = (...parts: object[]) => [
	{ id: "you", role: "user", parts: [text("Teach me")] },
	{ id: "tutor", role: "assistant", parts },
	{ id: "later", role: "user", parts: [text("Next")] },
] as unknown as LhViewMessage[];

test("a retried step is blanked and every position is kept", () => {
	const messages = rows(step, failed, step, text("The lesson"));
	const shown = rowsOnShow(messages, null);
	assert.deepEqual(shown[1]!.parts.map(part => part.type), ["step-start", "step-start", "step-start", "text"]);
	assert.equal(shown[1]!.parts[3], messages[1]!.parts[3], "a shown part stays the same object, so its row can be found");
	assert.equal(shown[0], messages[0]);
});

test("a question waiting after a retry stays", () => {
	const waiting = { type: "tool-quiz", state: "input-available", input: { question: "Why?" } };
	const messages = rows(step, failed, step, waiting);
	assert.equal(rowsOnShow(messages, null)[1]!.parts[3], messages[1]!.parts[3]);
});

test("nothing comes after a result still on show in the dock", () => {
	const answered = { type: "tool-quiz", state: "output-available", output: { questionText: "Why?" } };
	const messages = rows(step, answered, text("The explanation"));
	const shown = rowsOnShow(messages, { m: 1, p: 1 });
	assert.equal(shown.length, 2);
	assert.deepEqual(shown[1]!.parts.map(part => part.type), ["step-start", "tool-quiz"]);
	assert.equal(rowsOnShow(messages, null)[1], messages[1]);
});
