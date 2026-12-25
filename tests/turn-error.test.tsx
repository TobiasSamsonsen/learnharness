import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { turnErrorDisplay } from "../src/core/grade-failure.ts";
import { TurnErrorText } from "../components/turn-error.tsx";

const GOOGLE_402 = `{"error":{"message":"{\n \\"error\\": {\n \\"code\\": 402,\n \\"message\\": \\"Your prepayment credits are depleted.\\"\n }\n}"}}`;

describe("the chat banner's failure text (owner, 2026-11-13)", () => {
	it("names a recognised cause and keeps the provider's words as the detail", () => {
		const shown = turnErrorDisplay(GOOGLE_402);
		assert.equal(shown.phrase, "out of credit");
		assert.match(shown.detail, /prepayment credits are depleted/);
		assert.equal(turnErrorDisplay('{"code": 429, "message": "You exceeded your current quota"}').phrase, "quota or rate limit reached");
		assert.equal(turnErrorDisplay("503 This model is currently experiencing high demand").phrase, "provider unavailable");
		assert.equal(turnErrorDisplay("401 Unauthorized").phrase, "API key rejected");
	});

	it("knows a used-up plan, and says when it resets when the provider does (2026-12-25)", () => {
		const session = "Claude Code ended the turn without a reply: You've hit your session limit · resets 9:30pm (Europe/Oslo)";
		assert.deepEqual(turnErrorDisplay(session), { phrase: "plan limit reached", detail: session, resets: "9:30pm (Europe/Oslo)" });
		for (const message of ["You've hit your limit", "You've hit your 5-hour limit · resets 7:10pm (UTC)", "You've hit your weekly limit", "Claude usage limit reached", "ChatGPT plan usage limit reached. Manage usage at x."])
			assert.equal(turnErrorDisplay(message).phrase, "plan limit reached", message);
		assert.equal(turnErrorDisplay("Claude usage limit reached").resets, undefined);
		assert.match(renderToStaticMarkup(<TurnErrorText message={session} />), /limit is used up\. It resets 9:30pm \(Europe\/Oslo\)\. Your work is kept/);
		assert.match(renderToStaticMarkup(<TurnErrorText message="Claude usage limit reached" />), /limit is used up for now\./);
	});

	it("leaves an unrecognised failure as it is", () => {
		assert.equal(turnErrorDisplay("The turn crashed: boom").phrase, null);
		assert.equal(turnErrorDisplay("").phrase, null);
	});

	it("renders the phrase with the details folded, or the raw text for an unknown failure", () => {
		const known = renderToStaticMarkup(<TurnErrorText message={GOOGLE_402} />);
		assert.match(known, /the model provider reports out of credit\./);
		assert.match(known, /<details[\s\S]*prepayment credits are depleted/);
		const unknown = renderToStaticMarkup(<TurnErrorText message="The turn crashed: boom" />);
		assert.match(unknown, /Something went wrong: The turn crashed: boom/);
		assert.ok(!unknown.includes("<details"));
	});
});
