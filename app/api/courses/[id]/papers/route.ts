/**
 * A course's old exams and exercise sheets (docs/student-tools.md 1).
 *
 *   GET → PaperList: the papers, and the sources that look like more of them
 *   POST { materialId, solutionId? } → ExamPaper: read one of the course's sources into tasks, in the background
 */
import { addPaper, paperList } from "@/src/server";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
	const list = paperList((await params).id);
	return list ? Response.json(list) : Response.json({ error: "Unknown course" }, { status: 404 });
}

export async function POST(req: Request, { params }: Ctx) {
	const body = (await req.json().catch(() => null)) as { materialId?: unknown; solutionId?: unknown } | null;
	const result = addPaper((await params).id, body ?? {});
	return result.ok ? Response.json(result.value, { status: 202 }) : Response.json({ error: result.error }, { status: result.status });
}
