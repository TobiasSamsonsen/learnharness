/**
 * POST { mode, skillId?, skillIds?, lessonMinutes?, retest?, minutes?, size?, mixed?, difficulty? } → { id, title, prompt } — start a session from
 * the course (fork addition — docs/courses.md §4). learn needs a skill;
 * practice takes one skill, a chosen set (skillIds, 2026-11-14: any learned or
 * next-up skill, known ones too) or, without either, everything being learned;
 * review and placement take the course's due / all skills. The client opens
 * /chat/<id>?prompt=<prompt>.
 */
import { createCourseSession, parseLessonMinutesField } from "@/src/server";
import { COURSE_MODES, isDifficulty, parseSessionMinutes, type CourseMode } from "@/src/core";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const body = (await req.json().catch(() => null)) as { mode?: unknown; skillId?: unknown; skillIds?: unknown; lessonMinutes?: unknown; retest?: unknown; minutes?: unknown; size?: unknown; mixed?: unknown; difficulty?: unknown } | null;
	const mode = body?.mode as CourseMode;
	if (!COURSE_MODES.includes(mode)) {
		return Response.json({ error: `mode must be one of ${COURSE_MODES.join(", ")}` }, { status: 400 });
	}
	const skillId = typeof body?.skillId === "string" ? body.skillId : undefined;
	let skillIds: string[] | undefined;
	if (body?.skillIds !== undefined) {
		if (!Array.isArray(body.skillIds) || !body.skillIds.every((s) => typeof s === "string" && s !== "")) {
			return Response.json({ error: "skillIds must be a list of skill ids" }, { status: 400 });
		}
		skillIds = body.skillIds as string[];
	}
	let lessonMinutes: number | undefined;
	if (body?.lessonMinutes !== undefined) {
		const parsed = parseLessonMinutesField(body.lessonMinutes);
		if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 });
		lessonMinutes = parsed.lessonMinutes;
	}
	const minutes = body?.minutes === undefined ? undefined : parseSessionMinutes(body.minutes);
	if (minutes === null) return Response.json({ error: "minutes must be a number from 5 to 600" }, { status: 400 });
	const size = typeof body?.size === "number" && Number.isInteger(body.size) && body.size >= 1 && body.size <= 6 ? body.size : undefined;
	const result = createCourseSession(id, mode, skillId, lessonMinutes, skillIds, body?.retest === true, {
		...(minutes !== undefined ? { minutes } : {}),
		...(size !== undefined ? { size } : {}),
		...(body?.mixed === true ? { mixed: true } : {}),
		...(isDifficulty(body?.difficulty) ? { difficulty: body.difficulty } : {}),
	});
	return result.ok ? Response.json(result.value, { status: 201 }) : Response.json({ error: result.error }, { status: result.status });
}
