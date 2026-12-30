/**
 * The fake model (owner, 2026-12-18): a DEV-ONLY scripted model, so every UI
 * state of a session can be inspected without a provider key. It plays
 * scripted turns through the real turn pipeline (pi-ai's faux stream, timed
 * chunks, honours Stop), picked by a keyword in the learner's message:
 *
 *   /long /tools /error /slow /question /quiz /problem /parts /plan /research /finish
 *
 * /parts poses a problem in three parts: a check marks its part done unless it holds "wrong"; the last one concludes.
 * /finish ends a course session: practice, review and placement at once, a lesson through its final problem.
 *
 * Any other message gets a default reply. It also plays the background calls
 * a turn can trigger (the answer checker, graders, the researcher, the
 * compaction summarizer, clarify threads): an answer containing "wrong" is
 * graded incorrect, anything else correct.
 *
 * Gate: LH_FAKE_MODEL=1 AND NODE_ENV !== "production". When on, EVERY engine
 * is the fake one (models.ts piEngineForSpec), so nothing ever reaches a real
 * provider. Launched by `npm run dev:fake` (scripts/dev-fake.mjs).
 */

import {
	createFauxCore,
	fauxAssistantMessage,
	fauxText,
	fauxThinking,
	fauxToolCall,
	type AssistantMessage,
	type Message,
	type Model,
	type Api,
	type StreamFunction,
	type TranscriptContext,
} from "@earendil-works/pi-ai";

/** The fake model's catalog coordinates: an overlay entry in an existing provider's catalog, so the picker and the
 *  "configured" gates accept it without new provider plumbing. */
export const FAKE_MODEL_PROVIDER = "openrouter";
export const FAKE_MODEL_ID = "fake-dev";
export const FAKE_MODEL_NAME = "Fake (dev)";

export function fakeModelEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
	return env.LH_FAKE_MODEL === "1" && env.NODE_ENV !== "production";
}

/** The picker's catalog entry: a copy of a real model of the provider, renamed. */
export function fakeCatalogModel<T extends { id: string; name: string }>(template: T): T {
	return { ...template, id: FAKE_MODEL_ID, name: FAKE_MODEL_NAME };
}

// ─── Scripts ─────────────────────────────────────────────────────────────────

export const FAKE_KEYWORDS = ["/long", "/tools", "/error", "/slow", "/question", "/quiz", "/problem", "/parts", "/plan", "/research", "/finish"] as const;
export type FakeKeyword = (typeof FAKE_KEYWORDS)[number];

/** Tool arguments the scripts send; tests validate each against the live tool schema. */
export const FAKE_TOOL_ARGS = {
	ask_user_question: { question: "Which topic should this test session cover next?", options: [{ label: "Chemistry" }, { label: "History" }] },
	quiz: {
		question: "Which planet is closest to the sun?",
		options: [{ label: "Venus" }, { label: "Mercury" }, { label: "Mars" }],
		correctAnswer: "Mercury",
		explanation: "Mercury is the innermost planet.",
		type: "check",
		lead: "Right. Next, which planet is closest to the sun.",
	},
	problem: { statement: "What is two plus two? (Fake problem: answer with \"wrong\" in your text to be graded incorrect.)", mode: "recall", modelSolution: "Four." },
	problem_parts: {
		statement: "Three vectors in space, where $k$ is an unknown number:\n\n$$v_1=\\begin{pmatrix}1\\\\1\\\\1\\end{pmatrix},\\quad v_2=\\begin{pmatrix}2\\\\1\\\\-1\\end{pmatrix},\\quad v_3=\\begin{pmatrix}1\\\\2\\\\k\\end{pmatrix}$$",
		parts: [
			{ label: "a", ask: "Find the value of $k$ that makes the vectors linearly dependent." },
			{ label: "b", ask: "For that $k$, write $v_3$ as a combination of $v_1$ and $v_2$." },
			{ label: "c", ask: "What do the three vectors span then: a line, a plane or all of space?" },
		],
		mode: "composition",
		modelSolution: "**a)** Row reduction gives a last row $(0,0,k-4)$, so $k=4$.\n\n**b)** $v_3=3v_1-v_2$.\n\n**c)** A plane.",
	},
	plan_init: {
		mermaid: "graph TD\n  basics[Basics] --> apply[Applying it]\n  apply --> practice[Practice]",
		visual: { use: "none", reason: "Fake plan for UI inspection." },
	},
	explain: {
		question: "Final problem: a planet is $4$ times as far from its star as another. How many times longer is its year, and why?",
		correctAnswer: "$4^{3/2} = 8$ times longer, because the square of the period grows with the cube of the distance.",
		type: "final",
		lead: "One last problem, on your own.",
	},
	finish_lesson: { summary: "Solved the final problem unaided. **Practice:** stating the law before using it." },
	finish_session: { summary: "Fake summary: steady work, one method still slow." },
	research: { question: "What is the latest stable sigma.js version?", context: "Fake research job for UI inspection." },
	list_sessions: {},
} as const;

