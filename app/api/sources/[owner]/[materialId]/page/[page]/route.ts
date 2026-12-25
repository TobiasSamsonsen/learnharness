/** One page of a PDF source as a picture (docs/student-tools.md 5). A source's file never changes under its id. */
import { sourcePage } from "@/src/server";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ owner: string; materialId: string; page: string }> }) {
	const { owner, materialId, page } = await params;
	const drawn = await sourcePage(owner, materialId, Number(page));
	if (!drawn.ok) return Response.json({ error: drawn.error }, { status: drawn.status });
	return new Response(new Uint8Array(drawn.value), { headers: { "Content-Type": "image/png", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=86400" } });
}
