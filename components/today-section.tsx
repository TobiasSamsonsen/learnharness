"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { TodayCourse, TodayOverview } from "@/src/core";
import { useServerEvent, useServerResync } from "@/components/server-events";

/** The day's counts, its data and the ways to start its work, shared by the Schedule page's tabs. */

/** Every item line across the courses, uncapped: the Today page's count. Pure. */
export function todayItemCount(courses: readonly TodayCourse[]): number {
	return courses.reduce((n, c) => n + (c.reviewDue > 0 ? 1 : 0) + c.lessons.length + (c.final && !c.final.done ? 1 : 0) + (c.work?.length ?? 0), 0);
}

/** Every item completed today across the courses. Pure. */
export function todayDoneCount(courses: readonly TodayCourse[]): number {
	return courses.reduce((n, c) => n + (c.reviewDoneToday ? 1 : 0) + (c.doneLessons?.length ?? 0) + (c.final?.done ? 1 : 0), 0);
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
				continue: d.continue ?? null,
				...(d.week ? { week: d.week } : {}),
				...(d.study ? { study: d.study } : {}),
				...(d.deadlines ? { deadlines: d.deadlines } : {}),
				...(d.cards ? { cards: d.cards } : {}),
				...(d.examMode ? { examMode: d.examMode } : {}),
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

/** Start a 1-click Learn session using the course's lesson length; falls back to the course page on failure. */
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
