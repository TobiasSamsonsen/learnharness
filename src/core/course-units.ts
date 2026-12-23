import type { CourseSkillView, CourseView } from "./contracts/course.ts";
import { isDue } from "./skill-visual.ts";

/**
 * The course as a path (owner plan, 2026-12-21, D4): units from the learning tracks, each a line of skills in order. Pure.
 * There are no locks: a skill that builds on something unlearned is "not started" like any other.
 */

export type PathState = "known" | "learning" | "due" | "next" | "todo";

export interface PathUnit {
	/** Null when the course has no tracks: one line without a heading. */
	label: string | null;
	skills: Array<{ skill: CourseSkillView; state: PathState }>;
	/** Skills known, counted as the course's header counts them (due ones included). */
	known: number;
}

/** The map of a large course (owner, 2026-12-22, E2): its units as boxes. */
export interface UnitMap {
	nodes: Array<{ index: number; label: string; known: number; total: number; due: number; /** The next lesson is in it. */ next: boolean }>;
	/** One arrow between two units whose skills build on each other, by index. When they do so both ways it follows the
	 *  units' order. */
	edges: Array<{ from: number; to: number }>;
}

export function unitMapOf(units: readonly PathUnit[]): UnitMap {
	const unitOf = new Map(units.flatMap((u, i) => u.skills.map((s) => [s.skill.id, i] as const)));
	const arrows = new Set<string>();
	units.forEach((u, to) => {
		for (const { skill } of u.skills) {
			for (const need of skill.requires) {
				const from = unitOf.get(need);
				if (from !== undefined && from !== to) arrows.add(`${from}>${to}`);
			}
		}
	});
	return {
		nodes: units.map((u, index) => ({
			index,
			label: u.label ?? "Skills",
			known: u.known,
			total: u.skills.length,
			due: u.skills.filter((s) => s.state === "due").length,
			next: u.skills.some((s) => s.state === "next"),
		})),
		edges: [...arrows].map((a) => a.split(">").map(Number) as [number, number]).filter(([from, to]) => from < to || !arrows.has(`${to}>${from}`)).map(([from, to]) => ({ from, to })),
	};
}

/** One unit's own map: its skills, what each builds on inside it, and the skills of other units it builds on. */
export function unitSkillsOf(units: readonly PathUnit[], index: number): { skills: PathUnit["skills"]; outside: Array<{ skill: CourseSkillView; unit: number }>; edges: Array<{ from: string; to: string }> } {
	const skills = units[index]?.skills ?? [];
	const own = new Set(skills.map((s) => s.skill.id));
	const outside = new Map<string, { skill: CourseSkillView; unit: number }>();
	const edges: Array<{ from: string; to: string }> = [];
	for (const { skill } of skills) {
		for (const from of skill.requires) {
			if (!own.has(from)) {
				const unit = units.findIndex((u) => u.skills.some((s) => s.skill.id === from));
				if (unit < 0) continue; // a skill of another course
				outside.set(from, { skill: units[unit]!.skills.find((s) => s.skill.id === from)!.skill, unit });
			}
			edges.push({ from, to: skill.id });
		}
	}
	return { skills, outside: [...outside.values()], edges };
}

/** The one lesson the path points at: today's first, else the first in the course's order. */
export function nextLessonOf(data: Pick<CourseView, "plan" | "nextUp">): string | undefined {
	return data.plan.lessons[0] ?? data.nextUp[0];
}

/** The one unit that starts open: where the next lesson is, else the first with something due. -1: none. Pure. */
export function openUnitOf(units: readonly PathUnit[]): number {
	const next = units.findIndex((u) => u.skills.some((s) => s.state === "next"));
	return next >= 0 ? next : units.findIndex((u) => u.skills.some((s) => s.state === "due"));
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
			const state: PathState = skill.learned ? (due.has(id) || isDue(skill, now) ? "due" : skill.known ? "known" : "learning") : id === next ? "next" : "todo";
			return [{ skill, state }];
		});
		return { label, skills, known: skills.filter((s) => s.skill.known).length };
	};
	const units = (data.order.path.tracks ?? []).map((t) => unit(t.label, t.skillIds));
	const rest = data.skills.filter((s) => !placed.has(s.id)).map((s) => s.id);
	units.push(unit(units.some((u) => u.skills.length > 0) ? "Other skills" : null, rest));
	return units.filter((u) => u.skills.length > 0);
}
