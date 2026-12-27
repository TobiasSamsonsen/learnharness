/**
 * What the schedule and the course module need to know of the cards (docs/cards.md). Free of agent and provider imports, since
 * the start screen reads it (today-overview.ts); making cards and taking a round are in cards.ts.
 */
import { cardCounts, type CardCounts, type CardCourse, type LessonCards } from "../core/cards.ts";
import type { CourseRecord } from "../core/contracts.ts";
import { examInstant } from "../core/exam-plan.ts";
import type { SkillState } from "../core/mastery.ts";
import { cardStore } from "../store/cards.ts";

/** A skill's cards being made, or waiting for their turn. */
export interface CardRun { courseId: string; skillId: string; controller: AbortController; more: boolean }

const RUNS_KEY = Symbol.for("lh.cardRuns");
export function cardRuns(): Map<string, CardRun> {
	const g = globalThis as Record<symbol, Map<string, CardRun> | undefined>;
	return (g[RUNS_KEY] ??= new Map());
}
export const cardRunKey = (courseId: string, skillId: string): string => `${courseId}/${skillId}`;
/** How many skills' cards are being made (the idle check reads this). */
export const cardRunCount = (): number => cardRuns().size;

export function cancelCourseCards(courseId: string): void {
	for (const [key, run] of cardRuns()) {
		if (run.courseId !== courseId) continue;
		run.controller.abort();
		cardRuns().delete(key);
	}
}

/** Everything of a deleted course. */
export function removeCourseCards(courseId: string): void {
	cancelCourseCards(courseId);
	cardStore.removeCourse(courseId);
}

interface Learned { skills: ReadonlyMap<string, { name: string }>; skillStates: ReadonlyMap<string, SkillState>; now: number }

export function cardCourseOf(course: CourseRecord, ctx: Learned): CardCourse {
	const sets = cardStore.sets(course.id);
	const examAt = examInstant(course.examDate, ctx.now);
	return {
		courseId: course.id,
		title: course.title,
		sets,
		reviews: sets.length > 0 ? cardStore.reviews(course.id) : [],
		skills: new Map(course.skills.flatMap((id) => { const s = ctx.skills.get(id); return s ? [[id, s.name] as const] : []; })),
		learned: new Set(course.skills.filter((id) => ctx.skillStates.has(id))),
		...(examAt !== undefined ? { examAt } : {}),
	};
}
export const cardCountsOf = (course: CourseRecord, ctx: Learned): CardCounts => cardCounts(cardCourseOf(course, ctx), ctx.now);

/** The cards of a finished lesson's skill, for its ending. */
export function lessonCardsOf(courseId: string, skillId: string): LessonCards | undefined {
	const set = cardStore.set(courseId, skillId);
	if (cardRuns().has(cardRunKey(courseId, skillId))) return { status: "making", count: set?.cards.length ?? 0 };
	if (!set) return undefined;
	if (set.cards.length > 0) return { status: "ready", count: set.cards.length };
	return set.error ? { status: "failed", count: 0 } : undefined;
}
