#!/usr/bin/env node
// `npm run dev:fake` (owner, 2026-12-18): the dev server with the scripted fake model
// (src/agent/fake-model/index.ts), so every UI state can be inspected without a provider key.
//
// - Its own scratch data folder, wiped and re-seeded on every launch (never ./data).
// - LH_FAKE_MODEL=1: every model call is the fake model; nothing reaches a provider.
// - Seeds settings (all three model slots on "Fake (dev)") and fixture sessions.
// - Binds 127.0.0.1 so `adb reverse tcp:3000 tcp:3000` reaches it (the Android app's dev mode).
//
// Keywords to send in a session: /long /tools /error /slow /question /quiz /problem /parts /plan /research /finish
// PORT=3100 puts it beside another dev server (a second one needs its own checkout: Next allows one per folder).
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
const NAMES = new Map(SKILLS.map(([name, statement], i) => [sk(i), { name, statement }]));
// a course session starts with the context card the app writes itself: it is what tells the page which course and mode it is
const contextCard = ({ mode, skillIds }, at) => ({ id: `ctx${++seq}`, role: "custom", customType: "graph-context", content: "Fake session context.", display: true, timestamp: at,
	details: { propositions: [], chains: [], course: { title: "Fake course", mode, skills: skillIds.map((id) => ({ id, name: id, statement: "", ...NAMES.get(id) })) } } });
const writeChat = (id, title, at, extra) => fs.writeFileSync(path.join(dataDir, "chats", `${id}.json`), JSON.stringify({ id, title, createdAt: iso(at), updatedAt: iso(at), ...extra,
	...(extra.course ? { messages: [contextCard(extra.course, at), ...extra.messages] } : {}) }, null, "\t"));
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
	"", "```vectors3d id=vectors", 'vector v1 = (1, 1, 1)', "vector v2 = (2, 1, -1)", "plane span v1 v2", "vector v3 = (1, 2, k)", "slider k = 1 from -5 to 5", "```",
	"", "Use the definition (Linear algebra notes, p. 3).",
].join("\n");
const LONG_PARTS = [
	{ label: "a", ask: "Find the value of $k$ that makes the vectors linearly dependent." },
	{ label: "b", ask: "For that $k$, write $v_3$ as a combination of $v_1$ and $v_2$." },
	{ label: "c", ask: "What do the three vectors span then: a line, a plane or all of space?" },
];
// an open problem that takes several lines of calculation: what the problem page is for
writeChat("chat_fake_long_problem", "Linear independence", T - 3_600_000, {
	profile: "practice", kind: "practice", course: { courseId: "course_fake_linalg", mode: "practice", skillIds: [sk(6)] },
	messages: [user("lp1", "Give me a problem on linear independence."), ...step("problem", { statement: LONG_PROBLEM, parts: LONG_PARTS, sliderAnswer: [4], mode: "composition", modelSolution: "**a)** Row reduction gives a last row $(0,0,k-4)$, so $k=4$.\n\n**b)** $v_3=3v_1-v_2$.", skills: [sk(6)] }, T - 3_600_000)],
});

