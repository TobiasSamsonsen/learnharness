/**
 * seed.mjs: a synthetic data folder for the performance benchmark (scripts/perf/bench.mjs). Never real data.
 * Deterministic (a seeded random), so two builds are always measured on the same bytes.
 *
 * Sizes stand for a learner after a couple of school years: 400 sessions, one of them very long, an 800-node graph,
 * a 60-skill course with 40 practice sessions.
 */
import * as fs from "node:fs";
import * as path from "node:path";

const DAY = 86_400_000;
export const LONG_CHAT = "chat_perf_long";
export const SHORT_CHAT = "chat_perf_short";
export const COURSE = "course_perf";

export function seed(dataDir, { chats = 400, nodes = 800, longTurns = 150, model } = {}) {
	let s = 42;
	const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
	const pick = (list) => list[Math.floor(rnd() * list.length)];
	const T = Date.now() - 3_600_000;
	const iso = (t) => new Date(t).toISOString();
	const write = (rel, value) => {
		const file = path.join(dataDir, rel);
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, "\t"));
	};
	const words = "vector space linear map basis kernel image rank matrix system solution equation limit function derivative integral series proof lemma definition field group order element sum product scalar plane line angle norm".split(" ");
	const sentence = (n = 14) => `${Array.from({ length: n }, () => pick(words)).join(" ")}.`.replace(/^./, (c) => c.toUpperCase());
	const usage = { input: 900, output: 300, cacheRead: 4000, cacheWrite: 0, totalTokens: 5200, cost: { input: 0.001, output: 0.002, cacheRead: 0, cacheWrite: 0, total: 0.003 } };
	const user = (id, text, timestamp) => ({ id, role: "user", timestamp, content: text });
	const assistant = (id, content, timestamp, stopReason = "stop") => ({ id, role: "assistant", api: "openai-completions", provider: "custom", model: "perf", stopReason, timestamp, usage, content });
	const answer = (i) => [
		`## Step ${i}: ${sentence(4)}`, "", sentence(24), "", `The map $f_{${i}}(x) = \\frac{x^${(i % 5) + 2}}{${i + 1}}$ has **rank** $r = ${i % 7}$ and *kernel* $\\ker f_{${i}}$. ${sentence(18)}`, "",
		`$$\\sum_{k=1}^{n} \\frac{a_k^{${i}}}{\\sqrt{x_1^2 + x_2^2}} = \\int_0^{${i + 1}} e^{-t^2}\\,dt$$`, "",
		`- ${sentence(9)}`, `- ${sentence(9)}`, `- ${sentence(9)}`, "",
		...(i % 3 === 0 ? ["```ts", `const value${i} = compute(${i});`, `for (let k = 0; k < ${i + 3}; k++) {`, "\tif (k % 2 === 0) continue;", `\ttotal += value${i} * k; // ${sentence(4)}`, "}", "```", ""] : []),
		...(i % 5 === 0 ? ["| Name | Value | Note |", "|---|---|---|", ...[1, 2, 3, 4].map((r) => `| ${pick(words)} | $${r}x^2$ | ${sentence(4)} |`), ""] : []),
		sentence(30),
	].join("\n");
	const turns = (id, n, at) => Array.from({ length: n }, (_, i) => [user(`${id}_u${i}`, sentence(16), at + i * 1000), assistant(`${id}_a${i}`, [{ type: "text", text: answer(i) }], at + i * 1000 + 500)]).flat();
	const chat = (id, title, at, extra) => write(`chats/${id}.json`, { id, title, createdAt: iso(at), updatedAt: iso(at), version: 1, ...extra });

	chat(LONG_CHAT, "A very long session", T, { messages: turns("L", longTurns, T - DAY) });
	chat(SHORT_CHAT, "A short session", T - 1000, { messages: turns("S", 3, T - DAY) });
	for (let i = 0; i < chats; i++) chat(`chat_perf_${String(i).padStart(4, "0")}`, `Session ${i}: ${sentence(4)}`, T - (i + 1) * DAY / 2, { messages: turns(`c${i}`, 4 + Math.floor(rnd() * 12), T - (i + 1) * DAY / 2) });

	// the knowledge graph
	const nid = (i) => `n_${i.toString(16).padStart(12, "0")}`;
	const from = (i) => [{ chatId: `chat_perf_${String(i % chats).padStart(4, "0")}`, messageId: "" }];
	write("graph/nodes.jsonl", `${Array.from({ length: nodes }, (_, i) => JSON.stringify({ id: nid(i), name: sentence(3), statement: sentence(22), aliases: [sentence(5)], createdAt: iso(T - DAY), provenance: from(i) })).join("\n")}\n`);
	write("graph/chains.jsonl", `${Array.from({ length: nodes - 1 }, (_, k) => {
		const i = k + 1;
		return JSON.stringify({ id: `arg_${i.toString(16).padStart(12, "0")}`, premises: [...new Set([nid(Math.floor(rnd() * i)), nid(Math.max(0, i - 1 - Math.floor(rnd() * 12)))])], conclusion: nid(i), createdAt: iso(T - DAY), provenance: from(i) });
	}).join("\n")}\n`);

	// a course with a path and its practice history
	const sk = (i) => `sk_perf${String(i).padStart(2, "0")}`;
	const skills = Array.from({ length: 60 }, (_, i) => ({ id: sk(i), name: sentence(3), statement: sentence(10), requires: i ? [sk(Math.floor((i - 1) / 2))] : [], restsOn: [], createdAt: iso(T - 60 * DAY) }));
	write("graph/skills.jsonl", `${skills.map((k) => JSON.stringify(k)).join("\n")}\n`);
	write(`courses/${COURSE}.json`, { id: COURSE, title: "Linear Algebra", createdAt: iso(T - 60 * DAY), updatedAt: iso(T), status: "active", skills: skills.map((k) => k.id), onboardingCompleted: true, version: 1,
		examDate: iso(T + 24 * DAY).slice(0, 10), learningPath: { mode: "path", pinned: [], updatedAt: iso(T), tracks: Array.from({ length: 6 }, (_, u) => ({ label: `Unit ${u + 1}`, skillIds: skills.slice(u * 10, u * 10 + 10).map((k) => k.id) })) } });
	let seq = 0;
	const step = (name, args, at) => {
		const id = `call_${++seq}`;
		return [assistant(`p${++seq}`, [{ type: "toolCall", id, name, arguments: args }], at, "toolUse"), { id: `p${++seq}`, role: "toolResult", toolCallId: id, toolName: name, content: [{ type: "text", text: "ok" }], isError: false, timestamp: at }];
	};
	for (let i = 0; i < 40; i++) {
		const at = T - (40 - i) * DAY;
		chat(`chat_practice_${i}`, `Practice ${i}`, at, { profile: "practice", kind: "practice", course: { courseId: COURSE, mode: "practice", skillIds: [sk(i)] }, messages: [
			{ id: `ctx${i}`, role: "custom", customType: "graph-context", content: "Context.", display: true, timestamp: at, details: { propositions: [], chains: [], course: { title: "Linear Algebra", mode: "practice", skills: [{ id: sk(i), name: skills[i].name, statement: skills[i].statement }] } } },
			...step("problem", { statement: answer(i), mode: "recall", modelSolution: "See the notes.", skills: [sk(i)] }, at),
			...step("conclude", { outcome: "solved", verdict: "Clean work.", rung: null, missClass: null, retest: false }, at + 1)] });
	}
	if (model) write("settings.json", { models: { strong: { model }, cheap: { model }, vision: { model } } });
}

/** The reply the loopback model streams: long, with math, code and lists. */
export const STREAM_TEXT = Array.from({ length: 14 }, (_, i) => `### Part ${i + 1}\n\nHere is a paragraph with $x_{${i}}^2 + y^2 = r^2$ inside and **bold** words that keep the parser busy for a while.\n\n$$\\int_0^{${i}} \\frac{1}{1+x^2}\\,dx$$\n\n- first point of ${i}\n- second point of ${i}\n\n\`\`\`ts\nconst a${i} = ${i};\nconsole.log(a${i} * 2);\n\`\`\`\n`).join("\n");
