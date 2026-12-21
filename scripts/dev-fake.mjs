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

// A seeded course (UI overhaul, 2026-12-22): a path with learned, due, next and untouched skills, one unfinished lesson and
// an exam date, so Today, the course pages and the session list show something real. Practice history is what moves a
// skill's understanding, so it is written as finished practice sessions.
const DAY = 86_400_000;
const T = Date.now();
const iso = (t) => new Date(t).toISOString();
const SKILLS = [
	["Vectors in the plane and in space", "Add, scale and interpret vectors geometrically"],
	["Linear combinations", "Decide whether a vector is in the span of a set"],
	["Gaussian elimination", "Solve a linear system by row reduction"],
	["Matrix multiplication", "Multiply matrices and explain the product as a composition"],
	["Matrix inverse", "Find an inverse and decide when none exists"],
	["Subspaces", "Check whether a set is a subspace"],
	["Linear independence", "Test a set of vectors for independence"],
	["Basis and dimension", "Find a basis and state the dimension"],
	["Rank and nullity", "Apply the rank-nullity theorem"],
	["Eigenvalues", "Find eigenvalues from the characteristic polynomial"],
	["Eigenvectors", "Find the eigenspace for each eigenvalue"],
	["Diagonalization", "Diagonalize a matrix or show it is impossible"],
];
const sk = (i) => `sk_fake${String(i).padStart(2, "0")}`;
fs.mkdirSync(path.join(dataDir, "graph"), { recursive: true });
fs.mkdirSync(path.join(dataDir, "courses"), { recursive: true });
fs.writeFileSync(path.join(dataDir, "graph", "skills.jsonl"), SKILLS.map(([name, statement], i) =>
	JSON.stringify({ id: sk(i), name, statement, requires: i ? [sk(i - 1)] : [], restsOn: [], createdAt: iso(T - 30 * DAY) })).join("\n") + "\n");
const writeCourse = (id, title, skills, extra) => fs.writeFileSync(path.join(dataDir, "courses", `${id}.json`), JSON.stringify({
	id, title, createdAt: iso(T - 30 * DAY), updatedAt: iso(T), status: "active", skills, onboardingCompleted: true, version: 1, ...extra,
}, null, "\t"));
writeCourse("course_fake_linalg", "Linear Algebra", SKILLS.map((_, i) => sk(i)), {
	examDate: iso(T + 24 * DAY).slice(0, 10),
	learningPath: { mode: "path", pinned: [], updatedAt: iso(T), tracks: [
		{ label: "Systems and matrices", skillIds: [0, 1, 2, 3, 4].map(sk) },
		{ label: "Vector spaces", skillIds: [5, 6, 7, 8].map(sk) },
		{ label: "Eigentheory", skillIds: [9, 10, 11].map(sk) },
	] },
});
writeCourse("course_fake_chem", "Organic Chemistry", [], { status: "new", onboardingCompleted: false });
let seq = 0;
const step = (name, args, at) => {
	const id = `call_seed_${++seq}`;
	return [
		assistant(`s${++seq}`, [{ type: "toolCall", id, name, arguments: args }], { stopReason: "toolUse", timestamp: at }),
		{ id: `s${++seq}`, role: "toolResult", toolCallId: id, toolName: name, content: [{ type: "text", text: "ok" }], isError: false, timestamp: at },
	];
};
const writeChat = (id, title, at, extra) => fs.writeFileSync(path.join(dataDir, "chats", `${id}.json`), JSON.stringify({ id, title, createdAt: iso(at), updatedAt: iso(at), ...extra }, null, "\t"));
// [skill, first day ago, rounds, days between]: rounds spaced out build a longer memory
for (const [i, ago, rounds, gap] of [[0, 28, 4, 7], [1, 26, 3, 3], [2, 24, 4, 6], [3, 18, 3, 6], [4, 14, 1, 1], [5, 6, 2, 5]]) {
	const at = T - ago * DAY;
	writeChat(`chat_fake_done_${i}`, SKILLS[i][0], at + (rounds - 1) * gap * DAY, {
		profile: "practice", kind: "practice", course: { courseId: "course_fake_linalg", mode: "practice", skillIds: [sk(i)] },
		messages: Array.from({ length: rounds }).flatMap((_, r) => [
			...step("problem", { statement: `Work through: ${SKILLS[i][1].toLowerCase()}.`, mode: "recall", modelSolution: "See the notes.", skills: [sk(i)] }, at + r * gap * DAY),
			...step("conclude", { outcome: "solved", verdict: "Clean work.", rung: null, missClass: null, retest: false }, at + r * gap * DAY + 1),
		]),
	});
}
const LONG_PROBLEM = [
	"Three vectors in space, where $k$ is an unknown number:",
	"", "$$v_1=\\begin{pmatrix}1\\\\1\\\\1\\end{pmatrix},\\quad v_2=\\begin{pmatrix}2\\\\1\\\\-1\\end{pmatrix},\\quad v_3=\\begin{pmatrix}1\\\\2\\\\k\\end{pmatrix}$$",
	"", "**a)** Find the value of $k$ that makes the vectors linearly dependent.", "", "**b)** For that $k$, write $v_3$ as a combination of $v_1$ and $v_2$.",
].join("\n");
// an open problem that takes several lines of calculation: what the problem page is for
writeChat("chat_fake_long_problem", "Linear independence", T - 3_600_000, {
	profile: "practice", kind: "practice", course: { courseId: "course_fake_linalg", mode: "practice", skillIds: [sk(6)] },
	messages: [user("lp1", "Give me a problem on linear independence."), ...step("problem", { statement: LONG_PROBLEM, mode: "composition", modelSolution: "**a)** Row reduction gives a last row $(0,0,k-4)$, so $k=4$.\n\n**b)** $v_3=3v_1-v_2$.", skills: [sk(6)] }, T - 3_600_000)],
});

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