// the course's sources: real (tiny) PDFs, so page citations open and an old exam can be split into its tasks
const pdf = (pages) => {
	const esc = (s) => s.replace(/[\\()]/g, "\\$&");
	const objects = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] >>`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
	for (const lines of pages) {
		const stream = `BT /F1 13 Tf 60 770 Td 20 TL ${lines.map((l) => `(${esc(l)}) Tj T*`).join(" ")} ET`;
		objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objects.length + 2} 0 R >>`, `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
	}
	let out = "%PDF-1.4\n";
	const at = objects.map((body, i) => {
		const from = out.length;
		out += `${i + 1} 0 obj\n${body}\nendobj\n`;
		return from;
	});
	return `${out}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${out.length}\n%%EOF`;
};
const SOURCES = [
	["mat_fakenotes", "Linear algebra notes.pdf", [["1  Row reduction", "", "Every matrix can be brought to reduced row echelon form", "with the three row operations."], ["2  Span", "", "The span of v1, ..., vn is every combination", "c1 v1 + ... + cn vn."], ["3  Linear independence", "", "Definition 3.1. v1, ..., vn are linearly independent when", "c1 v1 + ... + cn vn = 0 only for c1 = ... = cn = 0."], ["4  Basis and dimension", "", "A basis is an independent set that spans the space."]]],
	["mat_fakeexam", "Exam 2025.pdf", [["Linear Algebra, final exam 2025", "Time: 4 hours. 40 points in all.", "", "Problem 1 (10 points)", "a) Solve x + 2y = 5, 3x - y = 1.  (4 p)", "b) Invert the matrix A = [1 2; 3 4].  (6 p)", "", "Problem 2 (10 points)", "Are (1,1,1), (2,1,-1), (1,2,4) linearly independent?"], ["Problem 3 (20 points)", "a) Find the eigenvalues of B = [2 1; 1 2].  (8 p)", "b) Diagonalize B.  (12 p)"]]],
	["mat_fakesolution", "Exam 2025 solution.pdf", [["Solution, final exam 2025", "", "1a) x = 1, y = 2.", "1b) A^-1 = [-2 1; 1.5 -0.5].", "2) No: v3 = 3 v1 - v2."], ["3a) 1 and 3.", "3b) P = [1 1; -1 1], D = diag(1, 3)."]]],
];
for (const [id, , pages] of SOURCES) {
	const dir = path.join(dataDir, "materials", "course_fake_linalg", id);
	fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(path.join(dir, "source.pdf"), pdf(pages), "latin1");
}
fs.writeFileSync(path.join(dataDir, "materials", "course_fake_linalg", "index.json"), JSON.stringify(SOURCES.map(([id, name, pages]) => ({
	id, kind: "pdf", name, file: "source.pdf", mimeType: "application/pdf", bytes: 2000, pages: pages.length, addedAt: iso(T - 20 * DAY), status: "ready", profile: `## Scope and targets\n${name}\n\n## Contents\n${pages.map((p, i) => `- p. ${i + 1}: ${p[0]}`).join("\n")}`,
})), null, "\t"));
writeChat("chat_fake_sources", "Linear independence", T - 2 * 3_600_000, {
	course: { courseId: "course_fake_linalg", mode: "learn", skillIds: [sk(6)] },
	messages: [user("so1", "What does it mean that vectors are independent?"), assistant("so2", [{ type: "text", text: "No vector can be written with the others. The only combination that gives zero is the one with every coefficient zero (Linear algebra notes, p. 3).\n\nIt came up on last year's exam (Exam 2025.pdf, p. 1), and the reason a basis needs it is on the next page (notes, p. 4). A book you have not added stays plain text (Lay, p. 56).\n\n- **Span**: everything the vectors reach (Linear algebra notes.pdf, pp. 2–3)." }])],
});

// a graded problem whose solution a second model doubts: for the check's note and "I disagree with this grade"
{
	const [ask, posed] = step("problem", { statement: "Find the determinant of $\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}$.", mode: "recall", modelSolution: "$\\det = 1\\cdot 4-2\\cdot 3=2$", skills: [sk(3)] }, T - 5 * 3_600_000);
	const [end, concluded] = step("conclude", { outcome: "solvedWithHints", verdict: "Right in the end.", rung: "R1", missClass: null, retest: false }, T - 5 * 3_600_000 + 1);
	writeChat("chat_fake_graded", "Determinants", T - 5 * 3_600_000, {
		profile: "practice", kind: "practice", course: { courseId: "course_fake_linalg", mode: "practice", skillIds: [sk(3)] },
		messages: [user("gr1", "Give me a problem on determinants."), ask, posed, end, { ...concluded, details: { grades: [{ skill: sk(3), grade: "hard" }], solutionCheck: { by: "model", agrees: false, note: "The first solution says 2, the second $-2$." } } }, assistant("gr2", [{ type: "text", text: "You multiplied the right pairs. Watch the order of the subtraction." }])],
	});
}

