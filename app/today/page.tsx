import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/** Legacy /today route redirects to /schedule. */
export default function TodayRedirectPage() {
	redirect("/schedule");
}