/** The plan node quizzes and problems attach to once a plan exists (the first node of plan_init's graph). */
export const FAKE_PLAN_NODE = "basics";

/** probe_done's argument (validated in tests like FAKE_TOOL_ARGS). */
export const FAKE_PROBE_DONE = {
	assessment: { strands: [{ strand: "Fake strand", assessment: "Fake assessment: the learner is exploring scripted UI states." }], summary: "Fake probe, concluded by a keyword." },
} as const;

const LONG_URL = "https://example.com/a/very/long/path/that/never/breaks/naturally/" + "a".repeat(80);
const LONG_TEXT = [
	"Here is a **long answer** to inspect streaming and wide content.",
	"",
	"A wide code block:",
	"",
	"```ts",
	"const aVeryLongVariableNameThatKeepsGoing = someFunctionWithAnEvenLongerName(argumentNumberOne, argumentNumberTwo, argumentNumberThree, argumentNumberFour);",
	"```",
	"",
	"A wide table:",
	"",
	"| Column one | Column two | Column three | Column four | Column five | Column six | Column seven | Column eight |",
	"|---|---|---|---|---|---|---|---|",
	"| alpha value | beta value | gamma value | delta value | epsilon value | zeta value | eta value | theta value |",
	"",
	"Display math:",
	"",
	"$$\\sum_{k=1}^{n} \\frac{a_k b_k c_k d_k e_k f_k g_k h_k}{\\sqrt{x_1^2 + x_2^2 + x_3^2 + x_4^2 + x_5^2 + x_6^2}} = \\int_0^\\infty e^{-t^2} \\, dt$$",
	"",
	`Inline code \`aVeryLongInlineIdentifierThatHasNoBreakOpportunitiesAtAllAndKeepsGoing\` and a bare URL ${LONG_URL} in prose.`,
].join("\n");
const SLOW_TEXT = "This answer streams very slowly so you can press Stop mid-turn, or type a message to queue it while the turn runs. "
	.repeat(6).trim();
const LONG_ERROR = JSON.stringify({ error: { type: "invalid_request_error", message: `model_not_found_${"a".repeat(120)}: the fake model reports a deliberately long error (LH_FAKE_MODEL /error).`, code: "model_not_found" } });
const DEFAULT_REPLY = `This is the fake model (dev). Send one of these keywords to play a scenario: ${FAKE_KEYWORDS.join(", ")}.`;

const toolUse = (name: keyof typeof FAKE_TOOL_ARGS, lead: string): AssistantMessage =>
	fauxAssistantMessage([fauxThinking("Scripted step."), fauxText(lead), fauxToolCall(name === "problem_parts" ? "problem" : name, structuredClone(FAKE_TOOL_ARGS[name]) as unknown as Parameters<typeof fauxToolCall>[1])], { stopReason: "toolUse" });

/** One teacher reply for a keyword (null = not a keyword). */
export function teacherScript(keyword: string): { message: AssistantMessage; tokensPerSecond: number } | null {
	switch (keyword as FakeKeyword) {
		case "/long": return { message: fauxAssistantMessage([fauxThinking("Scripted long answer."), fauxText(LONG_TEXT)]), tokensPerSecond: 60 };
		case "/slow": return { message: fauxAssistantMessage([fauxText(SLOW_TEXT)]), tokensPerSecond: 3 };
		case "/error": return { message: fauxAssistantMessage([], { stopReason: "error", errorMessage: LONG_ERROR }), tokensPerSecond: 30 };
		case "/tools": return { message: toolUse("list_sessions", "Let me look something up first."), tokensPerSecond: 8 };
		case "/question": return { message: toolUse("ask_user_question", "A quick question before we go on."), tokensPerSecond: 30 };
		case "/quiz": return { message: toolUse("quiz", "Let's check one thing."), tokensPerSecond: 30 };
		case "/problem": return { message: toolUse("problem", "Try this problem."), tokensPerSecond: 30 };
		case "/parts": return { message: toolUse("problem_parts", "Try this one, part by part."), tokensPerSecond: 30 };
		case "/plan": return { message: toolUse("plan_init", "Here is the plan for this session."), tokensPerSecond: 30 };
		case "/finish": return { message: toolUse("explain", "Time to finish."), tokensPerSecond: 30 };
		case "/research": return { message: toolUse("research", "I'll start a background research job."), tokensPerSecond: 30 };
		default: return null;
	}
}

