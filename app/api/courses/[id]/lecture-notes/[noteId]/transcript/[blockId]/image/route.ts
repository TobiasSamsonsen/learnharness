/** The handwriting one block of a lecture's text was read from, as a PNG (the Text view shows it beside the text). */
import { lectureNoteBlockImage } from "@/src/server";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string; noteId: string; blockId: string }> }) {
	const { id, noteId, blockId } = await params;
	const png = await lectureNoteBlockImage(id, noteId, blockId);
	if (!png) return Response.json({ error: "Unknown block" }, { status: 404 });
	return new Response(png as Uint8Array<ArrayBuffer>, { headers: { "Content-Type": "image/png", "Cache-Control": "private, max-age=300" } });
}
