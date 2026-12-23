"use client";

import { BookOpenIcon, CheckIcon, ChevronDownIcon, Loader2Icon, PinIcon, PlayIcon, RotateCcwIcon, TrendingUpIcon } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { RichText } from "@/components/rich-text";
import { Leave } from "@/components/motion/leave";
import { cn } from "@/lib/utils";
import { courseUnits, openUnitOf, type CourseView, type PathState, type PathUnit } from "@/src/core";

/**
 * A course drawn as a path (owner plan, 2026-12-21, D4): units with their skills on one winding line, what is known, what is
 * being learned, what is due and the one skill that is next. Tapping a skill opens its sheet. A green tick means known, the
 * same as in the header and the list (owner, 2026-12-23). Only the unit to go on with starts open.
 */

const ROW = 104;
const OFFSETS = [0, 40, 68, 40] as const;
const offsetOf = (i: number) => OFFSETS[i % OFFSETS.length]!;
/** Every disc is centred on the line, whatever its size. */
const CENTER = 44;

const LOOK: Record<PathState, { word: string; Icon: typeof CheckIcon; disc: string; note: string }> = {
	known: { word: "Known", Icon: CheckIcon, disc: "size-[72px] rounded-[36px] bg-success-container text-on-success-container", note: "text-muted-foreground" },
	learning: { word: "Learning", Icon: TrendingUpIcon, disc: "size-[72px] rounded-[36px] bg-primary-container text-on-primary-container", note: "text-muted-foreground" },
	due: { word: "Review due", Icon: RotateCcwIcon, disc: "size-[72px] rounded-[36px] bg-review-container text-on-review-container", note: "text-foreground" },
	next: { word: "Up next", Icon: PlayIcon, disc: "size-[88px] rounded-[28px] bg-primary text-primary-foreground", note: "font-semibold text-primary" },
	todo: { word: "Not started", Icon: BookOpenIcon, disc: "size-[72px] rounded-[36px] bg-container-high text-muted-foreground", note: "text-muted-foreground" },
};

/** The line between two rows of the path. Pure. */
export function pathSegment(i: number): string {
	const x0 = offsetOf(i) + CENTER, x1 = offsetOf(i + 1) + CENTER;
	const y0 = i * ROW + ROW / 2, y1 = y0 + ROW;
	return `M${x0} ${y0}C${x0} ${y0 + ROW / 2} ${x1} ${y1 - ROW / 2} ${x1} ${y1}`;
}

function Unit({ unit, index, startOpen, onSelect }: { unit: PathUnit; index: number; startOpen: boolean; onSelect: (id: string) => void }) {
	const [open, setOpen] = useState(unit.label === null || startOpen);
	const total = unit.skills.length;
	return (
		<section data-testid={`path-unit-${index}`}>
			{unit.label !== null && (
				<h2>
					<button
						type="button"
						aria-expanded={open}
						onClick={() => setOpen((v) => !v)}
						className="lh-press flex w-full items-center gap-4 rounded-[20px] bg-container-low px-5 py-3.5 text-left hover:bg-container"
					>
						<span className="min-w-0 flex-1">
							<span className="block text-lg leading-snug font-semibold">{unit.label}</span>
							<span className="block text-sm font-normal text-muted-foreground">{unit.known} of {total} known</span>
						</span>
						<span aria-hidden className="h-2 w-[72px] shrink-0 overflow-hidden rounded-full bg-container-highest">
							<span className="lh-gauge block h-full rounded-full bg-success" style={{ width: `${(unit.known / total) * 100}%` }} />
						</span>
						<ChevronDownIcon aria-hidden className={cn("size-5 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
					</button>
				</h2>
			)}
			<Leave>{open && <div data-motion="fold">
				<ol className="relative mx-auto max-w-[460px] py-2.5">
					<svg aria-hidden className="pointer-events-none absolute top-2.5 left-0" width={offsetOf(2) + CENTER * 2} height={total * ROW} fill="none" strokeWidth={8} strokeLinecap="round">
						{unit.skills.slice(1).map((s, i) => (
							<path key={s.skill.id} d={pathSegment(i)} stroke={unit.skills[i]!.skill.known && s.skill.known ? "var(--m3-success-container)" : "var(--m3-surface-container-high)"} />
						))}
					</svg>
					{unit.skills.map(({ skill, state }, i) => {
						const { word, Icon, disc, note } = LOOK[state];
						return (
							<li key={skill.id} style={{ height: ROW, paddingLeft: offsetOf(i) + (state === "next" ? 0 : 8) }} className="flex">
								<button
									type="button"
									data-testid={`path-node-${skill.id}`}
									data-state={state}
									aria-current={state === "next" ? "step" : undefined}
									onClick={() => onSelect(skill.id)}
									className="group relative flex min-w-0 flex-1 items-center gap-4 text-left"
								>
									<span className={cn("lh-path-disc grid shrink-0 place-items-center", disc)}>
										<Icon className={state === "next" ? "size-8" : "size-7"} fill={state === "next" ? "currentColor" : "none"} aria-hidden />
									</span>
									<div className="min-w-0 flex-1">
										<div className="line-clamp-2 text-[17px] leading-tight font-semibold [--lh-prose-leading:1.25] [--lh-prose-size:1em]"><RichText className="h-auto [&_p]:my-0">{skill.name}</RichText></div>
										<span className={cn("mt-0.5 flex items-center gap-1.5 text-sm", note)}>
											{word}
											{skill.pinnedIndex !== undefined && !skill.learned && <PinIcon className="size-3.5" aria-label="Pinned by you" />}
										</span>
									</div>
								</button>
							</li>
						);
					})}
				</ol>
			</div>}</Leave>
		</section>
	);
}

export function CoursePathView({ data, now, aside, onSelect }: {
	data: CourseView;
	now: number;
	/** What to do now: above the path on a phone, beside it on a wide screen. */
	aside: ReactNode;
	onSelect: (skillId: string) => void;
}) {
	const units = useMemo(() => courseUnits(data, now), [data, now]);
	const openUnit = openUnitOf(units);
	return (
		<div data-testid="course-path-view" className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-8">
			<div className="min-w-0 lg:sticky lg:top-24 lg:order-2">{aside}</div>
			<div className="min-w-0 space-y-2 lg:order-1">
				{data.order.planning && !data.order.path.tracks?.length && (
					<p role="status" data-testid="path-sorting" className="flex items-center gap-3 rounded-[20px] bg-container-low px-5 py-3.5 text-base text-muted-foreground">
						<Loader2Icon className="size-5 shrink-0 animate-spin text-primary" aria-hidden />
						Sorting the skills into units…
					</p>
				)}
				{units.map((u, i) => <Unit key={u.label ?? "all"} unit={u} index={i} startOpen={i === openUnit} onSelect={onSelect} />)}
			</div>
		</div>
	);
}
