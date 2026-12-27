/**
 * The study plan (docs/student-tools.md 3 and 4): the learner's study days, shared across all their courses until the last
 * exam. PURE, browser-safe.
 *
 * Derived, never stored: every reading plans again from today with what is left, so a missed day needs no repair. It is spread
 * over the days that remain, and the plan says when they are too few. Only the wishes are stored: which days, how long, which
 * hours, and single days that differ.
 *
 * How a day is filled: what is due for review first, then hand-ins and lessons, always for the course that is furthest behind
 * what its own date asks. The last week before an exam moves from new lessons to mixed problems and old papers.
 */

import { CARDS_PER_MINUTE } from "./cards.ts";
import { TODAY_MAX_LESSONS } from "./exam-plan.ts";
import { formatLocalDate } from "./schedule.ts";
import type { TodayStudy } from "./contracts.ts";

// ─── the wishes ─────────────────────────────────────────────────────────────

export interface StudySettings {
	/** Minutes for Monday to Sunday; 0 is a day off. */
	minutes: number[];
	/** The hours studying may lie in, "HH:MM". */
	from: string;
	to: string;
	/** Single days that differ, by date. */
	overrides?: Record<string, number>;
}

export const STUDY_MAX_MINUTES = 720;
export const DEFAULT_STUDY: StudySettings = { minutes: [0, 0, 0, 0, 0, 0, 0], from: "08:00", to: "21:00" };

const clock = (raw: unknown): string | null => (typeof raw === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(raw) ? raw : null);
const minutesOf = (raw: unknown): number | null => (typeof raw === "number" && Number.isFinite(raw) && raw >= 0 && raw <= STUDY_MAX_MINUTES ? Math.round(raw) : null);
/** "08:30" as minutes after midnight. */
export const clockMinutes = (c: string): number => Number(c.slice(0, 2)) * 60 + Number(c.slice(3, 5));

/** Settings from a file or a request; null when they are not settings. Days gone by are dropped from the exceptions. */
export function sanitizeStudySettings(raw: unknown, today?: string): StudySettings | null {
	if (typeof raw !== "object" || raw === null) return null;
	const r = raw as Record<string, unknown>;
	if (!Array.isArray(r.minutes) || r.minutes.length !== 7) return null;
	const minutes = r.minutes.map(minutesOf);
	const from = clock(r.from) ?? DEFAULT_STUDY.from;
	const to = clock(r.to) ?? DEFAULT_STUDY.to;
	if (minutes.some((m) => m === null) || clockMinutes(to) - clockMinutes(from) < 30) return null;
	const overrides: Record<string, number> = {};
	if (typeof r.overrides === "object" && r.overrides !== null) {
		for (const [date, value] of Object.entries(r.overrides)) {
			const m = minutesOf(value);
			if (/^\d{4}-\d{2}-\d{2}$/.test(date) && m !== null && (today === undefined || date >= today)) overrides[date] = m;
		}
	}
	return {
		minutes: minutes as number[], from, to,
		...(Object.keys(overrides).length > 0 ? { overrides } : {}),
	};
}

/** Has the learner said when they study? Without it the app plans as it always did, course by course. */
export const hasStudyDays = (s: StudySettings | null | undefined): s is StudySettings => !!s && (s.minutes.some((m) => m > 0) || Object.values(s.overrides ?? {}).some((m) => m > 0));

/** The wished minutes on a date. */
export const wishedMinutes = (s: StudySettings, date: string, weekday: number): number => s.overrides?.[date] ?? s.minutes[weekday] ?? 0;

// ─── deadlines ──────────────────────────────────────────────────────────────

/** A date in a course other than its exam: a test on some skills, or work to hand in. */
export interface CourseDeadline {
	id: string;
	title: string;
	/** "YYYY-MM-DD" */
	date: string;
	/** A test: these skills are to be learned by then. */
	skillIds?: string[];
	/** A hand-in: the work it takes, in minutes; room is kept for it. */
	minutes?: number;
	done?: true;
}

export const DEADLINES_MAX = 60;

