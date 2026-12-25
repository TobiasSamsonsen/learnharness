/**
 * An attempt at an old exam (docs/student-tools.md 1).
 *
 *   PUT { taskId, text?, sketch?, removePhoto? } → TaskAnswer: save one task's work
 *   POST { action: "submit" } → PaperAttempt: hand it in; { action: "review" } → { id, prompt? }: its session, to go through the mistakes
 *        { action: "pause" | "resume" } → PaperAttempt: stop the clock, or start it again
 *        { action: "open" | "hand-in", taskId } → PaperAttempt: one problem at a time, work on this one, or hand it in
 *   DELETE: give it up
 */
import { discardAttempt, handInTask, openTask, pauseAttempt, reviewAttempt, saveAnswer, submitAttempt } from "@/src/server";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string; attemptId: string }> };
const reply = <T,>(r: { ok: true; value: T } | { ok: false; status: number; error: string }) => (r.ok ? Response.json(r.value) : Response.json({ error: r.error }, { status: r.status }));

export async function PUT(req: Request, { params }: Ctx) {
	const { id, attemptId } = await params;
	return reply(await saveAnswer(id, attemptId, ((await req.json().catch(() => null)) as object | null) ?? {}));
}

export async function POST(req: Request, { params }: Ctx) {
	const { id, attemptId } = await params;
	const body = (await req.json().catch(() => null)) as { action?: unknown; taskId?: unknown } | null;
	if (body?.action === "submit") return reply(submitAttempt(id, attemptId));
	if (body?.action === "review") return reply(reviewAttempt(id, attemptId));
	if (body?.action === "pause" || body?.action === "resume") return reply(pauseAttempt(id, attemptId, body.action === "pause"));
	if (body?.action === "open") return reply(openTask(id, attemptId, String(body.taskId ?? "")));
	if (body?.action === "hand-in") return reply(handInTask(id, attemptId, String(body.taskId ?? "")));
	return Response.json({ error: "action must be submit, review, pause, resume, open or hand-in" }, { status: 400 });
}

export async function DELETE(_req: Request, { params }: Ctx) {
	const { id, attemptId } = await params;
	return reply(discardAttempt(id, attemptId));
}
