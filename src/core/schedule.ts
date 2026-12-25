/**
 * schedule — pure Mon–Sun calendar week and multi-day lesson projection helpers.
 *
 * Browser-safe, no Node/server/store dependencies. Uses local calendar dates via
 * `new Date(year, month, day)` so DST transitions never shift a weekday or date.
 */

import type { OrderMode } from "./contracts/course.ts";
import { DEFAULT_WEIGHT, orderNextUp, TODAY_MAX_LESSONS, type SkillWeightValue } from "./exam-plan.ts";

export const WEEKDAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

export interface LocalWeekDay {
	/** Local calendar date "YYYY-MM-DD". */
	date: string;
	/** 0 = Mon .. 6 = Sun. */
	weekday: number;
	/** Local midnight epoch ms (inclusive). */
	startMs: number;
	/** Next local midnight epoch ms (exclusive). */
	endMs: number;
	relation: "past" | "today" | "future";
}

export interface LocalWeekWindow {
	startDate: string;
	endDate: string;
	todayDate: string;
	/** 0 = Mon .. 6 = Sun. */
	todayIndex: number;
	/** Local midnight of next Monday (exclusive upper bound of Sunday). */
	nextWeekStartMs: number;
	days: LocalWeekDay[];
}

/** Format a local Date as "YYYY-MM-DD". */
export function formatLocalDate(d: Date): string {
	const y = d.getFullYear();
	const m = String(d.getMonth() + 1).padStart(2, "0");
	const day = String(d.getDate()).padStart(2, "0");
	return `${y}-${m}-${day}`;
}

/** Build the Mon–Sun local calendar week containing `now` (DST-safe). */
export function localWeekDays(now: number): LocalWeekWindow {
	const d = new Date(now);
	const year = d.getFullYear();
	const month = d.getMonth();
	const date = d.getDate();
	const todayIndex = (d.getDay() + 6) % 7; // Mon=0 .. Sun=6
	const days: LocalWeekDay[] = [];
	for (let i = 0; i < 7; i++) {
		const start = new Date(year, month, date - todayIndex + i);
		const end = new Date(year, month, date - todayIndex + i + 1);
		days.push({
			date: formatLocalDate(start),
			weekday: i,
			startMs: start.getTime(),
			endMs: end.getTime(),
			relation: i < todayIndex ? "past" : i === todayIndex ? "today" : "future",
		});
	}
	const first = days[0]!;
	const last = days[6]!;
	const today = days[todayIndex]!;
	return {
		startDate: first.date,
		endDate: last.date,
		todayDate: today.date,
		todayIndex,
		nextWeekStartMs: last.endMs,
		days,
	};
}

/** Index (0..6) of the day containing `at`, or -1 if outside the week. */
export function localDayIndexInWeek(at: number, days: ReadonlyArray<{ startMs: number; endMs: number }>): number {
	for (let i = 0; i < days.length; i++) {
		const day = days[i];
		if (day && at >= day.startMs && at < day.endMs) return i;
	}
	return -1;
}

/**
 * Full ordered queue of unlearned examined skills for multi-day projection.
 *
 * - "path" mode: `nextUp` already contains all unlearned examined (+ pinned) skills in order.
 * - "exam" mode: starts with `nextUp`, then iteratively unlocks downstream unlearned examined skills
 *   whose in-course prerequisites are virtually learned, ordering each wave by `orderNextUp`.
 */
