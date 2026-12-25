/** GET → the next four weeks of the study plan, with exams and deadlines, as an .ics file for any calendar app. */
import { studyPlanEntries } from "@/src/server";
import { planToCalendar } from "@/src/core";

export const dynamic = "force-dynamic";

export async function GET() {
	return new Response(planToCalendar(studyPlanEntries(), Date.now()), {
		headers: { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": 'attachment; filename="study-plan.ics"', "Cache-Control": "no-store" },
	});
}
