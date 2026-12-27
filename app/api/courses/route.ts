/**
 * Courses (fork addition — docs/courses.md §5).
 *
 *   GET  → { courses: CourseSummary[] } — the sidebar's rows (% known, due)
 *   POST { title?, language?, folder?, examDate?, lessonMinutes? } → { id, title } — a new course
 */
import { isLessonLanguage } from "@/src/core";
import { createCourse, listCourseSummaries, parseExamDateField, parseFolderField, parseLessonMinutesField } from "@/src/server";

export const dynamic = "force-dynamic";

export async function GET() {
	return Response.json({ courses: listCourseSummaries() });
}

export async function POST(req: Request) {
	const body = (await req.json().catch(() => ({}))) as {
		title?: unknown;
		language?: unknown;
		folder?: unknown;
		examDate?: unknown;
		lessonMinutes?: unknown;
	};
	let language: "en" | "nb" | undefined;
	if (body.language !== undefined) {
		if (!isLessonLanguage(body.language)) return Response.json({ error: "Unsupported language" }, { status: 400 });
		language = body.language;
	}
	let folder: string | undefined;
	if (body.folder !== undefined) {
		const parsed = parseFolderField(body.folder);
		if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 });
		folder = parsed.folder;
	}
	let examDate: string | undefined;
	if (body.examDate !== undefined) {
		const parsed = parseExamDateField(body.examDate);
		if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 });
		examDate = parsed.date;
	}
	let lessonMinutes: number | undefined;
	if (body.lessonMinutes !== undefined && body.lessonMinutes !== null) {
		const parsed = parseLessonMinutesField(body.lessonMinutes);
		if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 });
		lessonMinutes = parsed.lessonMinutes;
	}
	const course = createCourse(typeof body.title === "string" ? body.title : "", {
		...(language !== undefined ? { language } : {}),
		...(folder !== undefined ? { folder } : {}),
		...(examDate !== undefined ? { examDate } : {}),
		...(lessonMinutes !== undefined ? { lessonMinutes } : {}),
	});
	return Response.json({ id: course.id, title: course.title }, { status: 201 });
}
