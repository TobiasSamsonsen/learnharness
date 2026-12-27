/**
 * One course (fork addition — docs/courses.md §5).
 *
 *   GET    → CourseView + { drafting } — the record, every skill's box and
 *            state, the route (review / next up / locked / known), sessions
 *   PATCH  { title? , language? , lessonMinutes? , examDate? , weights? , folder? } → rename, set the course's
 *            language (what its next draft and its sessions are written in),
 *            its lesson length (null clears it: the global default), its exam
 *            date ("2026-12-12"; null clears it), and/or skills' exam weights
 *            ({ skillId: 0-3 | null }; a hand edit survives a re-weigh), and/or its
 *            sidebar folder (a name, 1 to 60 characters; null or blank takes it out),
 *            and/or its tests and hand-ins (deadlines: the whole list, core/study-plan.ts)
 *   DELETE → the record and its material; its skills stay in the graph
 */
import { isLessonLanguage } from "@/src/core";
import {
	courseDrafting,
	courseView,
	courseWeighing,
	deleteCourse,
	parseExamDateField,
	parseFolderField,
	parseLessonMinutesField,
	parseWeightsField,
	renameCourse,
	setCourseArchived,
	setCourseDeadlines,
	setCourseExamDate,
	setCourseFolder,
	setCourseLanguage,
	setCourseOnboardingCompleted,
	setCourseLessonMinutes,
	setCourseSkillWeights,
} from "@/src/server";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const view = courseView(id);
	if (!view) return Response.json({ error: "Unknown course" }, { status: 404 });
	return Response.json({ ...view, drafting: courseDrafting(id), weighing: courseWeighing(id) });
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const body = (await req.json().catch(() => null)) as {
		title?: unknown;
		language?: unknown;
		lessonMinutes?: unknown;
		examDate?: unknown;
		weights?: unknown;
		folder?: unknown;
		onboardingCompleted?: unknown;
		archived?: unknown;
		deadlines?: unknown;
	} | null;
	const hasLanguage = body?.language !== undefined;
	const hasLessonMinutes = body?.lessonMinutes !== undefined;
	const hasExamDate = body?.examDate !== undefined;
	const hasWeights = body?.weights !== undefined;
	const hasFolder = body?.folder !== undefined;
	const hasOnboarding = body?.onboardingCompleted !== undefined;
	const hasArchived = body?.archived !== undefined;
	const hasDeadlines = body?.deadlines !== undefined;
	// A body with none of the other fields keeps the original rejection (a rename needs a title).
	if (body?.title !== undefined || (!hasLanguage && !hasLessonMinutes && !hasExamDate && !hasWeights && !hasFolder && !hasOnboarding && !hasArchived && !hasDeadlines)) {
		if (typeof body?.title !== "string" || body.title.trim() === "") {
			return Response.json({ error: "title must be a non-empty string" }, { status: 400 });
		}
	}
	if (hasOnboarding && typeof body?.onboardingCompleted !== "boolean") {
		return Response.json({ error: "onboardingCompleted must be a boolean" }, { status: 400 });
	}
	if (hasArchived && typeof body?.archived !== "boolean") {
		return Response.json({ error: "archived must be a boolean" }, { status: 400 });
	}
	if (hasLanguage && !isLessonLanguage(body?.language)) {
		return Response.json({ error: "Unsupported language" }, { status: 400 });
	}
	// lessonMinutes: a length sets the course's own; null clears it (back to the global default)
	let lessonMinutes: number | undefined;
	if (hasLessonMinutes && body?.lessonMinutes !== null) {
		const parsed = parseLessonMinutesField(body?.lessonMinutes);
		if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 });
		lessonMinutes = parsed.lessonMinutes;
	}
	let examDate: string | undefined;
	if (hasExamDate) {
		const parsed = parseExamDateField(body?.examDate);
		if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 });
		examDate = parsed.date;
	}
	let folder: string | undefined;
	if (hasFolder) {
		const parsed = parseFolderField(body?.folder);
		if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 });
		folder = parsed.folder;
	}
	let weights: Record<string, number | null> | undefined;
	if (hasWeights) {
		const parsed = parseWeightsField(body?.weights);
		if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 });
		weights = parsed.weights;
	}
	let course = null;
	if (typeof body?.title === "string") course = renameCourse(id, body.title);
	if (isLessonLanguage(body?.language) && (typeof body?.title !== "string" || course)) course = setCourseLanguage(id, body.language);
	if (hasLessonMinutes && (typeof body?.title !== "string" || course)) course = setCourseLessonMinutes(id, lessonMinutes);
	if (hasExamDate && (typeof body?.title !== "string" || course)) course = setCourseExamDate(id, examDate);
	if (hasFolder && (typeof body?.title !== "string" || course)) course = setCourseFolder(id, folder);
	if (hasOnboarding && (typeof body?.title !== "string" || course)) course = setCourseOnboardingCompleted(id, body.onboardingCompleted as boolean);
	if (hasArchived && (typeof body?.title !== "string" || course)) course = setCourseArchived(id, body.archived as boolean);
	if (weights) {
		const set = setCourseSkillWeights(id, weights);
		if (!set.ok) return Response.json({ error: set.error }, { status: set.status });
		course = set.value;
	}
	if (hasDeadlines) {
		const set = setCourseDeadlines(id, body?.deadlines);
		if (!set.ok) return Response.json({ error: set.error }, { status: set.status });
		course = set.value;
	}
	return course
		? Response.json({
				title: course.title,
				...(course.language ? { language: course.language } : {}),
				...(course.lessonMinutes !== undefined ? { lessonMinutes: course.lessonMinutes } : {}),
				...(course.examDate ? { examDate: course.examDate } : {}),
				...(course.folder ? { folder: course.folder } : {}),
				...(course.deadlines ? { deadlines: course.deadlines } : {}),
				...(course.onboardingCompleted !== undefined ? { onboardingCompleted: course.onboardingCompleted } : {}),
				...(course.archived ? { archived: true } : hasArchived ? { archived: false } : {}),
				...(course.archivedAt ? { archivedAt: course.archivedAt } : {}),
			})
		: Response.json({ error: "Unknown course" }, { status: 404 });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	return deleteCourse(id) ? Response.json({ ok: true }) : Response.json({ error: "Unknown course" }, { status: 404 });
}
