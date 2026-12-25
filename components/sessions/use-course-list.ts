"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { CourseSummary } from "@/src/core";
import { noteCourses } from "@/components/course/known-courses";
import { useServerEvent, useServerResync } from "@/components/server-events";

let last: CourseSummary[] = [];

/** The courses, fresh on the server's own events: titles for the session rows and course hits in the search. */
export function useCourseList(): CourseSummary[] {
	const [courses, setCourses] = useState(last);
	const refresh = useCallback(async () => {
		try {
			const res = await fetch("/api/courses", { cache: "no-store" });
			if (!res.ok) return;
			last = ((await res.json()) as { courses: CourseSummary[] }).courses;
			noteCourses(last);
			setCourses(last);
		} catch {
			// a transient failure keeps the last list
		}
	}, []);
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const schedule = () => {
		clearTimeout(timer.current);
		timer.current = setTimeout(() => void refresh(), 250);
	};
	useServerEvent("courses-changed", schedule);
	useServerResync(() => void refresh());
	useEffect(() => {
		void refresh();
		return () => clearTimeout(timer.current);
	}, [refresh]);
	return courses;
}
