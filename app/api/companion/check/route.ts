import { parseCompanionMark } from "@/src/core";
import { askComputerForCheck, claimCompanionCheck } from "@/src/server";

export const dynamic = "force-dynamic";

const KEY = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * Check pressed on a connected tablet (owner, 2026-12-22, G7). `{ key, mark }` comes from the tablet and waits until the
 * computer takes the check over, or a moment has passed; `{ claim: id }` comes from the computer that has the problem open.
 */
export async function POST(req: Request) {
	const body = (await req.json().catch(() => null)) as { key?: unknown; mark?: unknown; claim?: unknown } | null;
	const headers = { "Cache-Control": "no-store" };
	if (typeof body?.claim === "string") return Response.json({ ok: claimCompanionCheck(body.claim) }, { headers });
	const mark = parseCompanionMark(body?.mark);
	if (typeof body?.key !== "string" || !KEY.test(body.key) || !mark) return Response.json({ error: "Invalid check" }, { status: 400 });
	return Response.json({ claimed: await askComputerForCheck({ key: body.key, mark }) }, { headers });
}
