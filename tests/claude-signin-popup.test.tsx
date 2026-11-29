import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { ClaudeSigninBody, LOGIN_LINES, NOT_SIGNED_IN } from "../components/claude-signin-popup.tsx";
import { ClaudeCodeError } from "../src/agent/claude-code/constants.ts";
import { addLiveProcess, killLiveProcesses } from "../src/agent/claude-code/live-processes.ts";

describe("the Claude sign-in popup (owner, 2026-11-29)", () => {
	it("offers Sign in again when the shell can open its sign-in screen", () => {
		const html = renderToStaticMarkup(<ClaudeSigninBody canSignIn onSignIn={() => {}} onLater={() => {}} />);
		assert.match(html, /Claude sign-in expired/);
		assert.match(html, /Sign in again to continue\./);
		assert.match(html, /Sign in again</);
		assert.match(html, />Later</);
	});

	it("on an older app says to close and reopen it, with no Sign in button", () => {
		const html = renderToStaticMarkup(<ClaudeSigninBody canSignIn={false} onSignIn={() => {}} onLater={() => {}} />);
		assert.match(html, /Close Learning Harness fully and reopen it to sign in\./);
		assert.doesNotMatch(html, /claude-signin-start/);
	});

	it("keys off the provider's own not-signed-in message and the shell's lines (LoginWire.kt)", () => {
		assert.equal(NOT_SIGNED_IN, ClaudeCodeError.NotSignedIn);
		assert.deepEqual(LOGIN_LINES, { probe: "login probe", check: "login check", start: "login start", ready: "login ready", expired: "login expired", done: "login done" });
	});
});

describe("killLiveProcesses", () => {
	it("ends every kept CLI process (they hold the old login)", () => {
		let killed = 0;
		const owner = Symbol("test");
		for (const sessionId of ["a", "b"]) addLiveProcess({ owner, sessionId, toolCallIds: [], kill: () => { killed++; } });
		assert.equal(killLiveProcesses(), 2);
		assert.equal(killed, 2);
		assert.equal(killLiveProcesses(), 0);
	});
});
