"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { CalendarCheckIcon, CheckIcon, ChevronRightIcon } from "lucide-react";
import type { TodayCourse, TodayOverview } from "@/src/core";
import { useServerEvent, useServerResync } from "@/components/server-events";
import { cn } from "@/lib/utils";

/**
 * The sidebar's Today list (owner, 2026-11-13 — core/exam-plan.ts): above Courses, so the next step is one tap away on
 * the home screen and inside every session. Per course with something to do, soonest exam first: the reviews that are
 * due (a tap starts the review) and the lessons to take today (a tap opens the course page on that lesson's pace
 * dialog). At most five lines in all. Freshness rides the same events as the course list.
 *
 * CLOSED BY DEFAULT (owner, 2026-11-14): open, it took a third of a tablet's sidebar and pushed the sessions out of view.
 * A PAGE SINCE 2026-11-16 (owner): the sidebar keeps one row that opens /today (components/today-page.tsx), which lists
 * every course's plan uncapped. todayLines / todayHead stay the pure line model (render tests).
 */

/** The header's count: the item lines (reviews and lessons), not the course headings. Pure. */
export function todayCount(lines: readonly TodayLine[]): number {
	return lines.filter((l) => l.kind !== "head").length;
}

/** Most item lines the list shows. */
export const TODAY_MAX_LINES = 5;

export type TodayLine =
	| { kind: "head"; courseId: string; text: string }
	| { kind: "review"; courseId: string; text: string }
	| { kind: "learn"; courseId: string; skillId: string; text: string };

/** "Matte 1 · 29 days": the course line. Pure. */
export function todayHead(c: Pick<TodayCourse, "title" | "daysLeft">): string {
	if (c.daysLeft === undefined) return c.title;
	if (c.daysLeft < 0) return `${c.title} · exam passed`;
	return `${c.title} · ${c.daysLeft === 0 ? "exam today" : c.daysLeft === 1 ? "1 day" : `${c.daysLeft} days`}`;
}

/** The lines to show: a course line, then its review and lessons, until `max` item lines are used; a course whose items
 *  do not fit at all is left out. Pure. */
export function todayLines(courses: readonly TodayCourse[], max = TODAY_MAX_LINES): TodayLine[] {
	const lines: TodayLine[] = [];
	let used = 0;
	for (const c of courses) {
		const items: TodayLine[] = [];
		if (c.reviewDue > 0) items.push({ kind: "review", courseId: c.courseId, text: `Review (${c.reviewDue} due)` });
		for (const l of c.lessons) items.push({ kind: "learn", courseId: c.courseId, skillId: l.skillId, text: `Learn: ${l.name}` });
		const room = max - used;
		if (room <= 0) break;
		const shown = items.slice(0, room);
		if (shown.length === 0) continue;
		lines.push({ kind: "head", courseId: c.courseId, text: todayHead(c) }, ...shown);
		used += shown.length;
	}
	return lines;
}

/** Every item line across the courses, uncapped: the Today page's count. Pure. */
export function todayItemCount(courses: readonly TodayCourse[]): number {
	return courses.reduce((n, c) => n + (c.reviewDue > 0 ? 1 : 0) + c.lessons.length, 0);
}

/** Every item completed today across the courses. Pure. */
export function todayDoneCount(courses: readonly TodayCourse[]): number {
	return courses.reduce((n, c) => n + (c.reviewDoneToday ? 1 : 0) + (c.doneLessons?.length ?? 0), 0);
}

/** The full Schedule/Today overview (courses due today + weekly Mon–Sun breakdown + totalActive), fresh on server events. */
export function useTodayOverview(initial: TodayOverview | null = null): TodayOverview | null {
	const pathname = usePathname();
	const [overview, setOverview] = useState<TodayOverview | null>(initial);
	const refresh = useCallback(async () => {
		try {
			const res = await fetch("/api/schedule", { cache: "no-store" });
			const d = (await res.json()) as Partial<TodayOverview>;
			const courses = d.courses ?? [];
			setOverview({
				courses,
				upcoming: d.upcoming ?? [],
				totalActive: d.totalActive ?? courses.length,
				...(d.week ? { week: d.week } : {}),
			});
		} catch {
			setOverview((prev) => prev ?? { courses: [], upcoming: [], totalActive: 0 });
		}
	}, []);
	useEffect(() => {
		void refresh();
	}, [refresh, pathname]);
	const debounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const schedule = () => {
		if (debounceRef.current) clearTimeout(debounceRef.current);
		debounceRef.current = setTimeout(() => {
			debounceRef.current = undefined;
			void refresh();
		}, 250);
	};
	useServerEvent("courses-changed", schedule);
	useServerEvent("turn-settled", schedule);
	useServerEvent("chats-changed", schedule);
	useServerResync(() => void refresh());
	useEffect(() => () => debounceRef.current && clearTimeout(debounceRef.current), []);
	return overview;
}

