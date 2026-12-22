import { redirect } from "next/navigation";

/** Today is the start screen now; old links and shortcuts still work. */
export default function TodayRoute() {
	redirect("/");
}
