/**
 * OLD EXAMS AND EXERCISE SHEETS (docs/student-tools.md 1), the pure half: a paper split into its tasks, one attempt at it, which
 * tasks fit in a given time, and the session record a graded attempt becomes. PURE, browser-safe.
 *
 * An attempt is not a chat while it is being worked on: nothing answers, nothing hints. Once graded it is written as an ordinary
 * practice session, one concluded problem per task, so what it says about each skill, the misses that come back as reviews, the
 * sessions list and sync all work as for any other session (core/mastery.ts, core/missed-problems.ts).
 */
import type { SketchRef } from "./contracts.ts";
import type { ExamRules, ExamSetup } from "./exam-setup.ts";
import type { MaterialKind } from "./materials.ts";
import { GRADES, type Grade } from "./mastery.ts";
import { GRADED_CALL, newMessageId, newThinkingMessage, PRACTICE_CONCLUDE_TOOL, PRACTICE_PROBLEM_TOOL, type LhMessage } from "./native-messages.ts";

export type PaperKind = "exam" | "sheet";

/** One task, or one lettered part of a task, as it is given points for. */
export interface PaperTask {
	id: string;
	/** "1a", "2". */
	label: string;
	points: number;
	/** The pages it stands on, 1-based; none for a text source. */
	pages: number[];
	/** Everything needed to solve it, in Markdown with LaTeX. */
	text: string;
	/** It needs a figure or table that the text cannot carry: the page is shown with it. */
	figure?: true;
	skillIds: string[];
	solution?: string;
	/** Who wrote the solution: the course (its solution file) or a model. */
	solutionBy?: "official" | "model";
}

export interface ExamPaper {
	id: string;
	courseId: string;
	title: string;
	kind: PaperKind;
	/** The course source it was read from; none for one the app made. */
	materialId?: string;
	solutionId?: string;
	/** Made by a model after these old exams (core/exam-make.ts), and how many tasks were left out: too close to an old one, or a solution that did not hold. */
	made?: { from: Array<{ id: string; title: string }>; leftOut?: number };
	/** The time an exam gives. */
	minutes?: number;
	/** The paper names no points: every task counts the same. */
	evenPoints?: true;
	tasks: PaperTask[];
	status: "reading" | "ready" | "failed";
	error?: string;
	addedAt: string;
	updatedAt: string;
}

export interface TaskAnswer {
	text: string;
	/** The handwritten page. */
	ink?: SketchRef;
	photos?: SketchRef[];
	/** ISO — when it was last changed. */
	at: string;
}

export interface TaskResult {
	points: number;
	max: number;
	verdict: string;
	/** What the grader read on the handwritten pages. */
	reading?: string;
	grades?: Array<{ skill: string; grade: Grade }>;
	/** Left blank when the time ran out: no points, and nothing said about the skills. */
	outOfTime?: true;
}

export interface PaperAttempt {
	id: string;
	paperId: string;
	courseId: string;
	taskIds: string[];
	minutes: number;
	startedAt: string;
	updatedAt: string;
	answers: Record<string, TaskAnswer>;
	status: "running" | "grading" | "graded";
	/** Handed in: the answers are closed from here on, also while a task still waits for its points. */
	submittedAt?: string;
	results?: Record<string, TaskResult>;
	/** The practice session the graded attempt became. */
	chatId?: string;
	/** Why grading stopped; the work is kept and it can be graded again. */
	error?: string;
	/** How it runs (core/exam-setup.ts); absent on an attempt from before there was a setup. */
	rules?: ExamRules;
	/** The clock is stopped since then. */
	pausedAt?: string;
	/** All pauses that are over, the stops between problems included. */
	pausedMs?: number;
	/** One problem at a time: the problems that are handed in, and so closed. One without a result waits for its points. */
	handed?: Record<string, { at: string; outOfTime?: true }>;
	/** One problem at a time: the problem being worked on. Without one the clock is stopped. */
	current?: string;
	/** The part of `pausedMs` that was between problems. */
	betweenMs?: number;
}

export const DEFAULT_EXAM_MINUTES = 240;
/** A sheet names no time: what one of its tasks is taken to need. */
const SHEET_TASK_MINUTES = 15;
/** Losing more than this share of a task's points is a miss. */
const MISS_SHARE = 0.1;
export const ANSWER_MAX_CHARS = 20_000;
export const ANSWER_MAX_PHOTOS = 8;

