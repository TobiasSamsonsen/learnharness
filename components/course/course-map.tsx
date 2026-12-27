"use client";

import { ArrowLeftIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useInteractionLayer } from "@/components/interaction-layers";
import type { NodeLook } from "@/components/plan-block";
import { blockLayout, chartMeasure, type LayoutNode } from "@/components/plan-layout";
import { mapFloor, READABLE_ZOOM, SkillMap } from "@/components/skill-map";
import { ACTION } from "@/components/ui/styles";
import { courseUnits, unitMapOf, unitSkillsOf, type CourseView, type PathState } from "@/src/core";

/**
 * The course's Map view (owner, 2026-12-22, E2): a course that fits readably is one map of its skills. A larger one opens on
 * its units, each a box with what is known and due; a tap opens that unit's own skills, with small links to the skills of
 * other units they build on. The states are the path's: known, learning, due, next, not started.
 */

const LOOK: Record<PathState, NodeLook> = {
	known: { box: "fill-success-container stroke-success-container", text: "fill-on-success-container" },
	learning: { box: "fill-primary-container stroke-primary-container", text: "fill-on-primary-container" },
	due: { box: "fill-review-container stroke-review-container", text: "fill-on-review-container" },
	next: { box: "fill-primary stroke-primary", text: "fill-primary-foreground" },
	todo: { box: "fill-container-high stroke-container-high", text: "fill-foreground" },
};
const LINK: NodeLook = { box: "fill-background stroke-muted-foreground/60", text: "fill-muted-foreground", dashed: true };
const WORD: Record<PathState, string | undefined> = { known: "Known", learning: "Learning", due: "Review due", next: "Up next", todo: undefined };

const UNIT = "unit:";
const OUTSIDE = "link:";

/** The inline map's height at this window height (skill-map.tsx: clamp(400px, 64dvh, 660px)). */
const mapHeight = (windowHeight: number) => Math.min(660, Math.max(400, windowHeight * 0.64));

/** Whether the whole course can be read as one map in this frame. Pure. */
export function fitsReadably(nodes: readonly LayoutNode[], edges: ReadonlyArray<{ from: string; to: string }>, frame: { w: number; h: number }): boolean {
	const { width, height } = blockLayout(nodes, edges, chartMeasure);
	return mapFloor({ w: width, h: height }, frame) >= READABLE_ZOOM;
}

/** What a unit's box says under its name. Pure. */
export function unitNote(unit: { known: number; total: number; due: number }, matches?: number): string {
	if (matches !== undefined) return matches === 1 ? "1 match" : `${matches} matches`;
	return `${unit.known} of ${unit.total} known${unit.due > 0 ? ` · ${unit.due} due` : ""}`;
}

