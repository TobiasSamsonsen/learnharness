/**
 * Start syncing a course or session that was left out in the setup (owner, 2026-12-26).
 *
 *   POST { key } → SyncStatus once the round has finished.
 */
import { getSyncService } from "@/src/server";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
	const body = (await req.json().catch(() => null)) as { key?: unknown } | null;
	if (typeof body?.key !== "string") return Response.json({ error: "Body must be {key}" }, { status: 400 });
	return Response.json(await getSyncService().sendLeftOut(body.key));
}