// ─── Request classification ──────────────────────────────────────────────────

const textOf = (content: unknown): string => {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content.map((part) => (part && typeof part === "object" && "text" in part && typeof part.text === "string" ? part.text : "")).join("\n");
};

function toolNames(messages: readonly Message[]): Set<string> {
	const names = new Set<string>();
	for (const message of messages) {
		if (message.role !== "system") continue;
		for (const tool of message.toolsAdded ?? []) names.add(tool.name);
	}
	return names;
}

function systemText(messages: readonly Message[]): string {
	const first = messages.find((message) => message.role === "system");
	return first ? textOf(first.content) : "";
}

/** The keyword at the start of the last learner message, if any. */
export function keywordOf(text: string): string {
	return text.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
}

const mentionsWrong = (text: string) => /\bwrong\b/i.test(text);

/** " (N images received)" for a message that carries image parts, so attachments are visible in the reply. */
export function imagesNote(message: Message | undefined): string {
	const content = message && "content" in message ? message.content : undefined;
	const count = Array.isArray(content) ? content.filter((part) => part && typeof part === "object" && part.type === "image").length : 0;
	return count ? ` (${count} image${count === 1 ? "" : "s"} received)` : "";
}

/** conclude's argument for a keyword-graded answer (validated in tests). */
export function fakeConclude(wrong: boolean) {
	return wrong
		? { outcome: "movedOn", verdict: "Graded incorrect by the fake model: the answer contained \"wrong\".", rung: null, missClass: "execution", retest: false }
		: { outcome: "solved", verdict: "Graded correct by the fake model.", rung: null, missClass: null, retest: false };
}

/** Whether a practice problem is posed and not yet concluded. */
function problemOpen(conversation: readonly Message[]): boolean {
	let open = false;
	for (const message of conversation) {
		if (message.role !== "assistant") continue;
		for (const part of message.content) {
			if (part.type !== "toolCall") continue;
			if (part.name === "problem") open = true;
			if (part.name === "conclude") open = false;
		}
	}
	return open;
}

/** The dev fixture's exam (scripts/dev-fake.mjs "Exam 2025.pdf"), split. */
function fakePaper(transcript: string) {
	const skills = [...(/SKILLS:\n([\s\S]*?)\n\nTHE PAPER/.exec(transcript)?.[1] ?? "").matchAll(/^(\S+): /gm)].map((m) => m[1]!);
	const task = (label: string, points: number, page: number, text: string, i: number, figure = false) => ({ label, points, pages: [page], text, ...(figure ? { figure } : {}), skills: skills.slice(i, i + 1) });
	return {
		title: "Exam 2025", kind: "exam", minutes: 240,
		tasks: [
			task("1a", 4, 1, "Let $A = \\begin{pmatrix} 2 & 1 \\\\ 1 & 2 \\end{pmatrix}$. Find $\\det A$.", 0),
			task("1b", 6, 1, "With the same $A$, solve $Ax = \\begin{pmatrix} 4 \\\\ 5 \\end{pmatrix}$.", 1),
			task("2", 10, 1, "Are the vectors $(1,1,1)$, $(2,1,-1)$ and $(1,2,4)$ linearly independent? Give a reason.", 2),
			task("3a", 8, 2, "Find a basis for the plane drawn in the figure.", 3, true),
			task("3b", 12, 2, "Find the point of the plane that is closest to $(3,0,0)$.", 4),
		],
	};
}

