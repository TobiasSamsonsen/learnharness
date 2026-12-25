/**
 * What sync replaced or removed and still keeps (owner, 2026-12-26).
 *
 *   GET          → { backups }: courses and sessions, newest first.
 *   POST { id }  → { status, error }: put one back on this device (the version here now is backed up first) and sync it.
 */
import { getSyncService } from "@/src/server";

export const dynamic = "force-dynamic";

export function GET() {
	return Response.json({ backups: getSyncService().backups() });
}

export async function POST(req: Request) {
	const body = (await req.json().catch(() => null)) as { id?: unknown } | null;
	if (typeof body?.id !== "string") return Response.json({ error: "Body must be {id}" }, { status: 400 });
	return Response.json(await getSyncService().restore(body.id));
}
