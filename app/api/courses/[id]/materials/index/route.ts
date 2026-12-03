/**
 * Index now (fork addition, owner 2026-12-03): queue a course's PDFs that have a text layer and no term index yet, also
 * those already tried since the server started (after an END, a failure or a stop). Scanned PDFs are skipped.
 *
 *   POST → { queued: number }
 */
import { indexMaterialsNow } from "@/src/server";

export const dynamic = "force-dynamic";

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const result = indexMaterialsNow(id);
	return result.ok ? Response.json(result.value) : Response.json({ error: result.error }, { status: result.status });
}