/** A new exam of the length of `fakePaper`. */
function fakeExam(transcript: string) {
	const skills = [...(/SKILLS:\n([\s\S]*?)\n\nSHARE/.exec(transcript)?.[1] ?? "").matchAll(/^(\S+): /gm)].map((m) => m[1]!);
	const task = (label: string, points: number, text: string, i: number) => ({ label, points, text, solution: "Fake solution: the answer is $7$.", skills: skills.slice(i, i + 1) });
	return { tasks: [
		task("1a", 4, "Let $B = \\begin{pmatrix} 3 & 1 \\\\ 2 & 4 \\end{pmatrix}$. Find the eigenvalues of $B$.", 0),
		task("1b", 6, "With $B$ from a, $B = \\begin{pmatrix} 3 & 1 \\\\ 2 & 4 \\end{pmatrix}$, find an eigenvector for each eigenvalue.", 1),
		task("2", 10, "For which $k$ do $(1,0,k)$, $(0,1,1)$ and $(1,1,0)$ span $\\mathbb{R}^3$? Give a reason.", 2),
		task("3a", 8, "A plane goes through the origin and holds $(1,1,0)$ and $(0,1,1)$. Find its normal vector.", 3),
		task("3b", 12, "Find the distance from $(2,0,1)$ to the plane $x - y + z = 0$.", 4),
	] };
}

/** Four cards on the prompt's skill, one of each type. */
function fakeCards(transcript: string) {
	const skill = /^SKILL: (.+)$/m.exec(transcript)?.[1] ?? "the skill";
	const n = (transcript.slice(transcript.indexOf("EXISTING CARDS:")).match(/^- /gm) ?? []).length;
	const tag = n > 0 ? ` (set ${n})` : "";
	return { cards: [
		{ type: "fact", variants: [{ question: `${skill}${tag}: what does $\\det A = 0$ say about $A$?`, answer: "$A$ has no inverse." }] },
		{ type: "trueFalse", variants: [
			{ question: `${skill}${tag}: a differentiable function is continuous.`, answer: "Differentiable at a point implies continuous there.", truth: true },
			{ question: `${skill}${tag}: a continuous function is differentiable.`, answer: "$|x|$ is continuous at $0$ but has a corner there.", truth: false },
		] },
		{ type: "choice", variants: [{ question: `${skill}${tag}: what is $\\int \\cos x\\,dx$?`, answer: "The derivative of $\\sin x$ is $\\cos x$.", options: [{ text: "$\\sin x + C$", correct: true }, { text: "$-\\sin x + C$", correct: false }, { text: "$\\cos x + C$", correct: false }] }] },
		{ type: "mental", variants: [2, 3, 4, 5].map((k) => ({ question: `${skill}${tag}: differentiate $x^${k}$.`, answer: `$${k}x${k === 2 ? "" : `^${k - 1}`}$. Bring the exponent down and lower it by one.` })) },
	] };
}

let rewritten = 0;
let notesRead = 0;