export function CourseMap({ data, now, highlightedIds, onSelectSkill }: {
	data: CourseView;
	now: number;
	/** The skills the search or a filter matches; undefined without one. */
	highlightedIds?: ReadonlySet<string>;
	onSelectSkill: (id: string) => void;
}) {
	const units = useMemo(() => courseUnits(data, now), [data, now]);
	const root = useRef<HTMLDivElement>(null);
	const [frame, setFrame] = useState<{ w: number; h: number } | null>(null);
	useEffect(() => {
		const el = root.current;
		if (!el) return;
		const measure = () => setFrame({ w: el.clientWidth, h: mapHeight(window.innerHeight) });
		measure();
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(measure);
		observer.observe(el);
		return () => observer.disconnect();
	}, []);

	const all = useMemo(() => {
		const states = new Map(units.flatMap((u) => u.skills.map((s) => [s.skill.id, s.state] as const)));
		const ids = new Set(data.skills.map((s) => s.id));
		return {
			states,
			nodes: data.skills.map((s): LayoutNode => ({ id: s.id, title: s.name, note: WORD[states.get(s.id) ?? "todo"] })),
			edges: data.skills.flatMap((s) => s.requires.filter((r) => ids.has(r)).map((from) => ({ from, to: s.id }))),
		};
	}, [data.skills, units]);
	const readable = useMemo(() => frame === null || fitsReadably(all.nodes, all.edges, frame), [all, frame]);
	const byUnit = !readable && units.length > 1;

	const [open, setOpen] = useState<number | null>(null);
	const unit = byUnit && open !== null && units[open] ? open : null;
	useInteractionLayer({ kind: "view", enabled: unit !== null, coversPage: true, rootRef: root, onClose: () => { setOpen(null); return "closed"; } });

	const focus = useMemo(() => [...all.states].filter(([, s]) => s === "next" || s === "due").map(([id]) => id), [all.states]);
	const overview = useMemo(() => unitMapOf(units), [units]);
	const shown = useMemo(() => {
		if (!byUnit) return { nodes: all.nodes, edges: all.edges, focus, highlighted: highlightedIds, look: (id: string) => LOOK[all.states.get(id) ?? "todo"] };
		if (unit === null) {
			const matches = (i: number) => (highlightedIds ? units[i]!.skills.filter((s) => highlightedIds.has(s.skill.id)).length : undefined);
			return {
				nodes: overview.nodes.map((u): LayoutNode => ({ id: UNIT + u.index, title: u.label, note: unitNote(u, matches(u.index)) })),
				edges: overview.edges.map((e) => ({ from: UNIT + e.from, to: UNIT + e.to })),
				focus: overview.nodes.filter((u) => u.next).map((u) => UNIT + u.index),
				highlighted: highlightedIds ? new Set(overview.nodes.filter((u) => matches(u.index)! > 0).map((u) => UNIT + u.index)) : undefined,
				look: (id: string) => {
					const u = overview.nodes[Number(id.slice(UNIT.length))]!;
					return LOOK[u.next ? "next" : u.due > 0 ? "due" : u.known === u.total ? "known" : "todo"];
				},
			};
		}
		const own = unitSkillsOf(units, unit);
		const outside = new Set(own.outside.map((o) => o.skill.id));
		const idOf = (id: string) => (outside.has(id) ? OUTSIDE + id : id);
		return {
			nodes: [
				...own.outside.map((o): LayoutNode => ({ id: OUTSIDE + o.skill.id, title: o.skill.name, note: `in ${units[o.unit]!.label ?? "Skills"}` })),
				...own.skills.map((s): LayoutNode => ({ id: s.skill.id, title: s.skill.name, note: WORD[s.state] })),
			],
			edges: own.edges.map((e) => ({ from: idOf(e.from), to: e.to })),
			focus,
			highlighted: highlightedIds,
			look: (id: string) => (id.startsWith(OUTSIDE) ? LINK : LOOK[all.states.get(id) ?? "todo"]),
		};
	}, [byUnit, unit, units, overview, all, focus, highlightedIds]);

	const select = (id: string) => {
		if (id.startsWith(UNIT)) setOpen(Number(id.slice(UNIT.length)));
		else if (id.startsWith(OUTSIDE)) setOpen(units.findIndex((u) => u.skills.some((s) => s.skill.id === id.slice(OUTSIDE.length))));
		else onSelectSkill(id);
	};
	const current = unit === null ? null : overview.nodes[unit]!;
	return (
		<div ref={root} data-testid="course-map-frame" data-view={!byUnit ? "skills" : unit === null ? "units" : "unit"}>
			<SkillMap
				nodes={shown.nodes}
				edges={shown.edges}
				// the plan's own statuses are not used: every box has a look
				statusOf={() => "current"}
				lookOf={shown.look}
				focusIds={shown.focus}
				fitted={!byUnit && readable}
				tall
				viewKey={unit === null ? "all" : `${unit}`}
				highlightedIds={shown.highlighted}
				onSelectSkill={select}
				header={current && (
					<div className="mb-2 flex min-w-0 items-center gap-3">
						<button type="button" data-testid="course-map-units" onClick={() => setOpen(null)} className={ACTION}>
							<ArrowLeftIcon className="size-4" aria-hidden />
							All units
						</button>
						<div className="min-w-0">
							<h2 className="truncate text-base leading-tight font-semibold">{current.label}</h2>
							<p className="truncate text-sm text-muted-foreground">{unitNote(current)}</p>
						</div>
					</div>
				)}
			/>
		</div>
	);
}
