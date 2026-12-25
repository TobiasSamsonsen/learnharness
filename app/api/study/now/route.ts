/** GET ?minutes=20 → { blocks }: what fits in the time there is, best first (docs/student-tools.md 2). */
import { studyNow } from "@/src/server";
import { parseSessionMinutes } from "@/src/core";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
	const minutes = parseSessionMinutes(Number(new URL(req.url).searchParams.get("minutes")));
	if (minutes === null) return Response.json({ error: "minutes must be a number from 5 to 600" }, { status: 400 });
	return Response.json({ blocks: studyNow(minutes) });
}