const round1 = (n: number) => Math.round(n * 10) / 10;
export const totalPoints = (tasks: ReadonlyArray<{ points: number }>): number => round1(tasks.reduce((n, t) => n + t.points, 0));

/** The whole paper's time. */
export const paperMinutes = (paper: Pick<ExamPaper, "kind" | "minutes" | "tasks">): number =>
	paper.minutes ?? (paper.kind === "exam" ? DEFAULT_EXAM_MINUTES : Math.max(SHEET_TASK_MINUTES, paper.tasks.length * SHEET_TASK_MINUTES));

/** The time some of the tasks get: their share of the points, in steps of five minutes. */
export function minutesFor(paper: Pick<ExamPaper, "kind" | "minutes" | "tasks">, taskIds: readonly string[]): number {
	const chosen = new Set(taskIds);
	const share = totalPoints(paper.tasks.filter((t) => chosen.has(t.id))) / Math.max(1, totalPoints(paper.tasks));
	return Math.max(5, Math.round((paperMinutes(paper) * share) / 5) * 5);
}

/** The tasks for a given time, in the paper's order: those not done before come first, and what does not fit is skipped over. At
 *  least one. */
export function tasksThatFit(paper: Pick<ExamPaper, "kind" | "minutes" | "tasks">, minutes: number, done: ReadonlySet<string> = new Set()): string[] {
	const perPoint = paperMinutes(paper) / Math.max(1, totalPoints(paper.tasks));
	const order = [...paper.tasks.filter((t) => !done.has(t.id)), ...paper.tasks.filter((t) => done.has(t.id))];
	const picked = new Set<string>();
	let used = 0;
	for (const t of order) {
		const need = t.points * perPoint;
		if (used + need > minutes * 1.05) continue;
		picked.add(t.id);
		used += need;
	}
	if (picked.size === 0 && order.length > 0) picked.add([...order].sort((a, b) => a.points - b.points)[0]!.id);
	return paper.tasks.filter((t) => picked.has(t.id)).map((t) => t.id);
}

type Clock = Pick<PaperAttempt, "startedAt" | "minutes" | "rules" | "pausedAt" | "pausedMs">;
/** Milliseconds paused so far, a pause that is on included. */
export const pausedFor = (attempt: Pick<Clock, "pausedAt" | "pausedMs">, now: number): number => (attempt.pausedMs ?? 0) + (attempt.pausedAt ? Math.max(0, now - Date.parse(attempt.pausedAt)) : 0);
/** One problem at a time, and none of them open: the clock waits for the next. */
export const isBetween = (attempt: Pick<PaperAttempt, "rules" | "pausedAt" | "current" | "submittedAt">): boolean => attempt.rules?.oneByOne === true && attempt.pausedAt !== undefined && attempt.current === undefined && attempt.submittedAt === undefined;
/** The attempt with its clock going again. */
export function unpaused(attempt: PaperAttempt, now: number): PaperAttempt {
	const { pausedAt, ...rest } = attempt;
	if (pausedAt === undefined) return attempt;
	const between = isBetween(attempt) ? Math.max(0, now - Date.parse(pausedAt)) : 0;
	return { ...rest, pausedMs: pausedFor(attempt, now), ...(between > 0 || rest.betweenMs ? { betweenMs: (rest.betweenMs ?? 0) + between } : {}) };
}
/** Milliseconds left of an attempt; negative once the time is up, and endless without a clock. */
export const timeLeft = (attempt: Clock, now: number): number => (attempt.rules?.clock === false ? Infinity : Date.parse(attempt.startedAt) + attempt.minutes * 60_000 + pausedFor(attempt, now) - now);
/** Less than this left at the hand-in is as good as nothing. */
const NO_TIME_MS = 60_000;
/** There is no time left to speak of. */
export const noTimeLeft = (attempt: Clock, now: number): boolean => timeLeft(attempt, now) < NO_TIME_MS;
/** The time had run out when it was handed in. */
export const ranOut = (attempt: Clock & Pick<PaperAttempt, "submittedAt">): boolean => attempt.submittedAt !== undefined && noTimeLeft(attempt, Date.parse(attempt.submittedAt));

