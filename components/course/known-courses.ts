import type { CourseSummary } from "@/src/core";

/** The last course list any page read, so a course can be named the moment it is opened. */
let known: ReadonlyMap<string, CourseSummary> = new Map();

export function noteCourses(courses: readonly CourseSummary[]): void {
	known = new Map(courses.map((c) => [c.id, c]));
}

export const knownCourse = (id: string): CourseSummary | undefined => known.get(id);