export function sanitizeDeadlines(raw: unknown, skillIds?: readonly string[]): CourseDeadline[] {
	if (!Array.isArray(raw)) return [];
	const known = skillIds ? new Set(skillIds) : null;
	const seen = new Set<string>();
	const out: CourseDeadline[] = [];
	for (const item of raw) {
		if (typeof item !== "object" || item === null) continue;
		const d = item as Record<string, unknown>;
		const title = typeof d.title === "string" ? d.title.trim().slice(0, 120) : "";
		if (typeof d.id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(d.id) || seen.has(d.id) || !title) continue;
		if (typeof d.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(d.date) || Number.isNaN(Date.parse(d.date))) continue;
		const skills = Array.isArray(d.skillIds) ? [...new Set(d.skillIds.filter((s): s is string => typeof s === "string" && (!known || known.has(s))))] : [];
		const minutes = typeof d.minutes === "number" && Number.isFinite(d.minutes) && d.minutes > 0 ? Math.min(12_000, Math.round(d.minutes)) : 0;
		seen.add(d.id);
		out.push({ id: d.id, title, date: d.date, ...(skills.length > 0 ? { skillIds: skills } : {}), ...(minutes > 0 ? { minutes } : {}), ...(d.done === true ? { done: true as const } : {}) });
		if (out.length >= DEADLINES_MAX) break;
	}
	return out.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
}

/** The lesson order with a test's skills first, each marked with the date it is for. What a skill builds on comes along. */
export function lessonsForDeadlines(queue: readonly string[], deadlines: readonly CourseDeadline[], today: string, requiresOf: (id: string) => readonly string[]): Array<{ id: string; due?: string }> {
	const waiting = new Set(queue);
	const out: Array<{ id: string; due?: string }> = [];
	for (const d of [...deadlines].sort((a, b) => a.date.localeCompare(b.date))) {
		if (d.done || d.date <= today || !d.skillIds) continue;
		const wanted = new Set<string>();
		const add = (id: string) => {
			if (!waiting.has(id) || wanted.has(id)) return;
			wanted.add(id);
			for (const r of requiresOf(id)) add(r);
		};
		d.skillIds.forEach(add);
		// what a skill rests on is taught before it; otherwise the queue's own order stands
		const placed = new Set<string>();
		const place = (id: string) => {
			if (!wanted.has(id) || placed.has(id)) return;
			placed.add(id);
			for (const r of requiresOf(id)) place(r);
			if (waiting.delete(id)) out.push({ id, due: d.date });
		};
		queue.forEach(place);
	}
	for (const id of queue) if (waiting.has(id)) out.push({ id });
	return out;
}

// ─── the last week ──────────────────────────────────────────────────────────

export const FINAL_WEEK_DAYS = 7;

export interface FinalDay {
	/** What this day is for. */
	kind: "paper" | "mixed" | "light";
	/** New lessons still worth taking: every one, only what exams ask often, or none. */
	lessons: "all" | "important" | "none";
	/** At most so many lessons that day. */
	maxLessons: number;
}

/**
 * A day in the last week before an exam, or null outside it. New material fades out: nothing the day before, only what exams ask
 * often until three days before. Someone who has learned less than half keeps learning until two days before: mixed problems on
 * skills one does not have teach little. An old paper every other day, so there is a day to repair what it showed.
 */
export function finalDay(daysLeft: number | undefined, learnedShare: number, papersLeft: number, paperToday = false): FinalDay | null {
	if (daysLeft === undefined || daysLeft < 1 || daysLeft > FINAL_WEEK_DAYS) return null;
	if (daysLeft === 1) return { kind: "light", lessons: "none", maxLessons: 0 };
	const behind = learnedShare < 0.5;
	const paper = papersLeft > 0 && !paperToday && (behind ? daysLeft === 2 : daysLeft % 2 === 0);
	const kind = paper ? "paper" : "mixed";
	if (behind) return { kind, lessons: "all", maxLessons: paper ? 1 : TODAY_MAX_LESSONS };
	return daysLeft > 3 ? { kind, lessons: "important", maxLessons: paper ? 0 : 1 } : { kind, lessons: "none", maxLessons: 0 };
}