// finished sessions, for their endings (a practice run also finishes live: open it and press Finish session)
writeChat("chat_fake_finished_lesson", "Matrix inverse", T - 14 * DAY, {
	course: { courseId: "course_fake_linalg", mode: "learn", skillIds: [sk(4)] },
	messages: [user("fl1", "Teach me the matrix inverse."), assistant("fl2", [{ type: "text", text: "We built the inverse from elementary matrices." }]),
		...step("finish_lesson", { summary: "Inverted two matrices and spotted the singular one. **Practice:** signs in the last row." }, T - 14 * DAY + 5000)],
});
writeChat("chat_fake_placement", "Placement test", T - 40 * DAY, {
	course: { courseId: "course_fake_linalg", mode: "placement", skillIds: SKILLS.map((_, i) => sk(i)) },
	messages: [user("pt1", "Place me in this course."), ...[[2, true], [6, false]].flatMap(([i, right]) => {
		const [ask, answer] = step("probe", { question: `Something on ${SKILLS[i][0].toLowerCase()}?`, skill: sk(i) }, T - 40 * DAY);
		return [ask, { ...answer, details: { kind: "quiz", correct: right, confidence: 90, answers: [], questionText: `Something on ${SKILLS[i][0].toLowerCase()}?`, placementGrade: { skill: sk(i), grade: right ? "easy" : "again" } } }];
	}), ...step("finish_session", { summary: "Row reduction is solid. Independence is where to start." }, T - 40 * DAY + 5000)],
});

// a large course for the map: 60 skills in 8 units, each unit a small tree that leans on the one before
const AREAS = ["Numbers and algebra", "Functions", "Limits", "Derivatives", "Using derivatives", "Integrals", "Series", "Differential equations"];
const big = (i) => `sk_big${String(i).padStart(2, "0")}`;
const bigUnits = AREAS.map((label, u) => ({ label, skillIds: Array.from({ length: u % 2 ? 7 : 8 }, (_, i) => big(AREAS.slice(0, u).reduce((n, _a, k) => n + (k % 2 ? 7 : 8), 0) + i)) }));
fs.appendFileSync(path.join(dataDir, "graph", "skills.jsonl"), bigUnits.flatMap((unit, u) => unit.skillIds.map((id, i) =>
	JSON.stringify({ id, name: `${["Idea of", "Basic rules for", "Computing with", "Graphs and", "Special cases of", "Proving facts on", "Applying", "Mixed problems on"][i]} ${unit.label.toLowerCase()}`, statement: `Work with ${unit.label.toLowerCase()}, part ${i + 1}`,
		requires: i === 0 ? (u ? [bigUnits[u - 1].skillIds[1]] : []) : [unit.skillIds[Math.floor((i - 1) / 2)], ...(i === 6 && u > 1 ? [bigUnits[u - 2].skillIds[2]] : [])], restsOn: [], createdAt: iso(T - 30 * DAY) }))).join("\n") + "\n");
writeCourse("course_fake_calc", "Calculus, the whole year", bigUnits.flatMap((u) => u.skillIds), { learningPath: { mode: "path", pinned: [], updatedAt: iso(T), tracks: bigUnits } });
for (const [i, ago, rounds, gap] of [[0, 28, 4, 7], [1, 25, 3, 6], [2, 20, 1, 1], [3, 12, 2, 5], [8, 6, 1, 1]]) {
	const at = T - ago * DAY;
	writeChat(`chat_fake_big_${i}`, `Calculus practice ${i + 1}`, at + (rounds - 1) * gap * DAY, {
		profile: "practice", kind: "practice", course: { courseId: "course_fake_calc", mode: "practice", skillIds: [big(i)] },
		messages: Array.from({ length: rounds }).flatMap((_, r) => [
			...step("problem", { statement: "Work it through.", mode: "recall", modelSolution: "See the notes.", skills: [big(i)] }, at + r * gap * DAY),
			...step("conclude", { outcome: "solved", verdict: "Clean work.", rung: null, missClass: null, retest: false }, at + r * gap * DAY + 1),
		]),
	});
}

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
console.log("Keywords: /long /tools /error /slow /question /quiz /problem /parts /plan /research /finish");
const child = spawn("npx", ["next", "dev", "-H", "127.0.0.1"], { cwd: root, env, stdio: "inherit", shell: process.platform === "win32" });
child.on("exit", (code) => process.exit(code ?? 0));