/** The scripted reply for one model request, and its streaming speed. */
export function fakeReply(messages: readonly Message[]): { message: AssistantMessage; tokensPerSecond: number } {
	const tools = toolNames(messages);
	const conversation = messages.filter((message) => message.role !== "system");
	const transcript = conversation.map((message) => textOf(message.content)).join("\n");
	const quick = (message: AssistantMessage) => ({ message, tokensPerSecond: 200 });

	// Background calls first: each forced submit tool, then the prompt-identified ones.
	if (tools.has("submit_check")) {
		return quick(fauxAssistantMessage([fauxToolCall("submit_check", { solution: "Fake worked solution.", correct: ["Mercury"] })], { stopReason: "toolUse" }));
	}
	// A lecture note's block, then its index lines. A lecture titled "FAIL n" fails from its nth block on.
	if (/^Language: .*\nLecture: /.test(transcript)) return quick(fauxAssistantMessage([fauxText("TITLE: Eigenvalues\nDIGEST: eigenvalues; the characteristic polynomial\nSTRESSED: det(A - λI) = 0 is on the exam\nHARD: -")]));
	const lecture = /^Lecture: (.*) \(\d{4}-\d\d-\d\d\)\./.exec(transcript)?.[1];
	if (lecture !== undefined) {
		const n = ++notesRead;
		const above = Number(/Reading (\d+)/.exec(transcript)?.[1] ?? 0);
		const failsAt = Number(/FAIL (\d+)/.exec(lecture)?.[1] ?? 0);
		if (failsAt === 1 || (failsAt > 1 && above > 0)) return quick(fauxAssistantMessage([], { stopReason: "error", errorMessage: "fake: the model is overloaded" }));
		return { message: fauxAssistantMessage([fauxText(`## ${n})\nReading ${n} of the notes. The eigenvalues $\\lambda$ solve\n\n$$\\det(A - \\lambda I) = 0$$ [marked: boxed, "exam"]\n\n### a)\n[diagram: two vectors $v_1$ and $v_2$, one of them only stretched by $A$]\n\nWhy is $v$ never [unclear: zero?]`)]), tokensPerSecond: 2000 };
	}
	if (tools.has("submit_paper")) return quick(fauxAssistantMessage([fauxToolCall("submit_paper", fakePaper(transcript) as unknown as Parameters<typeof fauxToolCall>[1])], { stopReason: "toolUse" }));
	// nobody reads these as they arrive, so they come fast
	if (tools.has("submit_cards")) return { message: fauxAssistantMessage([fauxToolCall("submit_cards", fakeCards(transcript) as unknown as Parameters<typeof fauxToolCall>[1])], { stopReason: "toolUse" }), tokensPerSecond: 2000 };
	if (tools.has("submit_card_check")) {
		const ids = [...transcript.matchAll(/^\[(\d+\.\d+)\]/gm)].map((m) => m[1]!);
		const answered = conversation.some((m) => m.role === "toolResult" && m.toolName === "answer_items");
		return quick(fauxAssistantMessage([answered ? fauxToolCall("submit_card_check", { wrong: [] }) : fauxToolCall("answer_items", { answers: ids.map((id) => ({ id, answer: "fake" })) })], { stopReason: "toolUse" }));
	}
	if (tools.has("submit_exam")) return quick(fauxAssistantMessage([fauxToolCall("submit_exam", fakeExam(transcript) as unknown as Parameters<typeof fauxToolCall>[1])], { stopReason: "toolUse" }));
	// another matrix each time: a rewritten task must differ from every one before it
	if (tools.has("submit_exam_task")) return quick(fauxAssistantMessage([fauxToolCall("submit_exam_task", { text: `Find the rank of $\\begin{pmatrix} ${++rewritten} & ${rewritten + 3} \\\\ ${rewritten * 2} & ${rewritten * 7} \\end{pmatrix}$.`, solution: "Fake solution: the rank is $2$." })], { stopReason: "toolUse" }));
	if (tools.has("submit_solutions")) return quick(fauxAssistantMessage([fauxToolCall("submit_solutions", { solutions: [{ label: "1a", solution: "$\\det A = 3$." }, { label: "1b", solution: "$x = (1, 2)$." }] })], { stopReason: "toolUse" }));
	if (tools.has("submit_task_solution")) return quick(fauxAssistantMessage([fauxToolCall("submit_task_solution", { solution: "Fake solution: the answer is $42$." })], { stopReason: "toolUse" }));
	if (tools.has("submit_points")) {
		const max = Number(/^TASK [^,]+, ([\d.]+) points/m.exec(transcript)?.[1] ?? 10);
		const answer = /THE STUDENT'S ANSWER:\n([\s\S]*)$/.exec(transcript)?.[1] ?? "";
		const wrong = /wrong/i.test(answer);
		const skills = [...(/SKILLS:\n([\s\S]*?)\n\n?THE /.exec(transcript)?.[1] ?? "").matchAll(/^(\S+): /gm)].map((m) => m[1]!);
		return quick(fauxAssistantMessage([fauxToolCall("submit_points", { reading: /HANDWRITTEN PAGES/.test(transcript) ? "$x = 3$" : "", points: wrong ? max / 2 : max, verdict: wrong ? "The method is right, but the sign in the second row is lost." : "Every step is right.", skills: skills.map((skill) => ({ skill, grade: wrong ? "hard" : "good" })) })], { stopReason: "toolUse" }));
	}
	if (tools.has("submit_solution")) return quick(fauxAssistantMessage([fauxToolCall("submit_solution", { answers: "a) k = 4" })], { stopReason: "toolUse" }));
	if (tools.has("submit_comparison")) {
		const agrees = !mentionsWrong(transcript);
		return quick(fauxAssistantMessage([fauxToolCall("submit_comparison", { agrees, ...(agrees ? {} : { difference: "Part a: $k=4$ against $k=5$." }) })], { stopReason: "toolUse" }));
	}
	if (tools.has("submit_review")) {
		// the grade goes up unless the reason says "wrong"
		const skills = [...transcript.matchAll(/^- (\S+): (?:again|hard|good|easy)$/gm)].map((m) => m[1]!);
		const grade = mentionsWrong(transcript.slice(transcript.lastIndexOf("THE LEARNER'S REASON:"))) ? "again" : "easy";
		return quick(fauxAssistantMessage([fauxToolCall("submit_review", { grades: skills.map((skill) => ({ skill, grade })), answer: grade === "easy" ? "You are right: the first line already had the whole idea, before any hint." : "I read line 2 again. The step there still came after the hint, so the grade stays." })], { stopReason: "toolUse" }));
	}
	if (tools.has("submit_placement_grade")) {
		const right = !mentionsWrong(transcript);
		return quick(fauxAssistantMessage([fauxToolCall("submit_placement_grade", { finalCorrect: right, allPartsAttempted: true, methodKnown: right, grade: right ? "good" : "again" })], { stopReason: "toolUse" }));
	}
	if (tools.has("submit_grades")) {
		return quick(fauxAssistantMessage([fauxToolCall("submit_grades", { grades: [] })], { stopReason: "toolUse" }));
	}
	if (tools.has("submit_path")) {
		// eight skills to a unit, in the order the prompt lists them
		const ids = [...transcript.matchAll(/^- (\S+) :: /gm)].map((m) => m[1]!);
		const tracks = Array.from({ length: Math.ceil(ids.length / 8) }, (_, i) => ({ label: `Fake unit ${i + 1}`, skillIds: ids.slice(i * 8, i * 8 + 8) }));
		return { message: fauxAssistantMessage([fauxToolCall("submit_path", { summary: "Fake order.", pinned: [], tracks } as unknown as Parameters<typeof fauxToolCall>[1])], { stopReason: "toolUse" }), tokensPerSecond: 200 };
	}
	const system = systemText(messages);
	if (system.startsWith("You are the session-compaction summarizer")) return quick(fauxAssistantMessage([fauxText("Fake compaction summary: the learner explored fake scenarios.")]));
	if (system.startsWith("You are a research specialist")) {
		return { message: fauxAssistantMessage([fauxText("Fake research brief: sigma.js 3 is the current major version (fake data, no network used).")]), tokensPerSecond: 20 };
	}
	if ([...tools].some((name) => name.startsWith("submit_"))) {
		return quick(fauxAssistantMessage([fauxText("The fake model does not script this background task.")]));
	}
	if (tools.size === 0) return quick(fauxAssistantMessage([fauxText("Fake side answer (clarify thread).")]));

	// The teacher turn.
	const last = conversation[conversation.length - 1];
	let lastUserIndex = conversation.findLastIndex((message) => message.role === "user");
	// The probe handoff wake (the message right after a probe_done result) isn't the learner: replay the keyword
	// the learner sent before the probe concluded.
	const before = conversation[lastUserIndex - 1];
	if (before?.role === "toolResult" && before.toolName === "probe_done") {
		lastUserIndex = conversation.slice(0, lastUserIndex - 1).findLastIndex((message) => message.role === "user");
	}
	const keyword = keywordOf(textOf(conversation[lastUserIndex]?.content));
	const hasPlan = conversation.some((message) => message.role === "toolResult" && message.toolName === "plan_init" && !message.isError);
	// A clean prerequisite step (probe_done, or plan_init for a keyword other than /plan) continues with the keyword.
	const prerequisite = last?.role === "toolResult" && !last.isError && (last.toolName === "probe_done" || (last.toolName === "plan_init" && keyword !== "/plan"));
	// A handwritten page: read it, then mark the lines that were "read" (2026-12-22).
	const sketch = /sketch (sk_\w+) attached/.exec(textOf(conversation[lastUserIndex]?.content))?.[1];
	if (last?.role === "toolResult" && last.toolName === "read_sketch" && !last.isError && tools.has("mark_work")) {
		return { message: fauxAssistantMessage([fauxText("Your method is sound. Look at line 3 once more."), fauxToolCall("mark_work", { lines: [
			{ n: 1, text: "$R_2-R_1$ gives $(0,-1,1)$", mark: "right" },
			{ n: 2, text: "$R_3-R_1$ gives $(0,-3,k-1)$", mark: "right" },
			{ n: 3, text: "$R_3-3R_2$ gives $(0,0,k+2)$", mark: "slip", note: "The slip is in the last entry of this row." },
			{ n: 4, text: "Last row zero, so $k=-2$", mark: "follows", from: 3 },
		] } as unknown as Parameters<typeof fauxToolCall>[1])], { stopReason: "toolUse" }), tokensPerSecond: 60 };
	}
	if (last?.role === "toolResult" && !prerequisite) {
		const result = textOf(last.content);
		if (last.toolName === "mark_work" && !last.isError && result.includes("Every part is done")) {
			return { message: fauxAssistantMessage([fauxText("That was the last part."), fauxToolCall("conclude", fakeConclude(false) as unknown as Parameters<typeof fauxToolCall>[1])], { stopReason: "toolUse" }), tokensPerSecond: 60 };
		}
		if (last.toolName === "mark_work" && !last.isError) return quick(fauxAssistantMessage([fauxText("")]));
		if (last.isError) return { message: fauxAssistantMessage([fauxText(`The ${last.toolName} tool returned an error: ${result}`)]), tokensPerSecond: 60 };
		if (last.toolName === "explain" && tools.has("finish_lesson")) {
			return { message: fauxAssistantMessage([fauxText("That settles it."), fauxToolCall("finish_lesson", structuredClone(FAKE_TOOL_ARGS.finish_lesson))], { stopReason: "toolUse" }), tokensPerSecond: 60 };
		}
		if (last.toolName === "finish_lesson" || last.toolName === "finish_session") return { message: fauxAssistantMessage([fauxText("Good work today. That was the last of it.")]), tokensPerSecond: 30 };
		// a multiple-choice result says itself whether it was right; its instructions mention "wrong" either way
		const wrong = last.toolName === "quiz" || last.toolName === "probe" ? /"correct"\s*:\s*false|"dontKnow"\s*:\s*true/.test(result) : mentionsWrong(result);
		const reply = (wrong ? "Not quite: that answer is graded incorrect (fake grading: it contained \"wrong\")." : "Correct (fake grading). Send another keyword to continue.") + imagesNote(last);
		return { message: fauxAssistantMessage([fauxText(last.toolName === "list_sessions" || last.toolName === "plan_init" || last.toolName === "research" || last.toolName === "conclude" ? "Done. Send another keyword to continue." : reply)]), tokensPerSecond: 30 };
	}
	const scripted = teacherScript(keyword);
	// Work of several lines on an open problem: mark each line first (2026-12-22), so the problem page's marks can be seen.
	// The first line that holds "wrong" or "k + 2" is the slip; with none, and no "still working", the problem is concluded.
	if (!scripted && tools.has("mark_work") && problemOpen(conversation)) {
		if (sketch) return { message: fauxAssistantMessage([fauxToolCall("read_sketch", { sketchId: sketch, reading: "$R_2-R_1=(0,-1,1)$, $R_3-R_1=(0,-3,k-1)$, $R_3-3R_2=(0,0,k+2)$, so $k=-2$", uncertain: [] } as unknown as Parameters<typeof fauxToolCall>[1])], { stopReason: "toolUse" }), tokensPerSecond: 60 };
		const sent = textOf(conversation[lastUserIndex]?.content);
		const lines = sent.split("\n").map((l) => l.trim()).filter((l) => l !== "" && !l.startsWith("[") && !/^\*?your thinking\*?:?$/i.test(l));
		const slip = lines.findIndex((l) => /wrong|k \+ 2/i.test(l));
		const part = /\[For part (\w+)\.\]/.exec(sent)?.[1];
		if (part && lines.length > 0 && slip < 0 && !/still working/i.test(sent)) {
			return {
				message: fauxAssistantMessage([
					fauxText(`Part ${part} holds. Clean reasoning.`),
					fauxToolCall("mark_work", { lines: lines.map((text, i) => ({ n: i + 1, text, mark: "right" })), part, partDone: true } as unknown as Parameters<typeof fauxToolCall>[1]),
				], { stopReason: "toolUse" }),
				tokensPerSecond: 60,
			};
		}
		if (lines.length > 1 && (slip >= 0 || /still working/i.test(sent))) {
			return {
				message: fauxAssistantMessage([
					fauxText(slip >= 0 ? `Your method is sound. Look at line ${slip + 1} once more.` : "Good so far. Keep going from your last line."),
					fauxToolCall("mark_work", {
						lines: lines.map((text, i) => ({ n: i + 1, text, mark: slip < 0 || i < slip ? "right" : i === slip ? "slip" : "follows", ...(i === slip ? { note: "The slip is in the last entry of this row." } : slip >= 0 && i > slip ? { from: slip + 1, note: `Right reasoning. It changes once line ${slip + 1} is fixed.` } : {}) })),
					} as unknown as Parameters<typeof fauxToolCall>[1]),
				], { stopReason: "toolUse" }),
				tokensPerSecond: 60,
			};
		}
	}
	// An answer to an open practice problem (any non-keyword message): conclude it, keyword-graded.
	if (!scripted && tools.has("conclude") && problemOpen(conversation)) {
		const wrong = mentionsWrong(textOf(conversation[lastUserIndex]?.content));
		return {
			message: fauxAssistantMessage([fauxText((wrong ? "Not quite (fake grading: the answer contained \"wrong\")." : "Correct (fake grading).") + imagesNote(conversation[lastUserIndex])), fauxToolCall("conclude", fakeConclude(wrong) as unknown as Parameters<typeof fauxToolCall>[1])], { stopReason: "toolUse" }),
			tokensPerSecond: 60,
		};
	}
	const wanted = scripted?.message.content.find((part) => part.type === "toolCall");
	const call = (name: string, args: unknown, lead: string) =>
		({ message: fauxAssistantMessage([fauxText(lead), fauxToolCall(name, structuredClone(args) as Parameters<typeof fauxToolCall>[1])], { stopReason: "toolUse" }), tokensPerSecond: 60 });
	if (keyword === "/finish" && tools.has("finish_session")) return call("finish_session", FAKE_TOOL_ARGS.finish_session, "Closing the session.");
	// Still probing: conclude the probe first; probe_done's handoff wake starts a teacher turn that has the tool.
	if (wanted?.type === "toolCall" && !tools.has(wanted.name) && tools.has("probe_done")) {
		return call("probe_done", FAKE_PROBE_DONE, "Concluding the probe first, so this tool becomes available.");
	}
	// Teaching-phase quizzes and problems hang on a plan node: make the plan first, then use its first node.
	if (wanted?.type === "toolCall" && (wanted.name === "quiz" || wanted.name === "problem" || wanted.name === "explain") && tools.has(wanted.name)) {
		if (!hasPlan && tools.has("plan_init")) return call("plan_init", FAKE_TOOL_ARGS.plan_init, "Making a plan first, so the card has a node to hang on.");
		if (hasPlan) return call(wanted.name, { ...FAKE_TOOL_ARGS[wanted.name], nodeId: FAKE_PLAN_NODE }, wanted.name === "quiz" ? "Let's check one thing." : wanted.name === "explain" ? "Time to finish." : "Try this problem.");
	}
	// A tool the teacher doesn't have in this phase: say so instead of calling it (the app would answer "not found").
	if (wanted?.type === "toolCall" && !tools.has(wanted.name)) {
		return { message: fauxAssistantMessage([fauxText(`The ${wanted.name} tool isn't available in this phase. Tools now: ${[...tools].sort().join(", ")}.`)]), tokensPerSecond: 60 };
	}
	return scripted ?? { message: fauxAssistantMessage([fauxText(DEFAULT_REPLY)]), tokensPerSecond: 30 };
}

/** The engine every caller gets while the fake model is on: a fresh faux core per request, so parallel calls never
 *  share a response queue. */
export function fakeEngine(): { model: Model<Api>; streamFn: StreamFunction; level: "off" } {
	const model = createFauxCore({}).getModel() as Model<Api>;
	const streamFn: StreamFunction = (requestModel, context: TranscriptContext, options) => {
		const { message, tokensPerSecond } = fakeReply(context.messages);
		const core = createFauxCore({ tokensPerSecond, tokenSize: { min: 2, max: 5 } });
		core.setResponses([message]);
		return core.streamSimple(requestModel as Model<string>, context, options);
	};
	return { model, streamFn, level: "off" };
}
