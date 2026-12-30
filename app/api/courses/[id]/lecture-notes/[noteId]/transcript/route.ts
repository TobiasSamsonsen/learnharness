/** A lecture's text (fork addition, 2026-11-19; one file per lecture since 2026-12-30): its blocks in page order, its state, its index lines. */
import { lectureNoteText } from "@/src/server";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string; noteId: string }> }) {
	const { id, noteId } = await params;
	const view = lectureNoteText(id, noteId);
	return view ? Response.json(view) : Response.json({ error: "Unknown note" }, { status: 404 });
}
