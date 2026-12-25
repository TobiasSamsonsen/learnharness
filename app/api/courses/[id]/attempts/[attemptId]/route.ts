/**
 * An attempt at an old exam (docs/student-tools.md 1).
 *
 *   PUT { taskId, text?, sketch?, removePhoto? } → TaskAnswer: save one task's work
 *   POST { action: "submit" } → PaperAttempt: hand it in; { action: "review" } → { id, prompt? }: its session, to go through the mistakes
 *        { action: "pause" | "resume" } → PaperAttempt: stop the clock, or start it again
 *   DELETE: give it up
 */
import { discardAttempt, pauseAttempt, reviewAttempt, saveAnswer, submitAttempt } from "@/src/server";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string; attemptId: string }> };
const reply = <T,>(r: { ok: true; value: T } | { ok: false; status: number; error: string }) => (r.ok ? Response.json(r.value) : Response.json({ error: r.error }, { status: r.status }));

export async function PUT(req: Request, { params }: Ctx) {
	const { id, attemptId } = await params;
	return reply(await saveAnswer(id, attemptId, ((await req.json().catch(() => null)) as object | null) ?? {}));
}

export async function POST(req: Request, { params }: Ctx) {
	const { id, attemptId } = await params;
	const body = (await req.json().catch(() => null)) as { action?: unknown } | null;
	if (body?.action === "submit") return reply(submitAttempt(id, attemptId));
	if (body?.action === "review") return reply(reviewAttempt(id, attemptId));
	if (body?.action === "pause" || body?.action === "resume") return reply(pauseAttempt(id, attemptId, body.action === "pause"));
	return Response.json({ error: "action must be submit, review, pause or resume" }, { status: 400 });
}

export async function DELETE(_req: Request, { params }: Ctx) {
	const { id, attemptId } = await params;
	return reply(discardAttempt(id, attemptId));
}
