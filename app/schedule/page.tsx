import { SchedulePage } from "@/components/schedule-page";
import { todayOverview } from "@/src/server";

export const dynamic = "force-dynamic";

/** The Schedule page: Today's plan and the Mon–Sun weekly overview. */
export default function ScheduleRoute() {
	return <SchedulePage initial={todayOverview()} />;
}