export const isAnswered = (a: TaskAnswer | undefined): boolean => a !== undefined && (a.text.trim() !== "" || a.ink !== undefined || (a.photos?.length ?? 0) > 0);

export function scoreOf(attempt: Pick<PaperAttempt, "results">): { points: number; max: number; percent: number } | null {
	const results = Object.values(attempt.results ?? {});
	if (results.length === 0) return null;
	const points = round1(results.reduce((n, r) => n + r.points, 0));
	const max = round1(results.reduce((n, r) => n + r.max, 0));
	return { points, max, percent: max > 0 ? Math.round((points / max) * 100) : 0 };
}

export const isMiss = (r: TaskResult): boolean => !r.outOfTime && r.max > 0 && r.points < r.max * (1 - MISS_SHARE);

/** Every task has been graded in some attempt. */
export function takenTasks(attempts: ReadonlyArray<Pick<PaperAttempt, "status" | "results">>): Set<string> {
	return new Set(attempts.filter((a) => a.status === "graded").flatMap((a) => Object.keys(a.results ?? {})));
}

/** A grader's points, held to the task: halves, never more than it gives. */
export const clampPoints = (points: number, max: number): number => Math.min(max, Math.max(0, Math.round((Number.isFinite(points) ? points : 0) * 2) / 2));

// ─── finding papers among the sources ───────────────────────────────────────

const SOLUTION = /(l[øo]sning|fasit|solution|answer|sensorveil|(^|[^a-zæøå])lf([^a-zæøå]|$))/i;
const EXAM = /(eksamen|exam|midterm|midtveis|kont(inuasjon)?[^a-z]|final|prøve)/i;
const SHEET = /([øo]ving|exercise|problem ?set|assignment|oppgave|homework|sheet)/i;

export const looksLikeSolution = (name: string): boolean => SOLUTION.test(name);
export const looksLikePaper = (name: string): boolean => !looksLikeSolution(name) && (EXAM.test(name) || SHEET.test(name));

/** The solution that belongs to a paper, by name: the most words and numbers in common, and never another year's. */
export function solutionFor<T extends { id: string; name: string }>(paper: T, sources: readonly T[]): T | undefined {
	const words = (name: string) => new Set(name.toLowerCase().replace(/\.[a-z0-9]+$/, "").split(/[^a-z0-9æøå]+|(?<=[a-zæøå])(?=\d)/).filter((w) => w !== "" && !SOLUTION.test(w)));
	const mine = words(paper.name);
	const numbers = [...mine].filter((w) => /^\d+$/.test(w));
	const scored = sources
		.filter((s) => s.id !== paper.id && looksLikeSolution(s.name))
		.map((s) => { const theirs = words(s.name); return { s, fits: numbers.every((n) => theirs.has(n)), common: [...mine].filter((w) => theirs.has(w)).length }; })
		.filter((x) => x.fits && x.common > 0)
		.sort((a, b) => b.common - a.common);
	return scored[0]?.s;
}

// ─── a task as a problem ────────────────────────────────────────────────────

/** The task as a posed problem's statement: its text, and where it stands, which the chat opens beside itself. */
export function taskStatement(paper: Pick<ExamPaper, "title">, task: PaperTask, sourceName?: string): string {
	const name = (sourceName ?? paper.title).replace(/\.[a-z0-9]{1,5}$/i, "");
	const where = task.pages.length > 0 ? `${name}, p. ${task.pages[0]}` : name;
	return `**${paper.title}, task ${task.label}** (${task.points} ${task.points === 1 ? "point" : "points"})\n\n${task.text}\n\n${task.figure ? `The figure is on the page (${where}).` : `(${where})`}`;
}

export const NO_SOLUTION = "No solution came with this task.";

type ToolCallBlock = { type: "toolCall"; id: string; name: string; arguments: Record<string, unknown> };

function calls(blocks: ToolCallBlock[], timestamp: number): LhMessage {
	return {
		id: newMessageId(), role: "assistant", content: blocks, api: "app", provider: "app", model: "exam-paper",
		usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
		stopReason: "toolUse", timestamp,
	} as unknown as LhMessage;
}
const resultOf = (toolCallId: string, toolName: string, text: string, timestamp: number, details?: unknown): LhMessage =>
	({ id: newMessageId(), role: "toolResult", toolCallId, toolName, content: [{ type: "text", text }], isError: false, timestamp, ...(details !== undefined ? { details } : {}) }) as unknown as LhMessage;
