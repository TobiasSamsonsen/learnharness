#!/usr/bin/env node
// `npm run dev:fake` (owner, 2026-12-18): the dev server with the scripted fake model
// (src/agent/fake-model/index.ts), so every UI state can be inspected without a provider key.
//
// - Its own scratch data folder, wiped and re-seeded on every launch (never ./data).
// - LH_FAKE_MODEL=1: every model call is the fake model; nothing reaches a provider.
// - Seeds settings (all three model slots on "Fake (dev)") and fixture sessions.
// - Binds 127.0.0.1 so `adb reverse tcp:3000 tcp:3000` reaches it (the Android app's dev mode).
//
// Keywords to send in a session: /long /tools /error /slow /question /quiz /problem /plan /research
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

// The on-disk casing: a cwd whose case differs from the real folder (C:\...\documents vs Documents) sends
// `next dev` on Windows into an endless full-reload loop.
const root = fs.realpathSync.native(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
const dataDir = path.join(os.tmpdir(), "learnharness-dev-fake");

fs.rmSync(dataDir, { recursive: true, force: true });
fs.mkdirSync(path.join(dataDir, "chats"), { recursive: true });

const fake = { provider: "openrouter", id: "fake-dev" };
fs.writeFileSync(path.join(dataDir, "settings.json"), JSON.stringify({ models: { strong: { model: fake }, cheap: { model: fake }, vision: { model: fake } } }, null, "\t"));

const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
const assistant = (id, content, extra = {}) => ({ id, role: "assistant", api: "faux", provider: "faux", model: "fake-dev", stopReason: "stop", timestamp: 2, usage, content, ...extra });
const user = (id, text) => ({ id, role: "user", timestamp: 1, content: text });
const now = new Date().toISOString();
const chat = (id, title, messages) => ({ id, title, createdAt: now, updatedAt: now, messages });

const longUrl = "https://example.com/a/very/long/path/that/never/breaks/naturally/" + "a".repeat(80);
const fixtures = [
	chat("chat_fake_wide", "Fixture: wide content with a deliberately very long session title that should not crowd the header", [
		user("u1", `A long link ${longUrl} and a path C:\\Users\\someone\\Documents\\deeply\\nested\\folder\\structure\\file_with_a_long_name.txt`),
		assistant("a1", [{ type: "text", text: [
			"A wide code block:", "", "```ts",
			"const aVeryLongVariableNameThatKeepsGoing = someFunctionWithAnEvenLongerName(argumentNumberOne, argumentNumberTwo, argumentNumberThree);",
			"```", "", "| Column one | Column two | Column three | Column four | Column five | Column six | Column seven |", "|---|---|---|---|---|---|---|",
			"| alpha value | beta value | gamma value | delta value | epsilon value | zeta value | eta value |", "",
			"$$\\sum_{k=1}^{n} \\frac{a_k b_k c_k d_k e_k f_k}{\\sqrt{x_1^2 + x_2^2 + x_3^2 + x_4^2 + x_5^2}} = \\int_0^\\infty e^{-t^2} \\, dt$$",
		].join("\n") }]),
	]),
	chat("chat_fake_error", "Fixture: failed turn", [
		user("u1", "Explain recursion."),
		assistant("a1", [], { stopReason: "error", errorMessage: JSON.stringify({ error: { message: `model_not_found_${"a".repeat(120)}: a deliberately long fixture error` } }) }),
	]),
];
for (const record of fixtures) fs.writeFileSync(path.join(dataDir, "chats", `${record.id}.json`), JSON.stringify(record, null, "\t"));

const env = {
	...process.env,
	LH_FAKE_MODEL: "1",
	LH_DATA_DIR: dataDir,
	LH_AUTH_FILE: path.join(dataDir, "auth.json"),
	LH_SYNC: "0",
	// The key gate reads env; the fake model never sends it anywhere.
	OPENROUTER_API_KEY: "fake-dev-not-a-key",
};
delete env.NODE_ENV;

console.log(`dev:fake data folder: ${dataDir}`);
console.log("Keywords: /long /tools /error /slow /question /quiz /problem /plan /research");
const child = spawn("npx", ["next", "dev", "-H", "127.0.0.1"], { cwd: root, env, stdio: "inherit", shell: process.platform === "win32" });
child.on("exit", (code) => process.exit(code ?? 0));
