import { redirect } from "next/navigation";

/** The week is a tab of the start screen (components/schedule-page.tsx); this address opens it. */
export default function ScheduleRoute() {
	redirect("/?view=week");
}
