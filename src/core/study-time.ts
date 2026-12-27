/**
 * Study time, measured (docs/student-tools.md 2). PURE, browser-safe.
 *
 * Nothing is stored: a session's own timestamps say how long the learner was at it. A pause is not study, so a gap between
 * two messages counts up to a cap: longer before the learner's own message (they were working on paper) than before the
 * tutor's. From them come the minutes studied per day, how long this learner's problems and lessons really take, and so how
 * much fits in the time they have.
 */

import type { ToolResultMessage } from "@earendil-works/pi-ai";
import { DIFFICULTIES, difficultyInfo, type Difficulty } from "./difficulty.ts";
import { PRACTICE_PROBLEM_TOOL, type LhMessage } from "./native-messages.ts";
import type { Pace } from "./pace.ts";
import { formatLocalDate } from "./schedule.ts";

const MIN = 60_000;
/** The longest pause that still counts, before the learner's message and before the tutor's. */
export const LEARNER_GAP_MS = 20 * MIN;
export const TUTOR_GAP_MS = 5 * MIN;

type Stamped = { role?: string; customType?: string; timestamp?: number };

const isLearner = (m: Stamped) => m.role === "user" || m.role === "custom" || m.role === "toolResult";

/** An exam taken on the clock at the start of a session (core/exam-paper.ts): when it was handed in, and the time it had. */
export interface ExamTime { until: number; minutes: number; /** Pauses, which are not work. */ pausedMs?: number }

/** The counted time between each two messages: when it ended, and how long. An exam counts by its clock, as nobody writes a
 *  message while they work on one; half over its time at most, for the paper that was left open overnight. */
function spans(messages: readonly LhMessage[], exam?: ExamTime): Array<{ at: number; ms: number }> {
	const out: Array<{ at: number; ms: number }> = [];
	let before: number | null = null;
	const start = (messages[0] as Stamped | undefined)?.timestamp;
	if (exam && typeof start === "number" && exam.until > start) {
		out.push({ at: exam.until, ms: Math.max(0, Math.min(exam.until - start - (exam.pausedMs ?? 0), exam.minutes * 1.5 * MIN)) });
		before = exam.until;
	}
	for (const m of messages as readonly Stamped[]) {
		const at = m.timestamp;
		if (typeof at !== "number" || !Number.isFinite(at)) continue;
		if (before !== null && at > before) out.push({ at, ms: Math.min(at - before, isLearner(m) ? LEARNER_GAP_MS : TUTOR_GAP_MS) });
		before = before === null ? at : Math.max(before, at);
	}
	return out;
}

/** Minutes at work in one session, by local date. */
export function activeMinutesByDay(messages: readonly LhMessage[], exam?: ExamTime): Record<string, number> {
	const out: Record<string, number> = {};
	for (const s of spans(messages, exam)) {
		const day = formatLocalDate(new Date(s.at));
		out[day] = (out[day] ?? 0) + s.ms / MIN;
	}
	return out;
}

/** Minutes at work in one session, all days together. */
export const activeMinutes = (messages: readonly LhMessage[]): number => spans(messages).reduce((n, s) => n + s.ms, 0) / MIN;

/** From each posed problem to the learner's first submission on it, in minutes. Longer than an hour was a break. */
export function firstAnswerMinutes(messages: readonly LhMessage[]): number[] {
	const out: number[] = [];
	let posed: number | null = null;
	for (const m of messages as readonly Stamped[]) {
		const at = m.timestamp;
		if (typeof at !== "number") continue;
		if (m.role === "toolResult") {
			const r = m as unknown as ToolResultMessage;
			if (r.toolName === PRACTICE_PROBLEM_TOOL && !r.isError) posed = at;
		} else if (posed !== null && m.role === "custom" && m.customType === "practice-thinking") {
			const minutes = (at - posed) / MIN;
			if (minutes >= 0.2 && minutes <= 60) out.push(minutes);
			posed = null;
		}
	}
	return out;
}

/** What one session says about the learner's time. */
export interface SessionTime {
	days: Record<string, number>;
	/** First answers, each against what its difficulty promises. */
	problemRatios: number[];
	/** A finished lesson's whole length, at its pace. */
	lesson?: { pace: Pace; minutes: number };
}

/** The learner's own numbers, from every course session. */
export interface LearnerTimes {
	/** How long their problems take against what the difficulty says: 1.5 = half again as long. 1 until there are enough. */
	factor: number;
	/** How many problems it rests on. */
	problems: number;
	lesson: Record<Pace, number>;
	/** The lesson lengths are their own, not the starting guess. */
	lessonMeasured: boolean;
	days: Record<string, number>;
}

