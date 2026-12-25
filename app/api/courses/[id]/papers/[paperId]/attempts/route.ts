/** POST { taskIds?, minutes?, rules? } → PaperAttempt: start the clock on a paper or on some of its tasks (rules: core/exam-setup.ts). */
import { startAttempt } from "@/src/server";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string; paperId: string }> }) {
	const { id, paperId } = await params;
	const result = startAttempt(id, paperId, ((await req.json().catch(() => null)) as object | null) ?? {});
	return result.ok ? Response.json(result.value, { status: 201 }) : Response.json({ error: result.error }, { status: result.status });
}