/** The size of a mixed session's problems for the time it has. */
export const mixedDifficulty = (minutes: number): "medium" | "long" | "exam" => (minutes < 25 ? "medium" : minutes < 50 ? "long" : "exam");

// ─── planning ───────────────────────────────────────────────────────────────

export interface PlanLesson { skillId: string; name: string; minutes: number; weight: number; /** To be learned by this date (a test). */ due?: string }

export interface PlanCourse {
	courseId: string;
	title: string;
	examDate?: string;
	/** Lessons left, in the order to take them. */
	lessons: readonly PlanLesson[];
	/** Skills falling due for review, by date; today's holds all that is due now. */
	reviews: Readonly<Record<string, number>>;
	/** Minutes one reviewed skill takes. */
	reviewMinutes: number;
	/** Share of the examined skills already learned, 0-1. */
	learnedShare: number;
	deadlines?: readonly CourseDeadline[];
	/** Old papers not taken yet, the one to take first at the front. */
	papers?: ReadonlyArray<{ id: string; title: string; minutes: number }>;
	paperToday?: boolean;
	/** The learner has something to practice (at least one learned skill). */
	canPractice?: boolean;
}

/** A day to plan for: how many minutes there are for study. */
export interface PlanDay { date: string; minutes: number }

export type StudyBlock = { courseId: string; title: string; minutes: number } & (
	| { kind: "review"; skills: number }
	| { kind: "lesson"; skillId: string; name: string; weight: number }
	| { kind: "work"; deadlineId: string; name: string; due: string }
	| { kind: "mixed" }
	| { kind: "paper"; paperId: string; name: string; full: boolean }
);

export type FitStatus = "done" | "fits" | "tight" | "short";

export interface CourseFit {
	courseId: string;
	title: string;
	examDate?: string;
	status: FitStatus;
	/** The day the last lesson is planned for. */
	finishDate?: string;
	/** What does not fit before the date it is for: lessons, and their minutes. */
	missingLessons?: number;
	missingMinutes?: number;
	/** Hand-ins with too little room before them. */
	shortWork?: Array<{ id: string; title: string; minutes: number }>;
}

export interface StudyPlanResult {
	days: Array<{ date: string; minutes: number; blocks: StudyBlock[] }>;
	fit: CourseFit[];
}

const REVIEW_ROUND = 6;
/** Beyond the first week a share of each day is kept free for the reviews that new lessons will bring. */
const REVIEW_RESERVE = 0.15;
/** A course without a date is planned as if it had this long. */
const OPEN_COURSE_DAYS = 90;
const WORK_CHUNK = 90;
/** The share of the coming days a hand-in can count on: reviews, and a lesson that runs over, take some. */
const WORK_ROOM = 0.8;

const dayNumber = (date: string): number => Math.round(Date.parse(`${date}T00:00:00Z`) / 86_400_000);
export const daysBetween = (from: string, to: string): number => dayNumber(to) - dayNumber(from);

/** The date `days` after a date. */
export function addDays(date: string, days: number): string {
	const [y, m, d] = date.split("-").map(Number) as [number, number, number];
	return formatLocalDate(new Date(y, m - 1, d + days));
}

