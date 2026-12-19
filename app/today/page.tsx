import { TodayPage } from "@/components/today-page";
import { todayOverview } from "@/src/server";

export const dynamic = "force-dynamic";

/** The Today page: daily summary, actionable courses, and coming up this week. */
export default function TodayRoute() {
	return <TodayPage initial={todayOverview()} />;
}
