/**
 * Old exams (docs/student-tools.md 1): the pure half, and the whole way from a source to a graded attempt on a scripted
 * grader. Deterministic: no network, no model; LH_DATA_DIR isolates.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, beforeEach, describe, it } from "node:test";

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "lh-papers-"));
process.env.LH_DATA_DIR = TMP_DATA;

const paper = await import("../src/core/exam-paper.ts");
const { skillStore } = await import("../src/store/skills.ts");
const { courseStore } = await import("../src/store/courses.ts");
const { chatStore } = await import("../src/store/chats.ts");
const { sketchStore } = await import("../src/store/sketches.ts");
const { paperStore } = await import("../src/store/papers.ts");
const { addUploadedMaterial, materialProfilerOverride } = await import("../src/server/materials.ts");
materialProfilerOverride.current = async () => ({ profile: "A paper." }) as never;
const exam = await import("../src/server/exam-papers.ts");
const { papersLeftOf } = await import("../src/server/papers.ts");
const courses = await import("../src/server/courses.ts");
const { labelKey } = await import("../src/agent/subagents/paper.ts");
const { sketchStatesOf, isConfirmed } = await import("../src/core/sketch-gate.ts");
const { concludedProblemsOf, openMisses } = await import("../src/core/missed-problems.ts");
const { initialPromptOwed, needsContinuation, newUserMessage } = await import("../src/core/native-messages.ts");
const { mergeFile } = await import("../src/core/sync-merge.ts");
const { syncScope } = await import("../src/core/sync-plan.ts");
const { problemSpanOf, taggedSkillsOf } = await import("../src/core/practice-grading.ts");
const { formatLocalDate } = await import("../src/core/schedule.ts");
const { practiceProblemInput } = await import("../src/core/practice-problems.ts").then((m) => ({ practiceProblemInput: Object.values(m).find((v) => (v as { properties?: { modelSolution?: unknown } })?.properties?.modelSolution) }));
const { Value } = await import("typebox/value");

import type { ExamPaper, PaperAttempt } from "../src/core/exam-paper.ts";
import type { PiEngine } from "../src/agent/models.ts";

after(() => fs.rmSync(TMP_DATA, { recursive: true, force: true }));

const task = (id: string, points: number, extra: object = {}) => ({ id, label: id, points, pages: [1], text: `Do ${id}`, skillIds: [], ...extra });
const sample = (extra: Partial<ExamPaper> = {}): ExamPaper => ({ id: "pap_1", courseId: "c", title: "Exam 2025", kind: "exam", materialId: "m", minutes: 240, tasks: [task("t1", 10), task("t2", 20), task("t3", 5), task("t4", 25)], status: "ready", addedAt: "2026-01-01", updatedAt: "2026-01-01", ...extra });

describe("a part of a paper", () => {
	it("takes what fits, in the paper's order, and what is new first", () => {
		assert.deepEqual(paper.tasksThatFit(sample(), 60), ["t1", "t3"]);
		assert.deepEqual(paper.tasksThatFit(sample(), 60, new Set(["t1", "t3"])), ["t1", "t3"], "t2 needs 80 minutes; then what was done before");
		assert.deepEqual(paper.tasksThatFit(sample(), 100, new Set(["t1"])), ["t2", "t3"]);
		assert.deepEqual(paper.tasksThatFit(sample(), 5), ["t3"], "always something");
		assert.equal(paper.tasksThatFit(sample(), 240).length, 4);
		assert.equal(paper.minutesFor(sample(), ["t1", "t3"]), 60);
	});
	it("points stay within the task, in halves", () => {
		assert.deepEqual([[7.3, 10], [12, 10], [-1, 10], [NaN, 10]].map(([p, m]) => paper.clampPoints(p!, m!)), [7.5, 10, 0, 0]);
	});
	it("finds the solution that belongs to a paper", () => {
		const sources = ["Exam 2024.pdf", "Exam 2025.pdf", "Exam 2025 solution.pdf", "Exam 2024 LF.pdf", "Notes.pdf", "Øving 3.pdf", "Løsning øving 3.pdf"].map((name, i) => ({ id: `m${i}`, name }));
		assert.equal(paper.solutionFor(sources[0]!, sources)?.name, "Exam 2024 LF.pdf");
		assert.equal(paper.solutionFor(sources[1]!, sources)?.name, "Exam 2025 solution.pdf");
		assert.equal(paper.solutionFor(sources[5]!, sources)?.name, "Løsning øving 3.pdf");
		assert.deepEqual(sources.filter((s) => paper.looksLikePaper(s.name)).map((s) => s.name), ["Exam 2024.pdf", "Exam 2025.pdf", "Øving 3.pdf"]);
		assert.equal(paper.solutionFor({ id: "x", name: "Exam 2023.pdf" }, sources), undefined);
	});
	it("one label however it is written", () => {
		assert.deepEqual(["1a", "1 a)", "Oppgave 1a", "Problem 1.a"].map(labelKey), ["1a", "1a", "1a", "1a"]);
	});
});

describe("sync", () => {
	it("papers and attempts travel, and an attempt keeps each task's newest answer", () => {
		assert.equal(syncScope("papers/course_1/pap_1.json"), "include");
		assert.equal(syncScope("paper-attempts/course_1/att_1.json"), "include");
		const base: PaperAttempt = { id: "att_1", paperId: "pap_1", courseId: "c", taskIds: ["t1", "t2"], minutes: 60, startedAt: "2026-01-01T10:00:00Z", updatedAt: "2026-01-01T10:10:00Z", status: "running", answers: { t1: { text: "old", at: "2026-01-01T10:01:00Z" } } };
		const other: PaperAttempt = { ...base, updatedAt: "2026-01-01T10:05:00Z", answers: { t1: { text: "new", at: "2026-01-01T10:04:00Z" }, t2: { text: "two", at: "2026-01-01T10:02:00Z" } } };
		const merged = JSON.parse(mergeFile({ path: "paper-attempts/c/att_1.json", base: null, local: JSON.stringify(base), remote: JSON.stringify(other), prefer: "local" }).content!) as PaperAttempt;
		assert.deepEqual([merged.answers.t1!.text, merged.answers.t2!.text], ["new", "two"]);
		assert.equal(paper.mergeAttempts(base, { ...other, status: "graded" }).status, "graded");
		const handedIn: PaperAttempt = { ...other, submittedAt: "2026-01-01T10:05:00Z", results: { t1: { points: 1, max: 4, verdict: "" } } };
		assert.deepEqual(paper.mergeAttempts(base, handedIn), handedIn, "work on another device does not open a paper that is handed in");
	});
});

// ─── the whole way ──────────────────────────────────────────────────────────

const engine = { model: { provider: "p", id: "m", input: ["text", "image"] } } as unknown as PiEngine;
const asked: string[] = [];
let failing = 0;
exam.paperEngineOverride.current = engine;
exam.paperAgents.split = async ({ skills }) => ({ title: "Exam 2025", kind: "exam", minutes: 120, tasks: [
	{ label: "1a", points: 4, pages: [1], text: "Find $x$.", skills: [skills[0]!.id, "sk_unknown"] },
	{ label: "1b", points: 6, pages: [1], text: "Find $y$.", skills: [skills[1]!.id] },
	{ label: "2", points: 10, pages: [1], text: "Prove it.", skills: [] },
] });
exam.paperAgents.solutions = async () => new Map([["1a", "$x = 3$"]]);
exam.paperAgents.solve = async ({ task: t }) => { asked.push(`solve ${t.label}`); return `Solution of ${t.label}`; };
exam.paperAgents.grade = async ({ task: t, answer, work, skills }) => {
	asked.push(`grade ${t.label} with ${t.solutionBy}, ${work.length} pages`);
	if (failing > 0) { failing--; throw new Error("provider is busy"); }
	const right = !answer.includes("wrong");
	return { points: right ? t.points : t.points / 2, verdict: right ? "Right." : "The sign is lost.", ...(work.length > 0 ? { reading: "x = 3" } : {}), grades: skills.map((s) => ({ skill: s.id, grade: right ? "good" as const : "hard" as const })) };
};

async function settled(check: () => boolean) {
	for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
	assert.ok(check(), "settled in time");
}

async function ready() {
	const course = courseStore.createCourse("Linear Algebra");
	const ids = ["sk_a", "sk_b"];
	skillStore.appendSkillLines(ids.map((id) => ({ id, name: id, statement: `Do ${id}`, requires: [], restsOn: [], createdAt: "2026-10-01T00:00:00Z" })));
	courseStore.updateCourse(course.id, { skills: ids, status: "active" });
	const add = (name: string) => { const r = addUploadedMaterial(course.id, { name, type: "text/markdown", bytes: new TextEncoder().encode(`# ${name}`) }); assert.ok(r.ok); return r.value.id; };
	const source = add("Exam 2025.md"), solution = add("Exam 2025 solution.md");
	const list = exam.paperList(course.id)!;
	assert.deepEqual(list.found.map((f) => [f.id, f.solutionId]), [[source, solution]]);
	const added = exam.addPaper(course.id, { materialId: source, solutionId: solution });
	assert.ok(added.ok);
	assert.equal(exam.addPaper(course.id, { materialId: source }).ok, false, "not twice");
	await settled(() => paperStore.paper(course.id, added.value.id)?.status !== "reading");
	return { courseId: course.id, paperId: added.value.id };
}

beforeEach(() => {
	for (const c of courseStore.listCourses()) courses.deleteCourse(c.id);
	for (const c of chatStore.listChats()) chatStore.deleteChat(c.id);
	courses.clearCourseEvidenceCache();
	asked.length = 0;
	failing = 0;
});

const stroke = { points: [10, 10, 0.5, 60, 60, 0.5, 90, 20, 0.5], size: 3, color: "#000000" };

describe("from a source to points", () => {
	it("reads the tasks, keeps the course's solutions and hides them until they are earned", async () => {
		const { courseId, paperId } = await ready();
		const stored = paperStore.paper(courseId, paperId)!;
		assert.deepEqual(stored.tasks.map((t) => [t.label, t.points, t.skillIds, t.solutionBy]), [["1a", 4, ["sk_a"], "official"], ["1b", 6, ["sk_b"], undefined], ["2", 10, [], undefined]]);
		const view = exam.paperView(courseId, paperId)!;
		assert.doesNotMatch(JSON.stringify(view), /x = 3/);
		assert.deepEqual(papersLeftOf(courseId, "2026-01-01"), { left: [{ id: paperId, title: "Exam 2025", minutes: 120 }], today: false });
	});

	it("grades each task, writes the session, and brings what was lost back", async () => {
		const { courseId, paperId } = await ready();
		const started = exam.startAttempt(courseId, paperId, {});
		assert.ok(started.ok);
		const id = started.value.id;
		assert.equal((exam.startAttempt(courseId, paperId, {}) as { value: PaperAttempt }).value.id, id, "a second press gets the same attempt");
		assert.equal(exam.submitAttempt(courseId, id).ok, false, "nothing to grade yet");
		assert.ok((await exam.saveAnswer(courseId, id, { taskId: "t1", text: "x = 3" })).ok);
		const drawn = await exam.saveAnswer(courseId, id, { taskId: "t1", sketch: { id: "sk_page0001", producer: "web-canvas", strokes: [stroke] } });
		assert.ok(drawn.ok, JSON.stringify(drawn));
		assert.equal(drawn.value.text, "x = 3", "the typed lines stay");
		assert.ok((await exam.saveAnswer(courseId, id, { taskId: "t2", text: "wrong sign" })).ok);
		assert.equal((await exam.saveAnswer(courseId, id, { taskId: "t9", text: "?" })).ok, false);

		assert.ok(exam.submitAttempt(courseId, id).ok);
		await settled(() => paperStore.attempt(courseId, id)!.status === "graded");
		const attempt = paperStore.attempt(courseId, id)!;
		assert.deepEqual(paper.scoreOf(attempt), { points: 7, max: 20, percent: 35 });
		assert.equal(attempt.results!.t3!.verdict, "Left blank.");
		assert.ok(asked.includes("grade 1a with official, 1 pages"));
		assert.ok(asked.includes("grade 1b with model, 0 pages"));
		assert.equal((await exam.saveAnswer(courseId, id, { taskId: "t1", text: "late" })).ok, false, "handed in is handed in");

		// the session: its concluded problems, whose misses come back
		const chat = chatStore.getChat(attempt.chatId!)!;
		assert.equal(chat.course!.paper!.attemptId, id);
		const problems = concludedProblemsOf(chat.messages, chat.id);
		assert.equal(problems.length, 2, "the third tests none of the course's skills, so nothing can bring it back");
		assert.deepEqual(openMisses(problems).flatMap((m) => m.skills), ["sk_b"]);
		const view = courses.courseView(courseId)!;
		assert.equal(view.skills.find((s) => s.id === "sk_a")!.learned, true, "a task solved alone counts");
		// the handwriting moved with it and is settled reading
		assert.ok(sketchStore.strokes(chat.id, "sk_page0001"));
		assert.equal(sketchStore.strokes(id, "sk_page0001"), null);
		assert.ok(isConfirmed(sketchStatesOf(chat.messages).get("sk_page0001")));
		// every pose is one the tutor could have made, and an appeal finds its problem
		for (const m of chat.messages) for (const b of (Array.isArray((m as { content?: unknown }).content) ? (m as { content: Array<{ type: string; name?: string; id?: string; arguments?: unknown }> }).content : [])) {
			if (b.name === "problem") assert.ok(Value.Check(practiceProblemInput as never, b.arguments), JSON.stringify(b.arguments));
			if (b.name === "conclude" && b.id!.endsWith("t2")) assert.deepEqual(taggedSkillsOf(problemSpanOf(chat.messages, b.id!)), ["sk_b"]);
		}
		// each grade is shown with its own skills, also where tasks were left blank together
		const concludes = chat.messages.filter((m) => Array.isArray((m as { content?: unknown }).content) && (m as { content: Array<{ name?: string }> }).content.some((b) => b.name === "conclude"));
		assert.equal(new Set(concludes.map((m) => (m as { timestamp: number }).timestamp)).size, concludes.length);
		const review = exam.reviewAttempt(courseId, id);
		assert.ok(review.ok && review.value.prompt);
		// opening the session starts nothing; the button's request goes into it as it is, once
		const { prompt } = review.value;
		assert.equal(needsContinuation(chat.messages), false);
		assert.equal(initialPromptOwed(chat.messages, undefined), false);
		assert.equal(initialPromptOwed(chat.messages, prompt), true);
		chatStore.saveMessages(chat.id, [...chat.messages, newUserMessage(prompt)]);
		assert.equal(initialPromptOwed(chatStore.getChat(chat.id)!.messages, prompt), false, "a reload does not send it again");
		assert.equal((exam.reviewAttempt(courseId, id) as { value: { prompt?: string } }).value.prompt, undefined);
		assert.equal(initialPromptOwed([newUserMessage("hello")], "a topic"), false, "any other session only opens with one");

		const after = exam.paperView(courseId, paperId)!;
		assert.deepEqual([...after.taken].sort(), ["t1", "t2", "t3"]);
		assert.equal(after.solutions.t1!.by, "official");
		const left = papersLeftOf(courseId, formatLocalDate(new Date()));
		assert.deepEqual(left, { left: [], today: true });
	});

	it("a task that cannot be graded keeps the work, and only it is graded again", async () => {
		const { courseId, paperId } = await ready();
		const id = (exam.startAttempt(courseId, paperId, { taskIds: ["t1", "t2"], minutes: 30 }) as { value: PaperAttempt }).value.id;
		await exam.saveAnswer(courseId, id, { taskId: "t1", text: "x = 3" });
		failing = 2;
		exam.submitAttempt(courseId, id);
		await settled(() => paperStore.attempt(courseId, id)!.status === "running");
		const stopped = exam.paperView(courseId, paperId)!.attempts[0]!;
		assert.match(stopped.error!, /could not be graded: provider is busy/);
		assert.equal(stopped.answers.t1!.text, "x = 3");
		assert.equal((await exam.saveAnswer(courseId, id, { taskId: "t1", text: "changed" })).ok, false, "handed in is handed in, also while a task waits for its grade");
		assert.ok(exam.submitAttempt(courseId, id).ok);
		await settled(() => paperStore.attempt(courseId, id)!.status === "graded");
		assert.equal(paper.scoreOf(paperStore.attempt(courseId, id)!)!.points, 4);
		assert.equal(papersLeftOf(courseId, "2026-01-01").left.length, 1, "a part is not the paper");
	});

	/** Start an attempt that began `ago` minutes ago. */
	const begin = async (rules: object, ago: number, minutes = 60) => {
		const { courseId, paperId } = await ready();
		const started = exam.startAttempt(courseId, paperId, { minutes, rules });
		assert.ok(started.ok);
		paperStore.saveAttempt({ ...started.value, startedAt: new Date(Date.now() - ago * 60_000).toISOString() });
		return { courseId, paperId, id: started.value.id };
	};
	const grade = async (courseId: string, id: string) => {
		assert.ok(exam.submitAttempt(courseId, id).ok);
		await settled(() => paperStore.attempt(courseId, id)!.status === "graded");
		const attempt = paperStore.attempt(courseId, id)!;
		return { attempt, problems: concludedProblemsOf(chatStore.getChat(attempt.chatId!)!.messages, attempt.chatId!) };
	};

	it("a blank task is a miss only when there was time for it", async () => {
		for (const [rules, ago, missed] of [[{}, 10, ["sk_b"]], [{}, 61, []], [{ clock: false }, 600, ["sk_b"]]] as const) {
			const { courseId, id } = await begin(rules, ago);
			await exam.saveAnswer(courseId, id, { taskId: "t1", text: "x = 3" });
			const { attempt, problems } = await grade(courseId, id);
			assert.equal(attempt.results!.t2!.points, 0);
			assert.deepEqual(openMisses(problems).flatMap((m) => m.skills), missed, JSON.stringify([rules, ago]));
			assert.deepEqual(chatStore.getChat(attempt.chatId!)!.course!.skillIds, missed.length > 0 ? ["sk_a", "sk_b"] : ["sk_a"]);
		}
	});

	it("an exam that does not count leaves the skills alone", async () => {
		const { courseId, paperId, id } = await begin({ counts: false }, 10);
		await exam.saveAnswer(courseId, id, { taskId: "t1", text: "x = 3" });
		await exam.saveAnswer(courseId, id, { taskId: "t2", text: "wrong" });
		const { attempt, problems } = await grade(courseId, id);
		assert.equal(paper.scoreOf(attempt)!.points, 7);
		assert.deepEqual(problems, []);
		assert.equal(courses.courseView(courseId)!.skills.find((s) => s.id === "sk_a")!.learned, false);
		assert.equal(exam.paperView(courseId, paperId)!.taken.length, 3, "it is taken all the same");
	});

	it("a pause stops the clock, only where it is allowed", async () => {
		const strict = await begin({}, 10);
		assert.equal(exam.pauseAttempt(strict.courseId, strict.id, true).ok, false);
		const { courseId, id } = await begin({ pause: true }, 50);
		assert.ok(exam.pauseAttempt(courseId, id, true).ok);
		assert.equal((await exam.saveAnswer(courseId, id, { taskId: "t1", text: "x" })).ok, false, "no work while it is paused");
		paperStore.saveAttempt({ ...paperStore.attempt(courseId, id)!, pausedAt: new Date(Date.now() - 30 * 60_000).toISOString() });
		assert.equal(Math.round(paper.timeLeft(paperStore.attempt(courseId, id)!, Date.now()) / 60_000), 40, "50 of 60 minutes gone, 30 of them paused");
		assert.ok(exam.pauseAttempt(courseId, id, false).ok);
		const after = paperStore.attempt(courseId, id)!;
		assert.equal(after.pausedAt, undefined);
		assert.equal(Math.round(after.pausedMs! / 60_000), 30);
		await exam.saveAnswer(courseId, id, { taskId: "t1", text: "x = 3" });
		const { attempt } = await grade(courseId, id);
		assert.equal(Math.round(chatStore.getChat(attempt.chatId!)!.course!.paper!.time!.pausedMs! / 60_000), 30, "a pause is not study time");
	});

	it("one that hands itself in was over when its time was", async () => {
		const { courseId, id } = await begin({ autoHandIn: true }, 600);
		await exam.saveAnswer(courseId, id, { taskId: "t1", text: "x = 3" });
		const { attempt } = await grade(courseId, id);
		assert.equal(Math.round((Date.parse(attempt.submittedAt!) - Date.parse(attempt.startedAt)) / 60_000), 60);
		assert.equal(attempt.results!.t2!.outOfTime, true);
	});

	const back = (courseId: string, id: string) => settled(() => paperStore.attempt(courseId, id)!.status !== "grading");
	const rewind = (courseId: string, id: string, change: (a: PaperAttempt) => Partial<PaperAttempt>) => { const a = paperStore.attempt(courseId, id)!; paperStore.saveAttempt({ ...a, ...change(a) }); };
	const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
	const minutesLeft = (courseId: string, id: string) => Math.round(paper.timeLeft(paperStore.attempt(courseId, id)!, Date.now()) / 60_000);

	it("one problem at a time: each has its points before the next, and the clock stops in between", async () => {
		const { courseId, paperId, id } = await begin({ oneByOne: true, pause: true }, 0);
		rewind(courseId, id, () => ({ startedAt: ago(30), pausedAt: ago(30) }));
		assert.equal(minutesLeft(courseId, id), 60, "the clock starts with the first problem");
		assert.equal(exam.pauseAttempt(courseId, id, false).ok, false, "only opening a problem starts it");
		assert.ok(exam.openTask(courseId, id, "t1").ok);
		rewind(courseId, id, (a) => ({ startedAt: ago(40), pausedMs: a.pausedMs! })); // ten minutes of work
		await exam.saveAnswer(courseId, id, { taskId: "t1", text: "x = 3" });
		assert.deepEqual(exam.paperView(courseId, paperId)!.solutions, {}, "no solution before it is handed in");
		assert.ok(exam.handInTask(courseId, id, "t1").ok);
		await back(courseId, id);
		const first = paperStore.attempt(courseId, id)!;
		assert.deepEqual([first.status, first.submittedAt, first.chatId, Object.keys(first.results!)], ["running", undefined, undefined, ["t1"]]);
		assert.deepEqual(Object.keys(exam.paperView(courseId, paperId)!.solutions), ["t1"]);
		assert.equal((await exam.saveAnswer(courseId, id, { taskId: "t1", text: "late" })).ok, false);
		assert.equal(exam.openTask(courseId, id, "t1").ok, false);
		rewind(courseId, id, () => ({ startedAt: ago(100), pausedAt: ago(60) })); // an hour with the solution
		assert.equal(minutesLeft(courseId, id), 50);
		assert.equal(courses.courseView(courseId)!.skills.find((s) => s.id === "sk_a")!.learned, false, "nothing counts before the end");

		assert.ok(exam.openTask(courseId, id, "t2").ok);
		assert.equal(minutesLeft(courseId, id), 50);
		assert.ok(exam.handInTask(courseId, id, "t2").ok, "a blank one too");
		await back(courseId, id);
		assert.equal(paperStore.attempt(courseId, id)!.results!.t2!.outOfTime, undefined);
		assert.ok(exam.openTask(courseId, id, "t3").ok);
		await exam.saveAnswer(courseId, id, { taskId: "t3", text: "wrong" });
		assert.ok(exam.handInTask(courseId, id, "t3").ok);
		await settled(() => paperStore.attempt(courseId, id)!.status === "graded");
		const attempt = paperStore.attempt(courseId, id)!;
		assert.ok(attempt.submittedAt && attempt.betweenMs! >= 60 * 60_000 && attempt.betweenMs! <= attempt.pausedMs!);
		const problems = concludedProblemsOf(chatStore.getChat(attempt.chatId!)!.messages, attempt.chatId!);
		assert.deepEqual(openMisses(problems).flatMap((m) => m.skills), ["sk_b"]);
	});

	it("one problem at a time can end early, and a problem that fails is graded again", async () => {
		const { courseId, id } = await begin({ oneByOne: true }, 0);
		const whole = await begin({}, 0);
		assert.equal(exam.handInTask(whole.courseId, whole.id, "t1").ok, false, "a whole exam is handed in as one");
		assert.ok(exam.openTask(courseId, id, "t1").ok);
		await exam.saveAnswer(courseId, id, { taskId: "t1", text: "x = 3" });
		failing = 2;
		assert.ok(exam.handInTask(courseId, id, "t1").ok);
		await back(courseId, id);
		assert.match(paperStore.attempt(courseId, id)!.error!, /could not be graded/);
		assert.equal(paperStore.attempt(courseId, id)!.results?.t1, undefined);
		assert.equal((await exam.saveAnswer(courseId, id, { taskId: "t1", text: "better" })).ok, false, "it stays closed");
		failing = 0;
		assert.ok(exam.handInTask(courseId, id, "t1").ok);
		await back(courseId, id);
		assert.ok(paperStore.attempt(courseId, id)!.results!.t1);
		const { attempt, problems } = await grade(courseId, id);
		assert.deepEqual(Object.keys(attempt.results!).sort(), ["t1", "t2", "t3"]);
		assert.deepEqual(openMisses(problems).flatMap((m) => m.skills), ["sk_b"], "there was time for the rest");
	});

	it("two devices keep what each of them handed in", () => {
		const base: PaperAttempt = { id: "a", paperId: "p", courseId: "c", taskIds: ["t1", "t2"], minutes: 60, startedAt: "2026-01-01T10:00:00Z", updatedAt: "2026-01-01T10:10:00Z", status: "running", answers: { t1: { text: "handed in", at: "2026-01-01T10:01:00Z" } }, handed: { t1: { at: "2026-01-01T10:02:00Z" } }, results: { t1: { points: 1, max: 1, verdict: "" } }, pausedAt: "2026-01-01T10:02:00Z" };
		const { handed: _h, results: _r, pausedAt: _p, ...plain } = base;
		const other: PaperAttempt = { ...plain, updatedAt: "2026-01-01T10:20:00Z", current: "t1", answers: { t1: { text: "later", at: "2026-01-01T10:15:00Z" } } };
		const merged = paper.mergeAttempts(base, other);
		assert.deepEqual([merged.answers.t1!.text, merged.current, Object.keys(merged.results!), merged.pausedAt !== undefined], ["handed in", undefined, ["t1"], true]);
	});

	it("a made-up exam keeps the length and leaves out what does not hold", async () => {
		const { courseId, paperId } = await ready();
		type Write = typeof exam.paperAgents.write;
		let given: Parameters<Write>[0] | undefined;
		const words = (n: number, w: string) => Array.from({ length: n }, (_, i) => `${w}${"abcdefghij"[i % 10]}`).join(" ");
		exam.paperAgents.write = (async (input) => { given = input; return [
			{ label: "1a", points: 5, text: "Find $x$.", solution: "s1", skills: ["sk_a", "sk_unknown"] },
			{ label: "1b", points: 5, text: `Unsound ${words(3, "q")}`, solution: "s2", skills: ["sk_b"] },
			{ label: "2", points: 9, text: `Show that ${words(5, "z")}`, solution: "s3", skills: [] },
		]; }) as Write;
		const rewrites: string[] = [];
		exam.paperAgents.rewrite = (async ({ task: x, problem }) => { rewrites.push(`${x.label} ${/almost the same/.test(problem) ? "same" : "wrong"}`); return x.label === "1a" ? { text: "Find the largest root of $x^2-5x+6$.", solution: "3" } : { text: "Unsound again", solution: "?" }; }) as typeof exam.paperAgents.rewrite;
		exam.paperAgents.check = (async ({ statement }) => ({ by: "model", agrees: !/Unsound/.test(statement), note: "It got 4" })) as typeof exam.paperAgents.check;

		assert.equal(exam.makeExam(courseId, []).ok, false);
		const made = exam.makeExam(courseId, [paperId, "pap_gone"]);
		assert.ok(made.ok);
		assert.equal(exam.makeExam(courseId, [paperId]).ok, false, "one at a time");
		await settled(() => paperStore.paper(courseId, made.value.id)!.status !== "reading");
		const p = paperStore.paper(courseId, made.value.id)!;
		assert.deepEqual([p.status, p.title, p.made], ["ready", "Practice exam 1", { from: [{ id: paperId, title: "Exam 2025" }], leftOut: 1 }], p.error);
		assert.deepEqual(rewrites.sort(), ["1a same", "1b wrong", "1b wrong"]);
		assert.deepEqual(p.tasks.map((x) => [x.label, x.skillIds]), [["1a", ["sk_a"]], ["2", []]]);
		assert.equal(p.minutes, 85, "the old one's 120, less what was left out");
		assert.deepEqual([given!.shape.points, given!.shape.tasks.typical, given!.shape.minutes], [20, 3, 120]);
		assert.deepEqual(given!.topics, [{ skill: "sk_b", percent: 30 }, { skill: "sk_a", percent: 20 }]);
		// it is a paper like any other: hidden solutions, and the real one is offered before it
		assert.deepEqual(exam.paperView(courseId, p.id)!.solutions, {});
		assert.deepEqual(papersLeftOf(courseId, formatLocalDate(new Date())).left.map((x) => x.title), ["Exam 2025", "Practice exam 1"]);
		assert.deepEqual(exam.paperList(courseId)!.papers.map((x) => [x.made, x.model]), [[undefined, true], [true, undefined]]);
		assert.equal(exam.makeExam(courseId, [p.id]).ok, false, "never after a made-up one");
		assert.ok(exam.startAttempt(courseId, p.id, {}).ok);
		// the next one is told what the first asked
		assert.ok(exam.makeExam(courseId, [paperId]).ok);
		await settled(() => paperStore.papers(courseId).length === 3 && paperStore.papers(courseId).every((x) => x.status !== "reading"));
		assert.deepEqual(given!.used.map((u) => u.exam), ["Practice exam 1", "Practice exam 1"]);
		assert.ok(paperStore.papers(courseId).some((x) => x.title === "Practice exam 2"));
	});

	it("a task nobody can make new is left out, and does not cost the exam", async () => {
		const { courseId, paperId } = await ready();
		const { rewrite } = exam.paperAgents;
		exam.paperAgents.write = (async () => [
			{ label: "1", points: 5, text: "Find $x$.", solution: "s1", skills: [] },
			{ label: "2", points: 5, text: "Prove that the sum converges", solution: "s2", skills: [] },
		]) as typeof exam.paperAgents.write;
		let known: string[] = [];
		exam.paperAgents.rewrite = (async (input) => { known = input.known.map((k) => k.text); return null; }) as typeof exam.paperAgents.rewrite;
		exam.paperAgents.check = (async () => ({ by: "model", agrees: true })) as typeof exam.paperAgents.check;
		const made = exam.makeExam(courseId, [paperId]);
		assert.ok(made.ok);
		await settled(() => paperStore.paper(courseId, made.value.id)!.status !== "reading");
		const p = paperStore.paper(courseId, made.value.id)!;
		assert.deepEqual([p.status, p.tasks.map((x) => x.label), p.made!.leftOut], ["ready", ["2"], 1], p.error);
		assert.ok(known.includes("Prove that the sum converges"), "nor may it repeat another task of the same exam");
		exam.paperAgents.rewrite = rewrite;
	});

	it("a made-up exam that fails says why and can be tried again", async () => {
		const { courseId, paperId } = await ready();
		exam.paperAgents.write = (async () => { throw new Error("The exam did not come out at the right length"); }) as typeof exam.paperAgents.write;
		const made = exam.makeExam(courseId, [paperId]);
		assert.ok(made.ok);
		await settled(() => paperStore.paper(courseId, made.value.id)!.status === "failed");
		assert.match(paperStore.paper(courseId, made.value.id)!.error!, /right length/);
		exam.paperAgents.write = (async () => [{ label: "1", points: 1, text: "Something new altogether", solution: "s", skills: [] }]) as typeof exam.paperAgents.write;
		exam.paperAgents.check = (async () => ({ by: "model", agrees: true })) as typeof exam.paperAgents.check;
		assert.ok(exam.rereadPaper(courseId, made.value.id).ok);
		await settled(() => paperStore.paper(courseId, made.value.id)!.status === "ready");
		assert.equal(paperStore.paper(courseId, made.value.id)!.tasks[0]!.points, 20, "the points are the old exam's");
	});

	it("one exact task is a posed problem with its solution", async () => {
		const { courseId, paperId } = await ready();
		const made = await exam.practiceTask(courseId, paperId, "t2");
		assert.ok(made.ok);
		const chat = chatStore.getChat(made.value.id)!;
		const pose = chat.messages.flatMap((m) => ((m as { content?: unknown }).content as Array<{ name?: string; arguments?: { statement: string; modelSolution: string } }>)).find((b) => b?.name === "problem")!;
		assert.match(pose.arguments!.statement, /Find \$y\$/);
		assert.equal(pose.arguments!.modelSolution, "Solution of 1b");
		assert.deepEqual(chat.course!.skillIds, ["sk_b"]);
		await exam.practiceTask(courseId, paperId, "t2");
		assert.equal(asked.filter((a) => a === "solve 1b").length, 1, "the solution is written once");
	});

	it("an attempt can be given up, and a paper goes with its course", async () => {
		const { courseId, paperId } = await ready();
		const id = (exam.startAttempt(courseId, paperId, {}) as { value: PaperAttempt }).value.id;
		assert.ok(exam.discardAttempt(courseId, id).ok);
		assert.equal(exam.paperView(courseId, paperId)!.attempts.length, 0);
		courses.deleteCourse(courseId);
		assert.deepEqual(paperStore.papers(courseId), []);
	});

	it("the last week offers the paper", async () => {
		const { courseId, paperId } = await ready();
		// what is known counts from a part of it; the rest is still to take
		const id = (exam.startAttempt(courseId, paperId, { taskIds: ["t1", "t2"] }) as { value: PaperAttempt }).value.id;
		for (const taskId of ["t1", "t2"]) await exam.saveAnswer(courseId, id, { taskId, text: "right" });
		exam.submitAttempt(courseId, id);
		await settled(() => paperStore.attempt(courseId, id)!.status === "graded");
		paperStore.saveAttempt({ ...paperStore.attempt(courseId, id)!, submittedAt: "2026-01-01T10:00:00Z" });
		const { addDays } = await import("../src/core/study-plan.ts");
		courseStore.updateCourse(courseId, { examDate: addDays(formatLocalDate(new Date()), 4) });
		const mine = courses.todayOverview().courses.find((c) => c.courseId === courseId)!;
		assert.deepEqual([mine.final?.kind, mine.final?.paper?.title, mine.lessons.length], ["paper", "Exam 2025", 0]);
	});
});