/** Fill the days. `days` start today and run in order without gaps. */
export function planStudy(days: readonly PlanDay[], courses: readonly PlanCourse[]): StudyPlanResult {
	const today = days[0]?.date;
	if (!today) return { days: [], fit: [] };
	const usable = days.map((d, i) => d.minutes * (i < 7 ? 1 : 1 - REVIEW_RESERVE));
	const upTo: number[] = [0];
	for (const u of usable) upTo.push(upTo.at(-1)! + u);
	/** Study minutes on the days from `i` until the day before `date`. */
	const roomUntil = (i: number, date: string): number => {
		const at = Math.max(i, daysBetween(today, date));
		// a date past the planned days: they go on as the planned ones do on average
		return Math.max(0, upTo[Math.min(days.length, at)]! - upTo[i]!) + (at > days.length ? (at - days.length) * (upTo.at(-1)! / days.length) : 0);
	};

	const state = courses.map((c) => {
		const examIn = c.examDate ? daysBetween(today, c.examDate) : undefined;
		// lessons aim to be through before the last week, when there is that much time
		const target = c.examDate && examIn !== undefined ? addDays(c.examDate, -Math.min(FINAL_WEEK_DAYS, Math.max(0, Math.floor(examIn / 3)))) : addDays(today, OPEN_COURSE_DAYS);
		return {
			c, examIn, target,
			lessons: [...c.lessons],
			due: 0,
			learned: 0,
			total: c.lessons.length / Math.max(0.0001, 1 - Math.min(0.9999, c.learnedShare)),
			papers: [...(c.papers ?? [])],
			work: (c.deadlines ?? []).filter((d) => !d.done && d.minutes && d.date > today).map((d) => ({ d, left: d.minutes! })),
			finish: undefined as string | undefined,
			missed: [] as PlanLesson[],
		};
	});
	type State = (typeof state)[number];
	const bySoonest = [...state].sort((a, b) => (a.examIn ?? 9999) - (b.examIn ?? 9999));

	/** How hard a course presses on the days before its dates: 1 = all of the time that is left. */
	const lessonPress = (s: State, i: number): number => {
		let minutes = 0;
		let worst = 0;
		for (const l of s.lessons) {
			minutes += l.minutes;
			if (l.due) worst = Math.max(worst, minutes / Math.max(1, roomUntil(i, l.due)));
		}
		// an exam comes whether one is ready or not: a course with a date goes before one without
		return Math.max(worst, (s.examIn === undefined ? 0.5 : 1) * (minutes / Math.max(1, roomUntil(i, s.target))));
	};

	let debt = 0;
	const out: StudyPlanResult["days"] = days.map((day, i) => {
		const blocks: StudyBlock[] = [];
		const over = (s: State) => s.examIn !== undefined && i >= s.examIn;
		for (const s of state) {
			s.due += s.c.reviews[day.date] ?? 0;
			// a lesson whose test is today was not reached in time
			s.lessons = s.lessons.filter((l) => {
				if (l.due === undefined || l.due > day.date) return true;
				s.missed.push(l);
				return false;
			});
		}
		let left = usable[i]! - debt;
		debt = left < 0 ? -left : 0;
		if (left < 5) return { date: day.date, minutes: day.minutes, blocks };
		const wholeDay = left;

		const finals = new Map<State, FinalDay | null>();
		for (const s of state) finals.set(s, over(s) ? null : finalDay(s.examIn === undefined ? undefined : s.examIn - i, Math.min(1, s.c.learnedShare + s.learned / Math.max(1, s.total)), s.papers.length, i === 0 && s.c.paperToday === true));

		// 1. what is due, at most half the day while there is something to learn as well
		const learning = state.some((s) => !over(s) && s.lessons.length > 0);
		let reviewRoom = learning ? Math.max(wholeDay / 2, 10) : wholeDay;
		for (const s of bySoonest) {
			if (over(s) || s.due <= 0) continue;
			const skills = Math.min(s.due, REVIEW_ROUND, Math.floor(Math.min(reviewRoom, left) / s.c.reviewMinutes));
			if (skills < 1) continue;
			const minutes = Math.round(skills * s.c.reviewMinutes);
			blocks.push({ kind: "review", courseId: s.c.courseId, title: s.c.title, skills, minutes });
			s.due -= skills;
			left -= minutes;
			reviewRoom -= minutes;
		}

		// 2. the last week: an old paper or mixed problems for the course whose exam is next
		for (const s of bySoonest) {
			const f = finals.get(s);
			if (!f || left < 10) continue;
			if (f.kind === "paper") {
				const paper = s.papers.shift()!;
				const minutes = Math.min(left, paper.minutes);
				blocks.push({ kind: "paper", courseId: s.c.courseId, title: s.c.title, paperId: paper.id, name: paper.title, minutes: Math.round(minutes), full: minutes >= paper.minutes });
				left -= minutes;
			} else if (s.c.canPractice !== false || s.learned > 0) {
				const share = f.kind === "light" ? 30 : f.lessons === "none" || s.lessons.length === 0 ? 90 : wholeDay / 3;
				const minutes = Math.round(Math.min(left, Math.max(15, share)));
				blocks.push({ kind: "mixed", courseId: s.c.courseId, title: s.c.title, minutes });
				left -= minutes;
			}
		}

		// 3. hand-ins and lessons, always for the one that is furthest behind
		const taken = new Map<State, number>();
		// in the last week lessons are held back; with time to spare they are still better than nothing
		let spare = false;
		for (;;) {
			type Pick = { press: number; put: () => void };
			const picks: Pick[] = [];
			for (const s of state) {
				for (const w of s.work) {
					if (w.left <= 0 || w.d.date <= day.date || left < Math.min(10, w.left)) continue;
					// what the later days before its date no longer hold is done today, before lessons that can wait
					const demand = state.reduce((n, o) => n + o.work.reduce((m, x) => m + (x.d.date <= w.d.date ? x.left : 0), 0), 0);
					const must = demand > roomUntil(i + 1, w.d.date) * WORK_ROOM;
					picks.push({ press: w.left / Math.max(1, roomUntil(i, w.d.date)) + (must ? 1 : 0), put: () => {
						const minutes = Math.round(Math.min(left, w.left, WORK_CHUNK));
						const same = blocks.find((b): b is Extract<StudyBlock, { kind: "work" }> => b.kind === "work" && b.deadlineId === w.d.id);
						if (same) same.minutes += minutes;
						else blocks.push({ kind: "work", courseId: s.c.courseId, title: s.c.title, deadlineId: w.d.id, name: w.d.title, due: w.d.date, minutes });
						w.left -= minutes;
						left -= minutes;
					} });
				}
				if (over(s) || s.lessons.length === 0) continue;
				const f = finals.get(s);
				if (f && !spare && (f.lessons === "none" || (taken.get(s) ?? 0) >= f.maxLessons)) continue;
				if (f && s.examIn! - i < 2) continue;
				const important = f && f.lessons !== "all" ? s.lessons.findIndex((l) => l.weight >= 2) : 0;
				if (important < 0 && !spare) continue;
				const at = Math.max(0, important);
				const lesson = s.lessons[at];
				// a lesson may run over a little, or take a short day whole and borrow from the next
				if (!lesson || (left < lesson.minutes * 0.6 && !(blocks.length === 0 && left >= 10))) continue;
				picks.push({ press: lessonPress(s, i), put: () => {
					s.lessons.splice(at, 1);
					blocks.push({ kind: "lesson", courseId: s.c.courseId, title: s.c.title, skillId: lesson.skillId, name: lesson.name, weight: lesson.weight, minutes: lesson.minutes });
					taken.set(s, (taken.get(s) ?? 0) + 1);
					s.learned++;
					s.finish = day.date;
					left -= lesson.minutes;
				} });
			}
			const next = picks.sort((a, b) => b.press - a.press)[0];
			if (!next) {
				if (spare) break;
				spare = true;
				continue;
			}
			next.put();
			if (left <= 0) break;
		}

		// 4. everything is learned and there is time: mixed problems for the next exam
		if (left >= 15) {
			const s = bySoonest.find((x) => x.examIn !== undefined && !over(x) && x.lessons.length === 0 && (x.c.canPractice !== false || x.learned > 0) && !blocks.some((b) => b.courseId === x.c.courseId && (b.kind === "mixed" || b.kind === "paper")));
			if (s) {
				const minutes = Math.round(Math.min(left, 45));
				blocks.push({ kind: "mixed", courseId: s.c.courseId, title: s.c.title, minutes });
				left -= minutes;
			}
		}
		if (left < 0) debt += -left;

		// one course at a time, reviews first
		const order = [...new Set(blocks.map((b) => b.courseId))];
		blocks.sort((a, b) => Number(b.kind === "review") - Number(a.kind === "review") || order.indexOf(a.courseId) - order.indexOf(b.courseId));
		return { date: day.date, minutes: day.minutes, blocks };
	});

	const fit = state.map((s): CourseFit => {
		const examPassed = s.examIn !== undefined && s.examIn <= 0;
		const missing = examPassed ? [] : [...s.missed, ...(s.examIn !== undefined ? s.lessons : [])];
		const minutes = Math.round(missing.reduce((n, l) => n + l.minutes, 0));
		const shortWork = s.work.filter((w) => w.left >= 5 && daysBetween(today, w.d.date) <= days.length).map((w) => ({ id: w.d.id, title: w.d.title, minutes: Math.round(w.left) }));
		const status: FitStatus = missing.length > 0 || shortWork.length > 0 ? "short" : s.c.lessons.length === 0 ? "done" : s.examIn !== undefined && s.finish !== undefined && s.finish > s.target ? "tight" : "fits";
		return {
			courseId: s.c.courseId, title: s.c.title, status,
			...(s.c.examDate ? { examDate: s.c.examDate } : {}),
			...(s.finish ? { finishDate: s.finish } : {}),
			...(missing.length > 0 ? { missingLessons: missing.length, missingMinutes: minutes } : {}),
			...(shortWork.length > 0 ? { shortWork } : {}),
		};
	});
	return { days: out, fit };
}

