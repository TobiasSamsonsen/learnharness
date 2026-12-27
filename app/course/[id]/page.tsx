import { notFound } from "next/navigation";
import { CourseScreen, type CourseRead } from "@/components/course/course-screen";
import { PageMotion } from "@/components/motion/pages";
import { DEFAULT_LESSON_MINUTES, lessonMinutesIn } from "@/src/core";
import { courseDrafting, courseView, courseWeighing, listCourseSummaries, readSettingsRecord, stores } from "@/src/server";

export const dynamic = "force-dynamic";

function readCourse(id: string): CourseRead | null {
	const view = courseView(id);
	if (!view) return null;
	const activeFolders = listCourseSummaries()
		.filter((c) => !c.archived)
		.flatMap((c) => (c.folder ? [c.folder] : []));
	if (view.course.folder) activeFolders.push(view.course.folder);
	return {
		initial: { ...view, drafting: courseDrafting(id), weighing: courseWeighing(id) },
		folders: [...new Set(activeFolders)].sort((a, b) => b.localeCompare(a)),
		globalLessonMinutes: lessonMinutesIn(readSettingsRecord()?.general) ?? DEFAULT_LESSON_MINUTES,
	};
}

/** A course's page (fork addition — docs/courses.md §6). The view is
 *  server-read for the first frame; the client refetches on events. */
export default async function CourseRoute({ params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	if (!stores.courseStore.getCourse(id)) notFound();
	// Reading a course blocks the server's one thread, so the template goes out first. It needs a few turns of the event loop to
	// leave (the answer is compressed); with 1 ms it left together with the course.
	const read = new Promise<CourseRead | null>((resolve, reject) => {
		setTimeout(() => {
			try { resolve(readCourse(id)); }
			catch (error) { reject(error); }
		}, 10);
	});
	return <PageMotion><CourseScreen key={id} courseId={id} read={read} /></PageMotion>;
}
