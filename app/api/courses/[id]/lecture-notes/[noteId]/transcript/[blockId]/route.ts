/** The learner's correction of one block of a lecture's text: { text }, or { choose: "mine" | "new" } between it and a newer reading. No reading ever replaces it. */
import { changeLectureNoteBlock } from "@/src/server";

export const dynamic = "force-dynamic";

export async function PUT(req: Request, { params }: { params: Promise<{ id: string; noteId: string; blockId: string }> }) {
	const { id, noteId, blockId } = await params;
	const body = (await req.json().catch(() => null)) as { text?: unknown; choose?: unknown } | null;
	const change = typeof body?.text === "string" ? { text: body.text } : body?.choose === "mine" || body?.choose === "new" ? { choose: body.choose as "mine" | "new" } : null;
	if (!change) return Response.json({ error: "text must be a string, or choose \"mine\" or \"new\"" }, { status: 400 });
	const done = changeLectureNoteBlock(id, noteId, blockId, change);
	if (done === "ok") return new Response(null, { status: 204 });
	return done === "busy" ? Response.json({ error: "The note is being read" }, { status: 409 }) : Response.json({ error: "Unknown block" }, { status: 404 });
}