// ─── catching up ────────────────────────────────────────────────────────────

export interface CatchUp {
	/** This many minutes more on each study day makes everything fit; absent when no reasonable amount does. */
	extraMinutes?: number;
	/** Shorter lessons alone make it fit. */
	shorterFits: boolean;
	/** The courses that do not fit. */
	courseIds: string[];
}

/** What would make a plan that does not fit, fit. Null when it does. `shorter` is what a course's lessons take at the next shorter length. */
export function catchUp(days: readonly PlanDay[], courses: readonly PlanCourse[], fit: readonly CourseFit[], shorter: (courseId: string, minutes: number) => number, limitOf: (date: string) => number = () => STUDY_MAX_MINUTES): CatchUp | null {
	const short = fit.filter((f) => f.status === "short").map((f) => f.courseId);
	if (short.length === 0) return null;
	const missing = (p: StudyPlanResult) => p.fit.some((f) => f.status === "short");
	let extraMinutes: number | undefined;
	for (let extra = 10; extra <= 180; extra += 10) {
		const more = days.map((d) => (d.minutes > 0 ? { ...d, minutes: Math.min(Math.max(d.minutes, limitOf(d.date)), d.minutes + extra) } : d));
		if (!missing(planStudy(more, courses))) { extraMinutes = extra; break; }
	}
	const quick = courses.map((c) => (short.includes(c.courseId) ? { ...c, lessons: c.lessons.map((l) => ({ ...l, minutes: shorter(c.courseId, l.minutes) })) } : c));
	return { ...(extraMinutes !== undefined ? { extraMinutes } : {}), shorterFits: !missing(planStudy(days, quick)), courseIds: short };
}

