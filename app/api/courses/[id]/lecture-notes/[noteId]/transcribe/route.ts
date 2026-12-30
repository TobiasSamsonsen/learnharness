/** Read a lecture note's ink to text now. Body: {} (what changed), { all: true } or { blocks: string[] } (these again). Runs in the background. */
import { rereadLectureNote } from "@/src/server";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string; noteId: string }> }) {
	const { id, noteId } = await params;
	const body = (await req.json().catch(() => ({}))) as { blocks?: unknown; all?: unknown } | null;
	const what = Array.isArray(body?.blocks) ? (body.blocks as unknown[]).filter((s): s is string => typeof s === "string") : body?.all === true ? "all" : "changed";
	return rereadLectureNote(id, noteId, what) ? Response.json({ ok: true }, { status: 202 }) : Response.json({ error: "Unknown note" }, { status: 404 });
}