const callId = (what: string, attempt: string, task: string, prefix = `call_${what}_`) => `${prefix}${attempt}_${task}`.replace(/[^A-Za-z0-9_-]/g, "_");

export const problemCall = (paper: ExamPaper, task: PaperTask, sourceName?: string) => ({
	statement: taskStatement(paper, task, sourceName),
	mode: "composition",
	modelSolution: task.solution ?? NO_SOLUTION,
	...(task.skillIds.length > 0 ? { skills: task.skillIds } : {}),
});

/** One exact task, posed and waiting for the learner. */
export function posedTaskMessages(paper: ExamPaper, task: PaperTask, now: number, sourceName?: string): LhMessage[] {
	const id = callId("task", newMessageId(), task.id);
	return [
		{ id: newMessageId(), role: "user", content: `Task ${task.label} from ${paper.title}`, timestamp: now } as unknown as LhMessage,
		calls([{ type: "toolCall", id, name: PRACTICE_PROBLEM_TOOL, arguments: problemCall(paper, task, sourceName) }], now),
		resultOf(id, PRACTICE_PROBLEM_TOOL, "Problem posed. End your turn: the learner works on it now.", now),
	];
}

/** Whether a graded task says anything about the skills. A task that is not tagged with any counts for nothing anywhere. */
export const countsTask = (attempt: Pick<PaperAttempt, "rules" | "results">, taskId: string): boolean => attempt.rules?.counts !== false && !attempt.results?.[taskId]?.outOfTime;

/** The session a graded attempt becomes: each task posed, the learner's work, and its conclusion, in the order they were worked on. */
export function attemptMessages(paper: ExamPaper, attempt: PaperAttempt, sourceName?: string): LhMessage[] {
	const start = Date.parse(attempt.startedAt);
	const end = Date.parse(attempt.submittedAt ?? attempt.updatedAt);
	const at = (id: string) => { const t = Date.parse(attempt.handed?.[id]?.at ?? attempt.answers[id]?.at ?? ""); return Number.isFinite(t) ? Math.min(end, Math.max(start, t)) : end; };
	const tasks = paper.tasks.filter((t) => attempt.taskIds.includes(t.id) && attempt.results?.[t.id]).sort((a, b) => at(a.id) - at(b.id));
	const score = scoreOf(attempt);
	const out: LhMessage[] = [{ id: newMessageId(), role: "user", content: `I took ${tasks.length === paper.tasks.length ? "" : "part of "}${paper.title} on my own, without hints${attempt.rules?.oneByOne ? ", one problem at a time, and saw each solution before the next" : ""}${score ? `: ${score.points} of ${score.max} points` : ""}.`, timestamp: start } as unknown as LhMessage];
	let clock = start;
	for (const task of tasks) {
		const answer = attempt.answers[task.id];
		const result = attempt.results![task.id]!;
		const problem = callId("exam", attempt.id, task.id);
		// each task its own moment: what a grade did to the skills is found by its time, and blank tasks share the hand-in's
		const when = Math.max(clock + 1, at(task.id));
		out.push(calls([{ type: "toolCall", id: problem, name: PRACTICE_PROBLEM_TOOL, arguments: problemCall(paper, countsTask(attempt, task.id) ? task : { ...task, skillIds: [] }, sourceName) }], clock), resultOf(problem, PRACTICE_PROBLEM_TOOL, "Problem posed.", clock));
		const pages = [...(answer?.ink ? [answer.ink] : []), ...(answer?.photos ?? [])];
		if (isAnswered(answer)) {
			out.push({ ...newThinkingMessage(problem, answer!.text, pages[0]), timestamp: when } as LhMessage);
			for (const page of pages.slice(1)) out.push({ ...newThinkingMessage(problem, "", page), timestamp: when } as LhMessage);
			// the grader's reading stands for the tutor's: what the pages say is settled before the talk about them begins
			pages.forEach((page, i) => {
				const read = callId(`read${i}`, attempt.id, task.id);
				out.push(calls([{ type: "toolCall", id: read, name: "read_sketch", arguments: { sketchId: page.id, reading: i === 0 ? result.reading || "(nothing legible)" : "(read together with the first page)", uncertain: [] } }], when), resultOf(read, "read_sketch", "ok", when));
			});
		}
		const conclude = callId("graded", attempt.id, task.id, GRADED_CALL);
		const missed = isMiss(result);
		const counts = countsTask(attempt, task.id);
		out.push(
			calls([{ type: "toolCall", id: conclude, name: PRACTICE_CONCLUDE_TOOL, arguments: { outcome: !isAnswered(answer) ? "surrendered" : missed ? "movedOn" : "solved", verdict: `${result.points} of ${result.max} points. ${result.verdict}`, rung: null, missClass: null, retest: missed && counts } }], when),
			resultOf(conclude, PRACTICE_CONCLUDE_TOOL, "Problem concluded.", when, { grades: counts ? (result.grades ?? []) : [] }),
		);
		clock = when;
	}
	return out;
}

