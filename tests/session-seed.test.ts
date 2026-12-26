import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSessionSeed, serializeSessionSeed } from "../components/session-seed";

type Seed = Parameters<typeof serializeSessionSeed>[0];

test("a chat page seed decodes to the same values as a GET JSON read", () => {
	const messages = [
		// An unpaired surrogate, "$"-prefixed text and an absent field: the cases where React's own encoding and JSON differ.
		{ role: "toolResult", id: "m_1", toolCallId: "t", toolName: "read", content: [{ type: "text", text: `$undefined \ud83d ${"x".repeat(2048)}` }], details: undefined, isError: false, timestamp: 1 },
		{ role: "user", id: "m_2", content: "$D2026-12-27", timestamp: 2 },
	] as unknown as Seed["messages"];
	const seed = { messages, jobs: [], modelDisplay: undefined } as unknown as Seed;
	const decoded = parseSessionSeed(serializeSessionSeed(seed));
	assert.deepEqual(decoded.messages, JSON.parse(JSON.stringify(messages)));
	assert.equal(JSON.stringify(decoded.messages), JSON.stringify(messages));
	assert.equal("details" in decoded.messages[0]!, false);
});
