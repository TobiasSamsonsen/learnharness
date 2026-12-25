/**
 * "I disagree with this grade" on a graded practice problem or a finished lesson (server/practice-grade.ts appealGrade).
 *
 *   POST { toolCallId, reason } → { ok: true, raised }
 *   400 bad body · 404 unknown session or problem · 409 a turn is running, not graded, or objected to before · 502 no answer.
 */
import { appealGrade } from "@/src/server";
import { APPEAL_MAX_CHARS } from "@/src/core";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const body = (await req.json().catch(() => null)) as { toolCallId?: unknown; reason?: unknown } | null;
	const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
	if (!body || typeof body.toolCallId !== "string" || body.toolCallId === "" || reason === "" || reason.length > APPEAL_MAX_CHARS) return Response.json({ error: "toolCallId and reason are required" }, { status: 400 });
	const result = await appealGrade(id, body.toolCallId, reason);
	return result.ok ? Response.json(result) : Response.json({ error: result.error }, { status: result.status });
}
