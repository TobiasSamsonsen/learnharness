/**
 * The study plan (docs/student-tools.md 3).
 *
 *   GET → StudyPlanView & { calendars }
 *   PUT { minutes: number[7], from, to, overrides? } → settings: when the learner studies
 *   PATCH { date, minutes: number | null } → settings: one day that differs (null: as its weekday)
 */
import { listCalendars, saveStudySettings, setStudyDay, studyPlanView } from "@/src/server";
import { parseExamDate, STUDY_MAX_MINUTES } from "@/src/core";

export const dynamic = "force-dynamic";

export async function GET() {
	return Response.json({ ...studyPlanView(), calendars: listCalendars() });
}

export async function PUT(req: Request) {
	const result = saveStudySettings(await req.json().catch(() => null));
	return result.ok ? Response.json(result.value) : Response.json({ error: result.error }, { status: result.status });
}

export async function PATCH(req: Request) {
	const body = (await req.json().catch(() => null)) as { date?: unknown; minutes?: unknown } | null;
	const date = parseExamDate(body?.date);
	const minutes = body?.minutes;
	if (!date) return Response.json({ error: "date must be a day like 2026-12-12" }, { status: 400 });
	if (minutes !== null && !(typeof minutes === "number" && minutes >= 0 && minutes <= STUDY_MAX_MINUTES)) return Response.json({ error: "minutes must be a number or null" }, { status: 400 });
	const result = setStudyDay(date, minutes);
	return result.ok ? Response.json(result.value) : Response.json({ error: result.error }, { status: result.status });
}
