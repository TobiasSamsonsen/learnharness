/**
 * Answer for a course or session a sync round held back (owner, 2026-12-26).
 *
 *   POST { key, side: "device" | "repo", stamp } → { status, changed, error }
 *
 * `stamp` names the two versions that were shown; an answer about other versions does nothing (`changed`).
 */
import { getSyncService } from "@/src/server";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
	const body = (await req.json().catch(() => null)) as { key?: unknown; side?: unknown; stamp?: unknown } | null;
	if (typeof body?.key !== "string" || typeof body.stamp !== "string" || (body.side !== "device" && body.side !== "repo")) {
		return Response.json({ error: "Body must be {key, side, stamp}" }, { status: 400 });
	}
	return Response.json(await getSyncService().answer(body.key, body.side, body.stamp));
}
