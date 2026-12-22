import { redirect } from "next/navigation";

/** Today is the first tab of the start screen; old links and shortcuts still work. */
export default function TodayRoute() {
	redirect("/");
}
