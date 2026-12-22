import type { CourseSkillView, CourseView } from "./contracts/course.ts";
import { isDue } from "./skill-visual.ts";

/**
 * The course as a path (owner plan, 2026-12-21, D4): units from the learning tracks, each a line of skills in order. Pure.
 * There are no locks: a skill that builds on something unlearned is "not started" like any other.
 */

export type PathState = "learned" | "due" | "next" | "todo";

export interface PathUnit {
	/** Null when the course has no tracks: one line without a heading. */
	label: string | null;
	skills: Array<{ skill: CourseSkillView; state: PathState }>;
	/** Skills learned (due ones included: they were learned). */
	learned: number;
}

/** The one lesson the path points at: today's first, else the first in the course's order. */
export function nextLessonOf(data: Pick<CourseView, "plan" | "nextUp">): string | undefined {
	return data.plan.lessons[0] ?? data.nextUp[0];
}

export function courseUnits(data: Pick<CourseView, "skills" | "review" | "nextUp" | "plan" | "order">, now: number): PathUnit[] {
	const byId = new Map(data.skills.map((s) => [s.id, s]));
	const due = new Set(data.review);
	const next = nextLessonOf(data);
	const placed = new Set<string>();
	const unit = (label: string | null, ids: readonly string[]): PathUnit => {
		const skills = ids.flatMap((id) => {
			const skill = byId.get(id);
			if (!skill || placed.has(id)) return [];
			placed.add(id);
			const state: PathState = skill.learned ? (due.has(id) || isDue(skill, now) ? "due" : "learned") : id === next ? "next" : "todo";
			return [{ skill, state }];
		});
		return { label, skills, learned: skills.filter((s) => s.skill.learned).length };
	};
	const units = (data.order.path.tracks ?? []).map((t) => unit(t.label, t.skillIds));
	const rest = data.skills.filter((s) => !placed.has(s.id)).map((s) => s.id);
	units.push(unit(units.some((u) => u.skills.length > 0) ? "Other skills" : null, rest));
	return units.filter((u) => u.skills.length > 0);
}
