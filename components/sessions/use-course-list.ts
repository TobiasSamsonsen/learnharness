"use client";

import { useEffect, useRef } from "react";
import type { CourseSummary } from "@/src/core";
import { openCourses, refreshCourses, useCourses } from "@/components/course/course-list";
import { useServerEvent, useServerResync } from "@/components/server-events";

const NONE: CourseSummary[] = [];

/** The courses, fresh on the server's own events: titles for the session rows and course hits in the search. */
export function useCourseList(): CourseSummary[] {
	const courses = useCourses();
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const schedule = () => {
		clearTimeout(timer.current);
		timer.current = setTimeout(() => void refreshCourses(), 250);
	};
	useServerEvent("courses-changed", schedule);
	useServerResync(() => void refreshCourses());
	useEffect(() => {
		void openCourses();
		return () => clearTimeout(timer.current);
	}, []);
	return courses ?? NONE;
}
