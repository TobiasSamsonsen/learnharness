import { notFound } from "next/navigation";
import { CoursePage } from "@/components/course-page";
import { PageMotion } from "@/components/motion/pages";
import { courseDrafting, courseView, courseWeighing, listCourseSummaries, readSettingsRecord } from "@/src/server";

export const dynamic = "force-dynamic";

/** A course's page (fork addition — docs/courses.md §6). The view is
 *  server-read for the first frame; the client refetches on events. */
export default async function CourseRoute({ params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const view = courseView(id);
	if (!view) notFound();
	const activeFolders = listCourseSummaries()
		.filter((c) => !c.archived)
		.flatMap((c) => (c.folder ? [c.folder] : []));
	if (view.course.folder) activeFolders.push(view.course.folder);
	const folders = [...new Set(activeFolders)].sort((a, b) => b.localeCompare(a));
	const globalPace = readSettingsRecord()?.general?.pace;
	return (
		<PageMotion>
			<CoursePage
				key={id}
				courseId={id}
				folders={folders}
				globalPace={globalPace}
				initial={{ ...view, drafting: courseDrafting(id), weighing: courseWeighing(id) }}
			/>
		</PageMotion>
	);
}
