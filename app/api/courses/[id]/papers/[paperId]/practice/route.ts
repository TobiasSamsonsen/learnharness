/** POST { taskId } → { id }: a session with exactly this task, already posed. */
import { practiceTask } from "@/src/server";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string; paperId: string }> }) {
	const { id, paperId } = await params;
	const body = (await req.json().catch(() => null)) as { taskId?: unknown } | null;
	const result = await practiceTask(id, paperId, String(body?.taskId ?? ""));
	return result.ok ? Response.json(result.value, { status: 201 }) : Response.json({ error: result.error }, { status: result.status });
}
