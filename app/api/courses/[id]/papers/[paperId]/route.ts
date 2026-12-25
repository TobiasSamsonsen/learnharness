/** One paper: GET → PaperView; POST reads it again after a failure; DELETE takes it away (its graded sessions stay). */
import { paperView, removePaper, rereadPaper } from "@/src/server";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string; paperId: string }> };

export async function GET(_req: Request, { params }: Ctx) {
	const { id, paperId } = await params;
	const view = paperView(id, paperId);
	return view ? Response.json(view) : Response.json({ error: "Unknown paper" }, { status: 404 });
}

export async function POST(_req: Request, { params }: Ctx) {
	const { id, paperId } = await params;
	const result = rereadPaper(id, paperId);
	return result.ok ? Response.json(result.value, { status: 202 }) : Response.json({ error: result.error }, { status: result.status });
}

export async function DELETE(_req: Request, { params }: Ctx) {
	const { id, paperId } = await params;
	return removePaper(id, paperId) ? new Response(null, { status: 204 }) : Response.json({ error: "Unknown paper" }, { status: 404 });
}