/** The first message to the tutor about a graded attempt. */
export const reviewPrompt = (paper: Pick<ExamPaper, "title">): string => `Go through what I got wrong on ${paper.title} with me, the most points first. One task at a time: show me where it broke, let me fix it, then take the next.`;

export const isGrade = (v: unknown): v is Grade => (GRADES as readonly unknown[]).includes(v);

/** Two devices' copies of one attempt: every task keeps its newest answer until it is handed in, and the copy that is furthest wins. */
export function mergeAttempts(a: PaperAttempt, b: PaperAttempt): PaperAttempt {
	const rank = (x: PaperAttempt) => (x.status === "graded" ? 3 : x.status === "grading" && x.submittedAt ? 2 : x.submittedAt ? 1 : 0);
	const [first, second] = rank(a) !== rank(b) ? (rank(a) > rank(b) ? [a, b] : [b, a]) : a.updatedAt >= b.updatedAt ? [a, b] : [b, a];
	if (rank(first) > 0) return first;
	const answers = { ...second.answers };
	for (const [id, answer] of Object.entries(first.answers)) if (!answers[id] || answers[id].at <= answer.at) answers[id] = answer;
	// a problem that is handed in keeps the answer it was handed in with
	const handed = { ...second.handed, ...first.handed };
	for (const id of Object.keys(handed)) { const kept = (first.handed?.[id] ? first : second).answers[id]; if (kept) answers[id] = kept; else delete answers[id]; }
	const results = { ...second.results, ...first.results };
	const pausedMs = Math.max(first.pausedMs ?? 0, second.pausedMs ?? 0);
	const { current, ...rest } = first;
	const open = current !== undefined && !handed[current];
	return {
		...rest, answers, ...(pausedMs > 0 ? { pausedMs } : {}), ...(Object.keys(handed).length > 0 ? { handed } : {}), ...(Object.keys(results).length > 0 ? { results } : {}),
		...(open ? { current } : current !== undefined ? { pausedAt: first.pausedAt ?? first.updatedAt } : {}),
	};
}

// ─── what the pages are given ───────────────────────────────────────────────

export interface PaperRow {
	id: string; title: string; kind: ExamPaper["kind"]; status: ExamPaper["status"]; error?: string;
	/** Made by the app after old ones, or an old one that a new one can be made from. */
	made?: true; model?: true;
	tasks: number; points: number; minutes: number; taken: number;
	running?: { id: string; startedAt: string; minutes: number };
	best?: { points: number; max: number; percent: number };
}
export interface PaperList {
	papers: PaperRow[];
	/** Sources that look like papers and are not here yet, each with the solution that seems to be its own. */
	found: Array<{ id: string; name: string; solutionId?: string; solutionName?: string }>;
	/** Every source a paper can be read from. */
	sources: Array<{ id: string; name: string }>;
}

export interface PaperView {
	/** Without the solutions, which only a graded attempt shows. */
	paper: ExamPaper;
	courseTitle: string;
	source?: { owner: string; id: string; name: string; kind: MaterialKind; pages?: number };
	skills: Record<string, string>;
	attempts: PaperAttempt[];
	/** Tasks graded before, in any attempt. */
	taken: string[];
	/** Solutions of the tasks a graded attempt covered. */
	solutions: Record<string, { text: string; by: "official" | "model" }>;
	/** How far the grading running now has come. */
	grading?: { done: number; of: number };
	/** How exams are taken and graded, the same for every course. */
	setup: ExamSetup;
}
