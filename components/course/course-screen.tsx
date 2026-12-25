"use client";

import { notFound } from "next/navigation";
import { use, useEffect, useState } from "react";
import { CoursePage, type CoursePayload } from "@/components/course-page";
import { CourseOpening } from "@/components/course/course-opening";
import { appStands } from "@/components/motion/page-turn";
import type { Pace } from "@/src/core";

export interface CourseRead {
	initial: CoursePayload;
	folders: readonly string[];
	globalPace?: Pace;
}

/**
 * The course page while it is read and after. Opened from inside the app, the template stands at once and the course takes its
 * place the moment it arrives, also while the page is still growing from its card. That is why this is plain state and not a
 * Suspense fallback (loading.tsx): React holds a fallback's replacement back until the movement is over, 400 ms. A page
 * loaded from its address has nothing on screen before it, so the server waits and sends the course itself.
 */
export function CourseScreen({ courseId, read }: { courseId: string; read: Promise<CourseRead | null> }) {
	const [first] = useState(() => !appStands());
	const [arrived, setArrived] = useState<{ course: CourseRead | null } | { error: unknown } | null>(null);
	useEffect(() => {
		if (first) return;
		let here = true;
		read.then((course) => here && setArrived({ course }), (error: unknown) => here && setArrived({ error }));
		return () => { here = false; };
	}, [first, read]);
	if (!first && arrived === null) return <CourseOpening />;
	if (arrived && "error" in arrived) throw arrived.error;
	const course = first ? use(read) : arrived!.course;
	if (!course) notFound();
	return <CoursePage courseId={courseId} folders={course.folders} globalPace={course.globalPace} initial={course.initial} />;
}
