"use client";

import { useEffect, useState } from "react";
import {
	bandCounts,
	bucketCounts,
	DUE_BUCKET_LABEL,
	DUE_BUCKETS,
	isDue,
	KNOWN_UNDERSTANDING,
	MAX_UNDERSTANDING,
	SKILL_BAND_LABEL,
	SKILL_BANDS,
	understandingColor,
	type CourseSkillView,
	type DueBucket,
	type SkillBand,
} from "@/src/core";
import { cn } from "@/lib/utils";

/**
 * The course page's visual skill layer (owner, 2026-11-09; the overview redone 2026-11-14): a color bar per skill, one
 * bar showing how the skills spread over understanding with each band's count printed on it, band chips and a strip of
 * when reviews fall due (both tap to narrow the list). Color is the quick read, never the only one: every bar sits next
 * to a word or a number, every segment carries its count. All the cut-points are in core/skill-visual.ts; the ramp is
 * --lh-understanding-N.
 */

const DUE_COLOR = "var(--lh-due)";

/** The clock, re-read each `everyMs` so "due now" and the timeline stay true on a page left open. */
export function useNow(everyMs = 60_000): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const id = setInterval(() => setNow(Date.now()), everyMs);
		return () => clearInterval(id);
	}, [everyMs]);
	return now;
}

/** One skill's understanding as a bar: filled to understanding/10 in the ramp color, a tick at the known line (6),
 *  dimmed with a dashed sky outline when recall has fallen below the review line. (No locked look since 2026-12-21: a skill
 *  that builds on unlearned prerequisites can be started anytime.) */
export function UnderstandingBar({
	skill,
	now,
	className,
}: {
	skill: Pick<CourseSkillView, "understanding" | "learned" | "needsReview" | "reviewAt" | "missing">;
	now: number;
	className?: string;
}) {
	const color = understandingColor(skill.understanding);
	const due = isDue(skill, now);
	return (
		<span
			role="meter"
			aria-label="Understanding"
			aria-valuemin={0}
			aria-valuemax={MAX_UNDERSTANDING}
			aria-valuenow={skill.understanding}
			data-testid="skill-bar"
			data-due={due ? "true" : undefined}
			className={cn("relative mt-1.5 block h-1.5 w-full rounded-full bg-border/50", className)}
			style={{
				...(due ? { backgroundColor: `color-mix(in oklab, ${DUE_COLOR} 20%, var(--border))` } : {}),
			}}
		>
			{color && (
				<span
					className="absolute inset-y-0 left-0 block rounded-full"
					style={{ width: `${(skill.understanding / MAX_UNDERSTANDING) * 100}%`, backgroundColor: color, opacity: due ? 0.72 : 1 }}
				/>
			)}
			<span aria-hidden className="absolute -top-0.5 block h-2.5 w-px bg-foreground/60" style={{ left: `${(KNOWN_UNDERSTANDING / MAX_UNDERSTANDING) * 100}%` }} />
		</span>
	);
}

/** The marker beside a due skill's name: a sky dot that carries its word for screen readers and a long press. */
export function DueChip() {
	return (
		<span
			role="img"
			aria-label="due for review"
			title="Due for review"
			data-testid="skill-due-chip"
			className="size-2 shrink-0 rounded-full"
			style={{ backgroundColor: DUE_COLOR }}
		/>
	);
}

/** Representative ramp step of a band, for the strip. */
const BAND_COLOR: Record<SkillBand, string> = {
	new: "var(--border)",
	low: "var(--lh-understanding-2)",
	mid: "var(--lh-understanding-5)",
	known: "var(--lh-understanding-8)",
};

/** How the course's skills spread over the understanding bands: one bar with each band's count printed on its segment,
 *  and under it each band's label and count as a toggle that narrows the list. */
