import { isCompanionMode } from "@/src/core";
import { setCompanionMode } from "@/src/server";

export const dynamic = "force-dynamic";

/** Sketch or Lesson on the connected tablet, pressed on either device. */
export async function POST(req: Request) {
	const body = (await req.json().catch(() => null)) as { mode?: unknown } | null;
	if (!isCompanionMode(body?.mode)) return Response.json({ error: "Invalid mode" }, { status: 400 });
	return Response.json(setCompanionMode(body.mode), { headers: { "Cache-Control": "no-store" } });
}
