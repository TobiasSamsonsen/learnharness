/** One source's content for the viewer: text as JSON, a picture as it is, a PDF as its page count (docs/student-tools.md 5). */
import { sourceContent } from "@/src/server";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ owner: string; materialId: string }> }) {
	const { owner, materialId } = await params;
	const found = await sourceContent(owner, materialId);
	if (!found.ok) return Response.json({ error: found.error }, { status: found.status });
	if (found.value.type !== "image") return Response.json(found.value);
	return new Response(new Uint8Array(found.value.bytes), { headers: { "Content-Type": found.value.mime, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=86400" } });
}
