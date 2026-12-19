/**
 * The sidebar's Today list and /today overview (src/server/courses.ts todayOverview).
 *
 *   GET → { courses: TodayCourse[], upcoming: TodayUpcomingCourse[], totalActive: number }
 */
import { todayOverview } from "@/src/server";

export const dynamic = "force-dynamic";

export async function GET() {
	return Response.json(todayOverview());
}