// ─── "I have 20 minutes" ────────────────────────────────────────────────────

export interface NowCourse {
	courseId: string;
	title: string;
	daysLeft?: number;
	reviewDue: number;
	reviewMinutes: number;
	/** The next lesson: what it takes at the course's own length, and at each length it could be given instead, longest first. */
	lesson?: { skillId: string; name: string; weight: number; minutes: number; lengths: ReadonlyArray<{ length: number; minutes: number }> };
	/** Learned but not known: what practice is for. */
	practice: number;
	final?: FinalDay | null;
	paper?: { id: string; title: string; minutes: number };
}

export type NowBlock = { courseId: string; title: string; minutes: number } & (
	/** Cards from every course; its courseId is empty (docs/cards.md). */
	| { kind: "cards"; cards: number }
	| { kind: "review"; skills: number }
	| { kind: "lesson"; skillId: string; name: string; /** Shorter than the course's own length. */ length?: number }
	| { kind: "practice" }
	| { kind: "mixed" }
	| { kind: "paper"; paperId: string; name: string; full: boolean }
);

/**
 * What to do with the minutes there are, best first: what is due, then the next lesson at a length that fits, then practice. The
 * courses come in the order that matters (the soonest exam first, or the study plan's own order for today).
 */
export function fitNow(minutes: number, courses: readonly NowCourse[], cards = 0): NowBlock[] {
	const out: NowBlock[] = [];
	let left = minutes;
	const add = (b: NowBlock) => { out.push(b); left -= b.minutes; };
	// cards come first in a short while; a longer one goes to what needs a desk, and they fill what is left of it
	const addCards = (most: number) => {
		const m = Math.min(most, Math.ceil(cards / CARDS_PER_MINUTE));
		if (m > 0) add({ kind: "cards", courseId: "", title: "All courses", cards: Math.min(cards, m * CARDS_PER_MINUTE), minutes: m });
	};
	if (minutes <= 10) addCards(5);
	for (const c of courses) {
		if (c.reviewDue <= 0 || left < c.reviewMinutes) continue;
		// with an hour, reviews do not take it all
		const room = minutes >= 40 && courses.some((x) => x.lesson) ? Math.min(left, minutes * 0.4) : left;
		const skills = Math.min(c.reviewDue, REVIEW_ROUND, Math.max(1, Math.floor(room / c.reviewMinutes)));
		add({ kind: "review", courseId: c.courseId, title: c.title, skills, minutes: Math.round(skills * c.reviewMinutes) });
		if (minutes < 40) break;
	}
	for (const c of courses) {
		if (!c.final || left < 10) continue;
		if (c.final.kind === "paper" && c.paper && left >= Math.min(30, c.paper.minutes)) {
			const m = Math.min(left, c.paper.minutes);
			add({ kind: "paper", courseId: c.courseId, title: c.title, paperId: c.paper.id, name: c.paper.title, minutes: Math.round(m), full: m >= c.paper.minutes });
		} else if (c.practice > 0) add({ kind: "mixed", courseId: c.courseId, title: c.title, minutes: Math.round(Math.min(left, 60)) });
	}
	for (const c of courses) {
		const l = c.lesson;
		if (!l || left < 10 || (c.final && (c.final.lessons === "none" || c.final.maxLessons === 0))) continue;
		if (left >= l.minutes * 0.8) add({ kind: "lesson", courseId: c.courseId, title: c.title, skillId: l.skillId, name: l.name, minutes: l.minutes });
		else {
			const fits = l.lengths.find((x) => x.minutes < l.minutes && left >= x.minutes * 0.8);
			if (fits) add({ kind: "lesson", courseId: c.courseId, title: c.title, skillId: l.skillId, name: l.name, minutes: fits.minutes, length: fits.length });
		}
	}
	for (const c of courses) {
		if (left < 8 || c.practice <= 0 || out.some((b) => b.courseId === c.courseId && (b.kind === "mixed" || b.kind === "practice" || b.kind === "review"))) continue;
		add({ kind: "practice", courseId: c.courseId, title: c.title, minutes: Math.round(Math.min(left, 45)) });
	}
	if (minutes > 10 && left >= 3) addCards(Math.min(left, 10));
	return out;
}

/** Everything the Plan tab shows (GET /api/study). */
export interface StudyPlanView {
	settings: StudySettings | null;
	today: string;
	courses: Array<{ id: string; title: string; examDate?: string; lessonMinutes: number; skills: Array<{ id: string; name: string }>; deadlines: CourseDeadline[] }>;
	study?: TodayStudy;
	/** Monday to Sunday weeks from this one to the last date. */
	weeks?: Array<{ start: string; minutes: number; byCourse: Array<{ courseId: string; minutes: number }>; exams: Array<{ courseId: string; title: string; date: string }>; deadlines: Array<{ courseId: string; title: string; date: string }> }>;
	fit?: CourseFit[];
	catchUp?: CatchUp;
	/** The learner's own numbers the plan is built on. */
	basis: { /** The general length, and what it really takes. */ lessonLength: number; lessonMinutes: number; lessonMeasured: boolean; factor: number; problems: number };
}

/** A calendar as the page sees it: never its address, only where it lives. */
export interface CalendarView { id: string; name: string; source: string; readAt?: string; error?: string; off?: true }