/** The Today data, fresh on the same events as the course list (the sidebar row and the Today page). */
export function useTodayCourses(initial: TodayCourse[] | null = null) {
	const seed: TodayOverview | null = initial ? { courses: initial, upcoming: [], totalActive: initial.length } : null;
	return useTodayOverview(seed)?.courses ?? null;
}

/** Start a course's review session and open it; on any failure, open the course page instead. */
export function useStartReview() {
	const router = useRouter();
	const [busy, setBusy] = useState(false);
	const startReview = async (courseId: string) => {
		if (busy) return;
		setBusy(true);
		try {
			const res = await fetch(`/api/courses/${encodeURIComponent(courseId)}/sessions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: "review" }) });
			if (!res.ok) {
				router.push(`/course/${courseId}`);
				return;
			}
			const { id, prompt } = (await res.json()) as { id: string; prompt: string };
			router.push(`/chat/${id}?prompt=${encodeURIComponent(prompt)}`);
		} catch {
			router.push(`/course/${courseId}`);
		} finally {
			setBusy(false);
		}
	};
	return { busy, startReview };
}

/** Start a 1-click Learn session using the course's default pace; falls back to the course page on failure. */
export function useStartLearn() {
	const router = useRouter();
	const [busy, setBusy] = useState(false);
	const startLearn = async (courseId: string, skillId: string) => {
		if (busy) return;
		setBusy(true);
		try {
			const res = await fetch(`/api/courses/${encodeURIComponent(courseId)}/sessions`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ mode: "learn", skillId }),
			});
			if (!res.ok) {
				router.push(`/course/${courseId}`);
				return;
			}
			const { id, prompt } = (await res.json()) as { id: string; prompt: string };
			router.push(`/chat/${id}?prompt=${encodeURIComponent(prompt)}`);
		} catch {
			router.push(`/course/${courseId}`);
		} finally {
			setBusy(false);
		}
	};
	return { busy, startLearn };
}

/**
 * The sidebar's Schedule row: visible whenever active courses exist so /schedule (Today + This week)
 * is always reachable.
 */
export function TodaySection() {
	const pathname = usePathname();
	const overview = useTodayOverview();
	const courses = overview?.courses ?? null;
	const totalActive = overview?.totalActive ?? 0;
	const count = courses ? todayItemCount(courses) : 0;
	const done = courses ? todayDoneCount(courses) : 0;
	if (count === 0 && done === 0 && totalActive === 0) return null;
	const active = pathname === "/schedule" || pathname === "/today";
	return (
		<div className="mx-3 mb-2 shrink-0" data-testid="today-section">
			<Link
				href="/schedule"
				data-drawer-close
				data-testid="today-link"
				aria-current={active ? "page" : undefined}
				className={cn(
					"lh-touch flex w-full items-center gap-2 rounded-xl border px-3 py-2 text-[13px] font-medium transition-colors hover:bg-accent",
					active
						? "border-primary/40 bg-accent text-foreground"
						: "border-border/40 bg-card/60 text-muted-foreground hover:text-foreground",
				)}
			>
				<CalendarCheckIcon className={cn("size-3.5 shrink-0", active || count > 0 ? "text-primary" : "")} />
				Schedule
				{count > 0 ? (
					<span className="ml-auto rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-medium leading-none tabular-nums text-primary">
						{count}
					</span>
				) : done > 0 ? (
					<CheckIcon className="ml-auto size-3.5 shrink-0 text-success" aria-label="All done today" data-testid="today-done" />
				) : null}
				<ChevronRightIcon className={cn("size-3.5 shrink-0 text-muted-foreground/70", count === 0 && done === 0 && "ml-auto")} />
			</Link>
		</div>
	);
}

export const ScheduleSection = TodaySection;
export const useScheduleOverview = useTodayOverview;
