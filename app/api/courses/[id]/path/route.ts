/**
 * The learning path (2026-12-21, src/server/courses.ts setCourseLearningPath / planCoursePath;
 * docs/learning-order-implementation-plan.md step 5).
 *
 *   PATCH { mode?: "path" | "exam" | null, pinned?: string[], tracks?: { label, skillIds }[] | null, summary?: string | null }
 *         → { learningPath }. mode null clears the learner's choice (the automatic default applies again).
 *   POST  { prompt?: string, lectureNoteIds?: string[], predictOnly?: boolean } → runs the path planner ("Follow my course",
 *         "Re-predict"), stores its result and answers { learningPath, previous } (Undo sends `previous` back by PATCH).
 *   POST  { auto: true } → 202 { started }: the page was opened; sorts the course into units in the background, once per course.
 *   400 bad body, unknown skill or no planner model · 404 unknown course · 409 already planning · 502 the planner failed
 */
import { ensureCourseUnits, parseLearningPathPatch, planCoursePath, setCourseLearningPath } from "@/src/server";

export const dynamic = "force-dynamic";

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const parsed = parseLearningPathPatch(await req.json().catch(() => null));
	if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 });
	const set = setCourseLearningPath(id, parsed.patch);
	if (!set.ok) return Response.json({ error: set.error }, { status: set.status });
	return Response.json({ learningPath: set.value });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const body = (await req.json().catch(() => null)) as { prompt?: unknown; lectureNoteIds?: unknown; predictOnly?: unknown; auto?: unknown } | null;
	if (body?.auto === true) return Response.json({ started: ensureCourseUnits(id) }, { status: 202 });
	const prompt = typeof body?.prompt === "string" ? body.prompt : undefined;
	const lectureNoteIds = Array.isArray(body?.lectureNoteIds) ? body.lectureNoteIds.filter((x): x is string => typeof x === "string") : undefined;
	const planned = await planCoursePath(id, { ...(prompt ? { prompt } : {}), ...(lectureNoteIds ? { lectureNoteIds } : {}), ...(body?.predictOnly === true ? { predictOnly: true } : {}) });
	if (!planned.ok) return Response.json({ error: planned.error }, { status: planned.status });
	return Response.json(planned.value);
}
