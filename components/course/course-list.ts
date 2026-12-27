import { useCallback, useSyncExternalStore } from "react";
import type { CourseSummary } from "@/src/core";
import { noteCourses } from "./known-courses.ts";

/**
 * The course list of this window, one copy for every page that shows it. The app's frame reads it once the first page is
 * idle (components/sidebar.tsx), so the Courses page has its rows the moment it is pressed; each page still reads it anew
 * when it opens and on the server's events, and the rows on screen are replaced when that answer comes.
 */
let list: CourseSummary[] | null = null;
let asked = 0;
let shown = 0;
let reading: Promise<boolean> | null = null;
const listeners = new Set<() => void>();

/** Read the list from the server. False when that failed, which leaves the last list standing. Always a new request: a
 *  caller that has just changed a course must not get an answer from before its change. */
export function refreshCourses(): Promise<boolean> {
	const turn = ++asked;
	const run = (async () => {
		try {
			const res = await fetch("/api/courses", { cache: "no-store" });
			if (!res.ok) return false;
			const { courses } = (await res.json()) as { courses: CourseSummary[] };
			// an answer that was overtaken by a later one is old news
			if (turn < shown) return true;
			shown = turn;
			list = courses;
			noteCourses(courses);
			for (const tell of [...listeners]) tell();
			return true;
		} catch {
			return false;
		}
	})();
	reading = run;
	void run.finally(() => { if (reading === run) reading = null; });
	return run;
}

/** The same for a page that opens: a request already on its way will do. */
export function openCourses(): Promise<boolean> {
	return reading ?? refreshCourses();
}

/** Before any page asks: read the list unless it has been read already. */
export function prepareCourses(): void {
	if (list === null) void openCourses();
}

function subscribe(tell: () => void): () => void {
	listeners.add(tell);
	return () => { listeners.delete(tell); };
}

/** The list, or null until it has been read (and always null while the server's HTML is taken over, which has no list). */
export function useCourses(): CourseSummary[] | null {
	return useSyncExternalStore(subscribe, useCallback(() => list, []), () => null);
}
