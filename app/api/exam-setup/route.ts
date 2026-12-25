/** How old exams are taken and graded, for every course (core/exam-setup.ts). PUT ExamSetup → what was kept. */
import { saveExamSetup } from "@/src/server";

export const dynamic = "force-dynamic";

export async function PUT(req: Request) {
	const body = (await req.json().catch(() => null)) as unknown;
	if (typeof body !== "object" || body === null) return Response.json({ error: "An exam setup is required" }, { status: 400 });
	return Response.json(saveExamSetup(body));
}
