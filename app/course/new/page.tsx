import { NewCourseOnboarding } from "@/components/course-onboarding";
import { PageMotion } from "@/components/motion/pages";
import { DEFAULT_LESSON_LANGUAGE } from "@/src/core";
import { listCourseSummaries, readSettingsRecord } from "@/src/server";

export const dynamic = "force-dynamic";

/** Step 1 of creating a new course — creates the record only when Step 1 is submitted. */
export default function NewCourseRoute() {
	const summaries = listCourseSummaries().filter((c) => !c.archived);
	const folders = [...new Set(summaries.flatMap((c) => (c.folder ? [c.folder] : [])))].sort((a, b) => b.localeCompare(a));
	const settings = readSettingsRecord();
	const defaultLanguage = settings?.general?.language ?? DEFAULT_LESSON_LANGUAGE;
	const defaultPace = settings?.general?.pace;
	return <PageMotion><NewCourseOnboarding folders={folders} defaultLanguage={defaultLanguage} defaultPace={defaultPace} /></PageMotion>;
}