/** Until the learner has finished some lessons: a guess per pace. */
export const LESSON_MINUTES: Record<Pace, number> = { thorough: 40, efficient: 25, crash: 15 };
const ENOUGH_PROBLEMS = 5;
const ENOUGH_LESSONS = 3;
const RECENT = 24;

const median = (xs: readonly number[]): number => {
	const s = [...xs].sort((a, b) => a - b);
	const mid = s.length >> 1;
	return s.length === 0 ? 0 : s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Fold the sessions, oldest first (only the newest problems and lessons count: people get faster). */
export function learnerTimes(sessions: readonly SessionTime[]): LearnerTimes {
	const days: Record<string, number> = {};
	for (const s of sessions) for (const [day, minutes] of Object.entries(s.days)) days[day] = (days[day] ?? 0) + minutes;
	const ratios = sessions.flatMap((s) => s.problemRatios).slice(-RECENT);
	// a lesson at another pace still says how fast this learner is: compare each with its pace's guess
	const lessons = sessions.flatMap((s) => (s.lesson && s.lesson.minutes >= 3 ? [s.lesson.minutes / LESSON_MINUTES[s.lesson.pace]] : [])).slice(-RECENT);
	const measured = lessons.length >= ENOUGH_LESSONS;
	const speed = measured ? clamp(median(lessons), 0.4, 2.5) : 1;
	return {
		factor: ratios.length >= ENOUGH_PROBLEMS ? Math.round(clamp(median(ratios), 0.5, 3) * 10) / 10 : 1,
		problems: ratios.length,
		lesson: { thorough: Math.round(LESSON_MINUTES.thorough * speed), efficient: Math.round(LESSON_MINUTES.efficient * speed), crash: Math.round(LESSON_MINUTES.crash * speed) },
		lessonMeasured: measured,
		days,
	};
}

/** The minutes one problem takes this learner, with the tutor's answer to it. */
export const problemMinutes = (difficulty: Difficulty, factor = 1): number => difficultyInfo(difficulty).minutes * factor + 2;

/** How many problems fit, at least one. */
export const problemsThatFit = (minutes: number, difficulty: Difficulty, factor = 1): number => Math.max(1, Math.floor(minutes / problemMinutes(difficulty, factor)));

/** The lengths the start screen offers. */
export const TIME_CHOICES = [5, 10, 20, 40, 60, 90] as const;

/** Any length a session may be given, in minutes; null for anything else. */
export function parseSessionMinutes(raw: unknown): number | null {
	return typeof raw === "number" && Number.isFinite(raw) && raw >= 5 && raw <= 600 ? Math.round(raw) : null;
}

/** What the tutor is told about time, or "". `used` is rounded to five minutes: it is read every turn, and a changing prompt costs. */
export function timeSection(opts: { minutes?: number; used?: number; difficulty?: Difficulty; times?: Pick<LearnerTimes, "factor" | "problems"> }): string {
	const lines: string[] = [];
	if (opts.minutes !== undefined) {
		const used = Math.floor((opts.used ?? 0) / 5) * 5;
		const left = opts.minutes - used;
		lines.push(`The learner has about ${opts.minutes} minutes for this session${used > 0 ? `, and about ${used} are used` : ""}. Choose what matters most and let the session end on time, on something finished. This overrides covering everything listed.`);
		if (left <= 0) lines.push("The time is up. Finish what is open, say in one or two sentences what was done and what is next, and close the session. Start nothing new unless the learner asks to go on.");
		else if (used > 0 && left <= Math.max(5, opts.minutes * 0.25)) lines.push("It is nearly over: do not start anything that takes more than a few minutes.");
	}
	if (opts.difficulty && opts.times && opts.times.problems > 0 && (opts.times.factor >= 1.4 || opts.times.factor <= 0.6)) {
		const promised = difficultyInfo(opts.difficulty).minutes;
		const real = Math.max(1, Math.round(promised * opts.times.factor));
		lines.push(
			opts.times.factor > 1
				? `Measured on their recent problems: one meant to take ${promised} minutes takes this learner about ${real}. Pose SMALLER problems than you would by feel, so that one really takes about ${promised}: fewer steps, not easier ideas.`
				: `Measured on their recent problems: one meant to take ${promised} minutes takes this learner about ${real}. There is room for a step more in each problem.`,
		);
	}
	return lines.length > 0 ? `<time>\n${lines.join("\n")}\n</time>` : "";
}

/** "45 min", "1 h", "1 h 30 min". */
export function minutesLabel(minutes: number): string {
	const m = Math.max(0, Math.round(minutes));
	const h = Math.floor(m / 60);
	if (h === 0) return `${m} min`;
	return m % 60 === 0 ? `${h} h` : `${h} h ${m % 60} min`;
}