export function DistributionStrip({
	skills,
	due,
	active,
	onPick,
}: {
	skills: readonly Pick<CourseSkillView, "learned" | "understanding">[];
	/** Skills due for review now. */
	due: number;
	active: SkillBand | null;
	onPick: (band: SkillBand | null) => void;
}) {
	const counts = bandCounts(skills);
	const total = skills.length;
	return (
		<div data-testid="skill-strip">
			<div className="flex h-7 gap-0.5 overflow-hidden rounded-lg" aria-hidden>
				{SKILL_BANDS.filter((b) => counts[b] > 0).map((b) => (
					<button
						key={b}
						type="button"
						tabIndex={-1}
						onClick={() => onPick(active === b ? null : b)}
						className={cn("flex h-full min-w-0 items-center px-2.5 text-xs font-medium tabular-nums transition-opacity", active && active !== b && "opacity-40")}
						style={{ flexGrow: counts[b], flexBasis: 0, backgroundColor: BAND_COLOR[b], color: b === "new" ? "var(--muted-foreground)" : "var(--background)" }}
					>
						{counts[b]}
					</button>
				))}
			</div>
			<div className="mt-2.5 flex flex-wrap items-center gap-x-1 gap-y-1">
				{SKILL_BANDS.map((b) => (
					<button
						key={b}
						type="button"
						aria-pressed={active === b}
						data-testid={`strip-${b}`}
						disabled={counts[b] === 0}
						onClick={() => onPick(active === b ? null : b)}
						className={cn(
							"m3-chip m3-target flex items-center gap-1.5 border px-2.5 text-xs transition-colors hover:bg-accent/70 disabled:pointer-events-none disabled:opacity-40",
							active === b ? "border-foreground/40 bg-card text-foreground" : "border-transparent text-muted-foreground",
						)}
					>
						<span aria-hidden className="size-2 rounded-sm" style={{ backgroundColor: BAND_COLOR[b] }} />
						{SKILL_BAND_LABEL[b]} · {counts[b]}
					</button>
				))}
				{due > 0 && (
					<span className="ml-auto flex items-center gap-1.5 px-2 text-xs font-medium" style={{ color: DUE_COLOR }} data-testid="strip-due">
						<span aria-hidden className="size-2 rounded-full" style={{ backgroundColor: DUE_COLOR }} />
						{due} due of {total}
					</span>
				)}
			</div>
		</div>
	);
}

/** When the learned skills come due, as one small strip: Now / Today / This week / Later, each a toggle that narrows the list. */
export function DueTimeline({
	skills,
	now,
	active,
	onPick,
}: {
	skills: readonly Pick<CourseSkillView, "learned" | "needsReview" | "reviewAt">[];
	now: number;
	active: DueBucket | null;
	onPick: (bucket: DueBucket | null) => void;
}) {
	const counts = bucketCounts(skills, now);
	const max = Math.max(1, ...DUE_BUCKETS.map((b) => counts[b]));
	return (
		<div className="grid grid-cols-4 gap-2" data-testid="due-timeline">
			{DUE_BUCKETS.map((b) => {
				const highlightNow = b === "now" && counts.now > 0;
				return (
					<button
						key={b}
						type="button"
						aria-pressed={active === b}
						data-testid={`timeline-${b}`}
						disabled={counts[b] === 0}
						onClick={() => onPick(active === b ? null : b)}
						className={cn(
							"m3-target flex min-w-0 flex-col rounded-xl border px-2.5 py-2.5 text-left transition-colors sm:px-3.5 hover:bg-accent/70 disabled:pointer-events-none disabled:opacity-40",
							active === b
								? "border-foreground/50 bg-accent/60"
								: highlightNow
									? "border-[var(--lh-due)]/40 bg-[var(--lh-due)]/[0.07]"
									: "border-border/45 bg-background/55",
						)}
					>
						<span className="block text-xs leading-tight text-muted-foreground">{DUE_BUCKET_LABEL[b]}</span>
						{/* mt-auto: a label that wraps ("This week" on a phone) leaves the numbers on one line across the tiles */}
						<span className="mt-auto block pt-0.5 font-mono text-2xl leading-tight tabular-nums" style={highlightNow ? { color: DUE_COLOR } : undefined}>
							{counts[b]}
						</span>
						<span aria-hidden className="mt-1.5 block h-1 rounded-full bg-border/40">
							<span
								className="block h-full rounded-full"
								style={{ width: `${(counts[b] / max) * 100}%`, backgroundColor: b === "now" ? DUE_COLOR : "var(--muted-foreground)" }}
							/>
						</span>
					</button>
				);
			})}
		</div>
	);
}