export function examProjectionQueue(input: {
	allIds: readonly string[];
	learned: ReadonlySet<string>;
	nextUp: readonly string[];
	priority: ReadonlyMap<string, SkillWeightValue>;
	requiresOf: (id: string) => readonly string[];
	mode: OrderMode;
}): string[] {
	if (input.mode === "path") return [...input.nextUp];
	const inCourse = new Set(input.allIds);
	const out: string[] = [...input.nextUp];
	const virtualLearned = new Set<string>(input.learned);
	for (const id of out) virtualLearned.add(id);

	const remaining = new Set(
		input.allIds.filter((id) => !virtualLearned.has(id) && (input.priority.get(id) ?? DEFAULT_WEIGHT) > 0),
	);

	while (remaining.size > 0) {
		const ready: string[] = [];
		for (const id of remaining) {
			const reqs = input.requiresOf(id);
			if (reqs.every((r) => !inCourse.has(r) || virtualLearned.has(r))) ready.push(id);
		}
		if (ready.length === 0) {
			// Cycle fallback (should never happen in an approved DAG): order what remains deterministically.
			const fallback = orderNextUp([...remaining], input.priority, input.requiresOf, input.allIds).nextUp;
			out.push(...fallback);
			break;
		}
		const ordered = orderNextUp(ready, input.priority, input.requiresOf, input.allIds).nextUp;
		for (const id of ordered) {
			out.push(id);
			virtualLearned.add(id);
			remaining.delete(id);
		}
	}
	return out;
}

/** Daily lesson target for a course: 1 to TODAY_MAX_LESSONS a day with an exam date, 1/day without, 0 when done or exam is today/passed. */
export function dailyLessonPace(neededPerDay: number | null, daysLeft: number | undefined, unlearnedCount: number): number {
	if (unlearnedCount <= 0) return 0;
	if (daysLeft !== undefined && daysLeft <= 0) return 0;
	const wanted = neededPerDay === null ? 1 : Math.ceil(neededPerDay);
	return Math.min(TODAY_MAX_LESSONS, Math.max(1, wanted));
}

/**
 * Project named lessons across future days of the week.
 * Skips skills already scheduled for today, respects `dailyPace`, and stops on or after `examDate`.
 */
export function projectFutureLessons(input: {
	queue: readonly string[];
	alreadyToday: ReadonlySet<string>;
	dailyPace: number;
	futureDays: ReadonlyArray<{ date: string }>;
	examDate?: string;
}): Map<string, string[]> {
	const result = new Map<string, string[]>();
	const pool = input.queue.filter((id) => !input.alreadyToday.has(id));
	let cursor = 0;
	for (const day of input.futureDays) {
		if (input.dailyPace <= 0 || (input.examDate !== undefined && day.date >= input.examDate)) {
			result.set(day.date, []);
			continue;
		}
		const slice = pool.slice(cursor, cursor + input.dailyPace);
		cursor += slice.length;
		result.set(day.date, slice);
	}
	return result;
}

function parseIsoParts(date: string): [number, number, number] {
	const [y, m, d] = date.split("-").map(Number);
	return [y ?? 1970, m ?? 1, d ?? 1];
}

function formatUtcShortDate(date: string): string {
	const [y, m, d] = parseIsoParts(date);
	return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", {
		weekday: "short",
		day: "numeric",
		month: "short",
		timeZone: "UTC",
	});
}

/** "Mon 21 Dec – Sun 27 Dec", timezone-independent. */
export function formatWeekRange(startDate: string, endDate: string): string {
	return `${formatUtcShortDate(startDate)} – ${formatUtcShortDate(endDate)}`;
}

/** Day of month (1..31) from "YYYY-MM-DD". */
export function dayOfMonth(date: string): number {
	const [, , d] = parseIsoParts(date);
	return d;
}

/** Heading for a selected day: "Today · Tue 22 Dec", "Yesterday · Mon 21 Dec", "Tomorrow · Wed 23 Dec", or "Thu 24 Dec". */
export function formatScheduleDayHeading(date: string, relation: "past" | "today" | "future", todayDate: string): string {
	const label = formatUtcShortDate(date);
	if (relation === "today" || date === todayDate) return `Today · ${label}`;
	const [ty, tm, td] = parseIsoParts(todayDate);
	const [y, m, d] = parseIsoParts(date);
	const diffDays = Math.round((Date.UTC(y, m - 1, d) - Date.UTC(ty, tm - 1, td)) / 86_400_000);
	if (diffDays === -1) return `Yesterday · ${label}`;
	if (diffDays === 1) return `Tomorrow · ${label}`;
	return label;
}
