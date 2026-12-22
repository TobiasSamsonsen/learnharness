/**
 * The Schedule overview endpoint (src/server/courses.ts todayOverview).
 *
 *   GET → { courses: TodayCourse[], upcoming: TodayUpcomingCourse[], totalActive: number, week: ScheduleWeek }
 */
import { todayOverview } from "@/src/server";

export const dynamic = "force-dynamic";

export async function GET() {
	return Response.json(todayOverview());
}
