"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
	ArchiveIcon,
	CalendarIcon,
	CheckIcon,
	ChevronDownIcon,
	ChevronRightIcon,
	ListIcon,
	Loader2Icon,
	MapIcon,
	NotebookPenIcon,
	PinIcon,
	RefreshCwIcon,
	RouteIcon,
	SearchIcon,
	SettingsIcon,
	SparklesIcon,
	XIcon,
} from "lucide-react";
import {
	COURSE_MODE_LABEL,
	DUE_BUCKET_LABEL,
	SKILL_BAND_LABEL,
	dueBucket,
	examDateLabel,
	examReadiness,
	forecastLine,
	isDue,
	knownShare,
	lastsLabel,
	matchesSelection,
	MAX_UNDERSTANDING,
	NO_SELECTION,
	repairMathForDisplay,
	type CourseMode,
	type CourseSkillView,
	type CourseView,
	type DueBucket,
	type LessonMaterial,
	type OrderMode,
	type Pace,
	type PlanNodeStatus,
	type SkillBand,
	type SkillSelection,
	type SkillWeightValue,
} from "@/src/core";
import { DistributionStrip, DueTimeline, UnderstandingBar, useNow } from "@/components/skill-visuals";
import { ReadinessStrip, WeightChip, WeightEditContext, examCountdown, skillsLeftLabel, useExamActions } from "@/components/exam-plan";
import { SkillMap } from "@/components/skill-map";
import { SidebarToggle } from "@/components/sidebar";
import { useServerEvent, useServerResync } from "@/components/server-events";
import { cn } from "@/lib/utils";
import { HEAD_COUNT, SECTION_HEAD } from "@/components/section-heads";
import { FitTitleInput } from "@/components/fit-title-input";
import { RichLine } from "@/components/rich-text";
import { CourseMaterialsPanel } from "@/components/course-materials-panel";
import { LectureNotesRow } from "@/components/lecture-notes-row";
import { CourseOnboarding, CourseDraftReview } from "@/components/course-onboarding";
import { CourseSkillSheet } from "@/components/course-skill-sheet";
import { CourseSettingsSheet } from "@/components/course-settings-sheet";
import { CoursePathSheet } from "@/components/course-path-sheet";
import { SKILL_STATUS_TEXT, SKILL_STATUS_TOOLTIP, skillStatusKey } from "@/components/course-labels";

/**
 * Overhauled Course Page (/course/[id]):
 *   - Unfinished courses open in the 4-step CourseOnboarding wizard (Steps 2–4).
 *   - Active courses re-drafting show CourseDraftReview with Cancel & keep current map.
 *   - Active courses show 4 focused tabs: Overview · Skills · Materials & Notes · Activity,
 *     plus a slide-over CourseSettingsSheet and shared CourseSkillSheet (List + Map).
 *   - 1-click Learn uses the course default pace (pace override lives in CourseSkillSheet).
 *   - Zero vocabulary/glossary UI.
 */

export type CoursePayload = CourseView & { drafting: boolean; weighing?: boolean };

export type CourseTab = "overview" | "skills" | "materials" | "activity";
type SkillFilter = "all" | "due" | "ready" | "learning" | "known" | "locked" | "not-examined" | "check";

const BTN =
	"lh-press m3-target inline-flex h-8 items-center justify-center gap-1.5 rounded-full border border-border/60 bg-background/70 px-3 text-xs font-medium text-foreground hover:bg-accent disabled:pointer-events-none disabled:opacity-50";
const BTN_MD =
	"m3-button lh-press m3-target inline-flex items-center justify-center gap-1.5 border border-border/60 bg-background/70 px-4 text-sm font-medium text-foreground hover:bg-accent disabled:pointer-events-none disabled:opacity-50";
const BTN_PRIMARY =
	"m3-button lh-press m3-target inline-flex items-center justify-center gap-2 bg-primary px-5 text-sm font-medium text-primary-foreground shadow-sm hover:bg-primary/90 disabled:pointer-events-none disabled:opacity-50";

/** Missed problems shown before "Show all". */
export const MISSED_SHOWN = 3;

/** A skill's state word. Pure — exported for render tests. */
export function skillStateLabel(skill: Pick<CourseSkillView, "understanding" | "learned" | "known" | "missing">): string {
	if (skill.known) return `Known · understanding ${skill.understanding}/${MAX_UNDERSTANDING} · lasts ${lastsLabel(skill.understanding)}`;
	if (skill.learned) return `Learned · understanding ${skill.understanding}/${MAX_UNDERSTANDING} · lasts ${lastsLabel(skill.understanding)}`;
	if (skill.missing.length > 0) return `Not started · builds on ${skill.missing.length} not learned yet`;
	return "Not started";
}

/** The due figure of the opened skill: "now", "tomorrow", "3 d", or a dash before it is learned. Pure. */
export function dueShort(skill: Pick<CourseSkillView, "learned" | "reviewAt">, now = Date.now()): string {
	if (!skill.learned || !skill.reviewAt) return "—";
	const ms = Date.parse(skill.reviewAt) - now;
	if (ms <= 0) return "now";
	const days = Math.ceil(ms / 86_400_000);
	return days === 1 ? "tomorrow" : `${days} d`;
}

/** A problem statement as one line for a list row. Pure. */
export function oneLineStatement(text: string): string {
	return repairMathForDisplay(text)
		.replace(/\$\$([\s\S]+?)\$\$/g, (_, math: string) => (/\\\\|\\begin\{/.test(math) ? "…" : `$${math.replace(/\s+/g, " ").trim()}$`))
		.replace(/\s*\r?\n\s*/g, " ")
		.trim();
}

/** The Review buttons' label. Pure. */
export function reviewLabel(data: Pick<CourseView, "review" | "reviewBatch">): string {
	if (data.review.length === 0) return "Review";
	return data.reviewBatch < data.review.length ? `Review · ${data.reviewBatch} of ${data.review.length}` : `Review · ${data.review.length}`;
}

export function courseProgress(data: Pick<CourseView, "skills" | "known">): string | null {
	if (data.skills.length === 0) return null;
	return `${data.known.length}/${data.skills.length} known`;
}

function diagramStatus(skill: CourseSkillView): PlanNodeStatus {
	if (skill.known) return "visited";
	return skill.learned || skill.missing.length === 0 ? "current" : "upcoming";
}

function readPlacementSkipped(courseId: string): boolean {
	try {
		return window.localStorage.getItem(`lh:placement-skipped:${courseId}`) === "1";
	} catch {
		return false;
	}
}

function writePlacementSkipped(courseId: string): void {
	try {
		window.localStorage.setItem(`lh:placement-skipped:${courseId}`, "1");
	} catch {
		/* ignore */
	}
}

const MODE_BADGE_STYLE: Record<CourseMode, string> = {
	learn: "border-primary/40 bg-primary/10 text-primary",
	practice: "border-border bg-muted/60 text-foreground",
	review: "border-[var(--lh-due)]/40 bg-[var(--lh-due)]/10 text-[var(--lh-due)]",
	placement: "border-warning/40 bg-warning/10 text-warning",
	check: "border-border/70 bg-muted/40 text-muted-foreground",
};

function relativeTimeLabel(iso: string, now: number): string {
	const ms = Math.max(0, now - Date.parse(iso));
	const min = Math.floor(ms / 60_000);
	if (min < 1) return "just now";
	if (min < 60) return `${min}m ago`;
	const hrs = Math.floor(min / 60);
	if (hrs < 24) return `${hrs}h ago`;
	const days = Math.floor(hrs / 24);
	return days === 1 ? "yesterday" : `${days}d ago`;
}

// ─── Overview Tab ────────────────────────────────────────────────────────────

function ExamCard({
	data,
	onChanged,
}: {
	data: CoursePayload;
	onChanged: () => void;
}) {
	const { course, plan, skills } = data;
	const { error, starting, patch, weigh } = useExamActions(course.id, onChanged);
	const hasWeights = Boolean(course.weightsAt);
	const readiness = useMemo(
		() =>
			hasWeights
				? examReadiness(
						skills.map((s) => ({ priority: s.priority, credit: s.examCredit ?? knownShare(s.understanding) })),
						course.pastExams,
					)
				: null,
		[hasWeights, skills, course.pastExams],
	);
	const weighing = Boolean(data.weighing || starting);
	const f = plan.forecast;
	const examPassed = Boolean(course.examDate && (plan.daysLeft ?? 0) < 0);

	return (
		<div className="flex flex-col justify-between gap-3 self-start rounded-2xl border border-border/45 bg-card p-4 sm:p-5" data-testid="course-exam-column">
			<div className="space-y-3">
				<div className="flex items-center justify-between gap-2">
					<h2 className={cn(SECTION_HEAD, "mb-0")}>Exam</h2>
					{course.examDate && examPassed && (
						<span
							data-testid="course-exam-countdown"
							className="inline-flex items-center gap-1.5 rounded-full border border-border/50 bg-background/60 px-2.5 py-0.5 text-xs text-muted-foreground"
						>
							<CalendarIcon className="size-3 shrink-0" />
							Exam passed · {examDateLabel(course.examDate)}
						</span>
					)}
					{course.examDate && !examPassed && (
						<span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
							<CalendarIcon className="size-3 shrink-0" />
							{examDateLabel(course.examDate)}
						</span>
					)}
				</div>

				{course.examDate && !examPassed ? (
					<div className="flex items-baseline gap-2" data-testid="course-exam-countdown">
						<span className="font-mono text-2xl font-semibold leading-none text-foreground">
							{examCountdown(plan.daysLeft ?? 0)}
						</span>
						<span className="font-prose text-xs text-muted-foreground">
							{(plan.daysLeft ?? 0) > 0 ? "until exam" : "exam day"}
						</span>
					</div>
				) : !course.examDate ? (
					<div className="space-y-2">
						<p className="font-prose text-sm text-muted-foreground">No exam date set</p>
						<input
							type="date"
							aria-label="Add exam date"
							data-testid="course-exam-date"
							value=""
							onChange={(e) => void patch({ examDate: e.target.value === "" ? null : e.target.value })}
							className="w-full rounded-xl border border-border/60 bg-background/60 px-3 py-2 text-xs text-foreground outline-none focus:border-primary"
						/>
					</div>
				) : null}

				{readiness && <ReadinessStrip readiness={readiness} prominent={examPassed} />}
			</div>

			<div className="space-y-2">
				<div className="space-y-1 font-prose text-xs text-muted-foreground">
					{(course.examDate || plan.skillsLeft > 0) && (
						<p data-testid="course-plan-headline">{skillsLeftLabel(plan.skillsLeft)}</p>
					)}
					{f && !(examPassed && f.status === "past") && (
						<p className={cn(f.status === "behind" ? "text-warning" : "text-muted-foreground")} data-testid="course-plan-forecast">
							{forecastLine(f)}
						</p>
					)}
				</div>

				{weighing && (
					<p className="flex items-center gap-1.5 font-prose text-xs text-muted-foreground" data-testid="course-weighing">
						<Loader2Icon className="size-3.5 shrink-0 animate-spin text-primary" />
						Weighing skills from your materials…
					</p>
				)}

				{!weighing && hasWeights && !readiness && (
					<p className="font-prose text-xs text-muted-foreground" data-testid="course-weights-summary">
						{course.pastExams && course.pastExams > 0
							? `Prioritized from ${course.pastExams} past exam${course.pastExams === 1 ? "" : "s"}`
							: "All skills weighted equally (no past exams found)"}
					</p>
				)}

				{(course.weightsError || error) && !weighing && (
					<div className="flex flex-wrap items-center gap-2 font-prose text-xs text-error" data-testid="course-weights-error">
						<span>{error ?? `Weighing failed: ${course.weightsError}`}</span>
						<button type="button" className={BTN} onClick={() => void weigh()}>
							Retry
						</button>
					</div>
				)}
			</div>
		</div>
	);
}

/** What the Path buttons show after "Path": how many skills are pinned, else the track My path is on. */
function PathBadge({ pinned, track }: { pinned: number; track?: string }) {
	if (pinned > 0) return <span className="rounded-full bg-primary/15 px-1.5 text-[11px] tabular-nums text-primary">{pinned}</span>;
	if (track) return <span className="max-w-[8rem] truncate text-muted-foreground">· {track}</span>;
	return null;
}

/** The one My path / Exam priority switch (owner, 2026-12-21: in the Overview's Up next header, always shown). */
function OrderModeSwitch({ mode, busy, onSetMode }: { mode: OrderMode; busy: boolean; onSetMode: (mode: OrderMode) => void }) {
	const options: Array<{ id: OrderMode; label: string; title: string }> = [
		{ id: "path", label: "My path", title: "Your pinned skills first, then the subject you are on" },
		{ id: "exam", label: "Exam priority", title: "The most examined skills first" },
	];
	return (
		<div role="radiogroup" aria-label="Learning order" data-testid="course-order-mode" className="inline-flex rounded-full border border-border/60 bg-background/70 p-0.5">
			{options.map((o) => (
				<button
					key={o.id}
					type="button"
					role="radio"
					aria-checked={mode === o.id}
					disabled={busy}
					title={o.title}
					data-testid={`course-order-mode-${o.id}`}
					onClick={() => {
						if (mode !== o.id) onSetMode(o.id);
					}}
					className={cn(
						"lh-press m3-target inline-flex h-7 items-center whitespace-nowrap rounded-full px-2.5 text-xs font-medium transition-colors disabled:opacity-50",
						mode === o.id ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-accent hover:text-foreground",
					)}
				>
					{o.label}
				</button>
			))}
		</div>
	);
}

function OverviewTab({
	data,
	now,
	busy,
	onStart,
	onRetest,
	onJumpToSkills,
	onChanged,
	onSetMode,
	onOpenPath,
}: {
	data: CoursePayload;
	now: number;
	busy: boolean;
	onStart: (mode: CourseMode, skillId?: string) => void;
	onRetest: () => void;
	onJumpToSkills: (opts: { filter?: SkillFilter; band?: SkillBand | null; bucket?: DueBucket | null }) => void;
	onChanged: () => void;
	onSetMode: (mode: OrderMode) => void;
	onOpenPath: () => void;
}) {
	const { plan, review, reviewBatch, nextUp, learning, skills } = data;
	const pinnedCount = skills.filter((s) => s.pinnedIndex !== undefined && !s.learned).length;
	const byId = useMemo(() => new Map(skills.map((s) => [s.id, s])), [skills]);
	const doneLessons = plan.doneLessons ?? [];
	const reviewDone = plan.reviewDue === 0 && plan.reviewDoneToday === true;
	const dueCount = skills.filter((s) => isDue(s, now)).length;
	const share = skills.length > 0 ? skills.reduce((sum, s) => sum + knownShare(s.understanding), 0) / skills.length : 0;

	// Determine the single clearest primary action for the Hero "Up next" card.
	const topLessonId = plan.lessons[0] ?? nextUp[0];
	const topLesson = topLessonId ? byId.get(topLessonId) : undefined;
	const primaryKind: "review" | "learn" | "practice" | "caught-up" =
		review.length > 0
			? "review"
			: topLesson
				? "learn"
				: learning.length > 0
					? "practice"
					: "caught-up";

	const remainingToday = primaryKind === "learn" && topLesson ? plan.lessons.filter((id) => id !== topLesson.id) : plan.lessons;
	const aheadSkills = nextUp
		.filter((id) => !plan.lessons.includes(id) && id !== (primaryKind === "learn" ? topLesson?.id : undefined))
		.slice(0, 3);

	const showComingUpThisWeek = review.length === 0 && plan.lessons.length <= 1;
	const dueThisWeekSkills = useMemo(
		() =>
			skills
				.filter((s) => {
					const b = dueBucket(s, now);
					return b === "today" || b === "week";
				})
				.sort((a, b) => Date.parse(a.reviewAt ?? "") - Date.parse(b.reviewAt ?? "")),
		[skills, now],
	);

	return (
		<div className="space-y-4" data-testid="course-overview-tab">
			{/* Zone 1: Hero "Up next" card */}
			<section className="rounded-2xl border border-primary/25 bg-gradient-to-br from-primary/[0.06] via-card to-card p-4 sm:p-5" data-testid="course-next-up">
				<div className="flex flex-wrap items-start justify-between gap-4">
					{/* min width: on a narrow phone the CTA wraps below instead of covering the mode switch */}
					<div className="min-w-[16rem] flex-1 space-y-1.5">
						<div className="flex flex-wrap items-center gap-2">
							<span className={cn(SECTION_HEAD, "mb-0")}>Up next</span>
							<OrderModeSwitch mode={data.order.mode} busy={busy} onSetMode={onSetMode} />
							{data.order.auto && (
								<span className="w-full font-prose text-[11px] text-muted-foreground" data-testid="course-order-auto">
									Auto: exam in {data.order.auto.daysLeft} {data.order.auto.daysLeft === 1 ? "day" : "days"}, readiness {Math.round(data.order.auto.readiness * 100)}%
								</span>
							)}
							{primaryKind === "review" && (plan.reviewFading ?? 0) > 0 && (
								<span className="rounded-full border border-[var(--lh-due)]/40 bg-[var(--lh-due)]/10 px-2 py-0.5 text-[11px] font-medium text-[var(--lh-due)]" data-testid="course-review-fading">
									{plan.reviewFading} fading before exam
								</span>
							)}
						</div>

						{primaryKind === "review" && (
							<>
								<h2 className="line-clamp-2 font-prose text-lg font-semibold text-foreground sm:text-xl">
									{reviewBatch < review.length ? `Review ${reviewBatch} of ${review.length} due skills` : `${review.length} skill${review.length === 1 ? "" : "s"} due for review`}
								</h2>
								<p className="font-prose text-sm text-muted-foreground">
									A quick review session keeps your recall above 90% before it fades.
								</p>
							</>
						)}

						{primaryKind === "learn" && topLesson && (
							<>
								<h2 className="line-clamp-2 font-prose text-lg font-semibold text-foreground sm:text-xl">
									<RichLine>{topLesson.name}</RichLine>
								</h2>
								<p className="font-prose text-sm text-muted-foreground">
									{data.order.mode === "path" && data.order.activeTrack ? <span data-testid="course-active-track">{data.order.activeTrack} · </span> : null}
									{topLesson.pinnedIndex !== undefined ? "Pinned by you." : plan.lessons.length > 0 ? "Recommended next lesson for today's pace." : "Ready to learn next."}
								</p>
							</>
						)}

						{primaryKind === "practice" && (
							<>
								<h2 className="line-clamp-2 font-prose text-lg font-semibold text-foreground sm:text-xl">
									Practice {learning.length} learning {learning.length === 1 ? "skill" : "skills"}
								</h2>
								<p className="font-prose text-sm text-muted-foreground">
									Solve targeted problems to move these skills up to Known.
								</p>
							</>
						)}

						{primaryKind === "caught-up" && (
							<>
								<h2 className="line-clamp-2 font-prose text-lg font-semibold text-foreground sm:text-xl">You&apos;re all caught up</h2>
								<p className="font-prose text-sm text-muted-foreground">
									No reviews due right now. Practice any skill or check what&apos;s coming up this week.
								</p>
							</>
						)}
					</div>

					<div className="flex shrink-0 flex-wrap items-center gap-2">
						{primaryKind === "review" && (
							<button type="button" disabled={busy} data-testid="course-hero-cta" className={BTN_PRIMARY} onClick={() => onStart("review")}>
								{reviewLabel(data)}
							</button>
						)}
						{primaryKind === "learn" && topLesson && (
							<button type="button" disabled={busy} data-testid="course-hero-cta" className={BTN_PRIMARY} onClick={() => onStart("learn", topLesson.id)}>
								<SparklesIcon className="size-4 shrink-0" />
								Learn now
							</button>
						)}
						{primaryKind === "practice" && (
							<button type="button" disabled={busy} data-testid="course-hero-cta" className={BTN_PRIMARY} onClick={() => onStart("practice")}>
								Practice · {learning.length}
							</button>
						)}
						{primaryKind === "caught-up" && (
							<button type="button" disabled={busy} data-testid="course-hero-cta" className={BTN_MD} onClick={() => onJumpToSkills({ filter: "all" })}>
								Browse skills
							</button>
						)}
						{/* beside the CTA, not in the header row: on a phone the header stays one line */}
						<button type="button" className={BTN_MD} onClick={onOpenPath} data-testid="course-path-open" title="Your learning path: pinned skills and predicted tracks">
							<RouteIcon className="size-4" />
							Path
							<PathBadge pinned={pinnedCount} track={data.order.mode === "path" ? data.order.activeTrack : undefined} />
						</button>
					</div>
				</div>

				{/* Compact secondary queue */}
				{(remainingToday.length > 0 || (primaryKind !== "practice" && learning.length > 1) || (plan.retestCount ?? 0) > 0 || reviewDone || doneLessons.length > 0) && (
					<div className="mt-4 space-y-3 border-t border-border/35 pt-4">
						{remainingToday.length > 0 && (
							<div className="space-y-1.5">
								<h3 className={cn(SECTION_HEAD, "mb-0")}>{remainingToday.length === 1 ? "Today's lesson" : "More lessons today"}</h3>
								<div className="divide-y divide-border/30">
									{remainingToday.map((id) => {
										const s = byId.get(id);
										if (!s) return null;
										return (
											<div key={id} className="flex items-center justify-between gap-3 py-1.5 text-sm" data-testid={`course-today-lesson-${id}`}>
												<span className="flex min-w-0 items-center gap-2 font-prose text-sm font-medium text-foreground">
													<span className="min-w-0 truncate">
														<RichLine>{s.name}</RichLine>
													</span>
													<WeightChip skill={s} hideModelLow />
												</span>
												<button type="button" className={BTN} disabled={busy} onClick={() => onStart("learn", id)}>
													Learn
												</button>
											</div>
										);
									})}
								</div>
							</div>
						)}

						{(primaryKind !== "practice" && learning.length > 1) || (plan.retestCount ?? 0) > 0 ? (
							<div className="flex flex-wrap items-center gap-2 pt-0.5">
								{primaryKind !== "practice" && learning.length > 1 && (
									<button type="button" className={BTN} disabled={busy} data-testid="course-next-practice" onClick={() => onStart("practice")}>
										Practice · {learning.length} learning
									</button>
								)}
								{(plan.retestCount ?? 0) > 0 && (
									<button type="button" className={BTN} disabled={busy} data-testid="course-next-retest" onClick={onRetest}>
										<RefreshCwIcon className="size-3.5" />
										Retest what I know ({plan.retestCount})
									</button>
								)}
							</div>
						) : null}

						{(reviewDone || doneLessons.length > 0) && (
							<div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-0.5 font-prose text-xs text-muted-foreground">
								{reviewDone && (
									<span className="inline-flex items-center gap-1 line-through" data-testid="course-today-review-done">
										<CheckIcon className="size-3.5 shrink-0 text-success" />
										Review done today
									</span>
								)}
								{doneLessons.map((id) => {
									const s = byId.get(id);
									return (
										<span key={id} className="inline-flex items-center gap-1 line-through" data-testid={`course-today-done-${id}`}>
											<CheckIcon className="size-3.5 shrink-0 text-success" />
											<RichLine>{s?.name ?? id}</RichLine>
										</span>
									);
								})}
							</div>
						)}
					</div>
				)}
			</section>

			{/* Optional "Coming up this week" when today's queue is light or done */}
			{showComingUpThisWeek && (dueThisWeekSkills.length > 0 || aheadSkills.length > 0) && (
				<section className="rounded-2xl border border-border/45 bg-card p-4 sm:p-5" data-testid="course-coming-up-week">
					<div className="mb-3 flex items-center justify-between gap-2">
						<h2 className={cn(SECTION_HEAD, "mb-0")}>Coming up this week</h2>
						{dueThisWeekSkills.length > 0 && (
							<button
								type="button"
								onClick={() => onJumpToSkills({ filter: "all", bucket: dueThisWeekSkills.some((s) => dueBucket(s, now) === "week") ? "week" : "today" })}
								className="m3-target inline-flex items-center justify-center text-xs text-primary underline-offset-2 hover:underline"
							>
								View {dueThisWeekSkills.length} due
							</button>
						)}
					</div>
					<div className={cn("grid gap-4", dueThisWeekSkills.length > 0 && aheadSkills.length > 0 && "md:grid-cols-2")}>
						{dueThisWeekSkills.length > 0 && (
							<div className="space-y-1.5">
								<h3 className="text-xs font-medium text-muted-foreground/80">Upcoming reviews</h3>
								<ul className="divide-y divide-border/35">
									{dueThisWeekSkills.slice(0, 4).map((s) => (
										<li key={s.id} className="flex items-center justify-between gap-2 py-1.5 font-prose text-sm">
											<span className="truncate text-foreground">
												<RichLine>{s.name}</RichLine>
											</span>
											<span className="shrink-0 font-mono text-xs text-muted-foreground">{dueShort(s, now)}</span>
										</li>
									))}
								</ul>
							</div>
						)}
						{aheadSkills.length > 0 && (
							<div className="space-y-1.5">
								<h3 className="text-xs font-medium text-muted-foreground/80">Get ahead</h3>
								<ul className="divide-y divide-border/35">
									{aheadSkills.map((id) => {
										const s = byId.get(id);
										if (!s) return null;
										return (
											<li key={id} className="flex items-center justify-between gap-2 py-1.5 font-prose text-sm" data-testid={`course-next-more-${id}`}>
												<span className="truncate text-foreground">
													<RichLine>{s.name}</RichLine>
												</span>
												<button type="button" className={BTN} disabled={busy} onClick={() => onStart("learn", id)}>
													Learn
												</button>
											</li>
										);
									})}
								</ul>
							</div>
						)}
					</div>
				</section>
			)}

			{/* Zone 2: Progress & Exam summary strip */}
			<div className="grid gap-4 lg:grid-cols-[1.35fr_1fr]">
				<section className="space-y-3 rounded-2xl border border-border/45 bg-card p-4 sm:p-5" data-testid="course-overview">
					<div className="flex items-baseline justify-between gap-2">
						<h2 className={cn(SECTION_HEAD, "mb-0")}>Progress</h2>
						<div className="flex items-baseline gap-2">
							<span className="font-mono text-sm font-medium tabular-nums text-foreground">
								{Math.round(share * 100)}% known
							</span>
							<span className="font-mono text-[11px] tabular-nums text-muted-foreground">
								{data.known.length}/{skills.length} at 6+
							</span>
						</div>
					</div>
					<DistributionStrip
						skills={skills}
						due={dueCount}
						active={null}
						onPick={(band) => onJumpToSkills({ filter: "all", band })}
					/>
					<div className="border-t border-border/35 pt-4" data-testid="course-due">
						<div className="mb-2 flex items-baseline justify-between gap-2">
							<div className={cn(SECTION_HEAD, "mb-0")}>Reviews due</div>
							<span className="font-prose text-[11px] text-muted-foreground/75">Tap to filter</span>
						</div>
						<DueTimeline
							skills={skills}
							now={now}
							active={null}
							onPick={(bucket) => onJumpToSkills({ filter: "all", bucket })}
						/>
					</div>
				</section>

				<ExamCard data={data} onChanged={onChanged} />
			</div>
		</div>
	);
}

// ─── Skills Tab ──────────────────────────────────────────────────────────────

function SkillsTab({
	data,
	now,
	busy,
	selection,
	onSelectionChange,
	onStart,
	onPracticeSet,
	onTogglePin,
	onOpenPath,
}: {
	data: CoursePayload;
	now: number;
	busy: boolean;
	selection: SkillSelection;
	onSelectionChange: (sel: SkillSelection) => void;
	onStart: (mode: CourseMode, skillId?: string, pace?: Pace) => void;
	onPracticeSet: (skillIds: string[]) => void;
	onTogglePin: (skillId: string) => void;
	onOpenPath: () => void;
}) {
	const [query, setQuery] = useState("");
	const [filter, setFilter] = useState<SkillFilter>("all");
	const [viewMode, setViewMode] = useState<"list" | "map">("list");
	const [choosing, setChoosing] = useState(false);
	const [chosen, setChosen] = useState<Set<string>>(() => new Set());
	const [selectedSkillId, setSelectedSkillId] = useState<string | null>(null);

	const skillsById = useMemo(() => new Map(data.skills.map((s) => [s.id, s])), [data.skills]);
	const learnedSet = useMemo(() => new Set(data.skills.filter((s) => s.learned).map((s) => s.id)), [data.skills]);
	const contextCheckSet = useMemo(() => new Set(data.contextCheck), [data.contextCheck]);
	const notExaminedSet = useMemo(() => new Set(data.notExamined), [data.notExamined]);
	const reviewSet = useMemo(() => new Set(data.review), [data.review]);

	const mapNodes = useMemo(() => data.skills.map((s) => ({ id: s.id, title: s.name })), [data.skills]);
	const mapEdges = useMemo(
		() => data.skills.flatMap((s) => s.requires.filter((r) => skillsById.has(r)).map((from) => ({ from, to: s.id }))),
		[data.skills, skillsById],
	);

	const counts = useMemo(() => {
		let due = 0;
		let ready = 0;
		let learning = 0;
		let known = 0;
		let locked = 0;
		for (const s of data.skills) {
			if (isDue(s, now) || reviewSet.has(s.id)) due++;
			if (s.known) known++;
			else if (s.learned) learning++;
			else if (s.missing.length > 0) locked++;
			else if (!notExaminedSet.has(s.id)) ready++;
		}
		return {
			all: data.skills.length,
			due,
			ready,
			learning,
			known,
			locked,
			"not-examined": data.notExamined.length,
			check: data.contextCheck.length,
		};
	}, [data.skills, now, reviewSet, notExaminedSet, data.notExamined.length, data.contextCheck.length]);

	const pills: Array<{ id: SkillFilter; label: string; count: number }> = [
		{ id: "all", label: "All", count: counts.all },
		{ id: "due", label: "Due", count: counts.due },
		{ id: "ready", label: "Ready to learn", count: counts.ready },
		{ id: "learning", label: "Learning", count: counts.learning },
		{ id: "known", label: "Known", count: counts.known },
		{ id: "locked", label: "Has prereqs", count: counts.locked },
		...(counts["not-examined"] > 0 ? [{ id: "not-examined" as const, label: "Not examined", count: counts["not-examined"] }] : []),
		...(counts.check > 0 ? [{ id: "check" as const, label: "From another course", count: counts.check }] : []),
	];

	const filtered = useMemo(() => {
		const q = query.trim().toLowerCase();
		const matching = data.skills.filter((s) => {
			if (!matchesSelection(s, selection, now)) return false;
			if (q && !s.name.toLowerCase().includes(q) && !s.statement.toLowerCase().includes(q)) return false;
			switch (filter) {
				case "all":
					return true;
				case "due":
					return isDue(s, now) || reviewSet.has(s.id);
				case "ready":
					return !s.learned && s.missing.length === 0 && !notExaminedSet.has(s.id);
				case "learning":
					return s.learned && !s.known;
				case "known":
					return s.known;
				case "locked":
					return !s.learned && s.missing.length > 0;
				case "not-examined":
					return notExaminedSet.has(s.id);
				case "check":
					return contextCheckSet.has(s.id);
			}
		});
		const rank = (s: CourseSkillView): number => {
			if (isDue(s, now) || reviewSet.has(s.id)) return 0;
			if (!s.learned && s.missing.length === 0 && !notExaminedSet.has(s.id)) return 1;
			if (contextCheckSet.has(s.id)) return 2;
			if (s.learned && !s.known) return 3;
			if (s.known) return 4;
			if (!s.learned && s.missing.length > 0) return 5;
			return 6;
		};
		return [...matching].sort((a, b) => rank(a) - rank(b) || b.priority - a.priority || a.name.localeCompare(b.name));
	}, [data.skills, query, filter, selection, now, reviewSet, notExaminedSet, contextCheckSet]);

	const toggleChosen = (id: string) => {
		setChosen((prev) => {
			const next = new Set(prev);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	};

	const selectedSkill = selectedSkillId ? (skillsById.get(selectedSkillId) ?? null) : null;
	const hasActiveFilter = query.trim() !== "" || filter !== "all" || selection.band !== null || selection.bucket !== null;
	const highlightedIds = useMemo(
		() => (hasActiveFilter ? new Set(filtered.map((s) => s.id)) : undefined),
		[hasActiveFilter, filtered],
	);

	return (
		<div className="space-y-4" data-testid="course-skills-tab">
			{/* Toolbar */}
			<div className="space-y-3">
				<div className="flex flex-wrap items-center gap-2.5">
					<label className="relative min-w-[140px] flex-1">
						<SearchIcon className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
						<input
							value={query}
							onChange={(e) => setQuery(e.target.value)}
							placeholder="Search skills…"
							aria-label="Search skills"
							data-testid="skills-search"
							className="lh-input w-full rounded-xl border border-border/50 bg-card/80 py-2 pl-10 pr-3 font-prose text-sm text-foreground outline-none focus:border-primary"
						/>
					</label>

					{viewMode === "list" && (
						<button
							type="button"
							aria-pressed={choosing}
							data-testid="choose-toggle"
							onClick={() => {
								setChoosing((v) => !v);
								setChosen(new Set());
							}}
							className={cn(BTN, choosing && "border-primary/50 bg-primary/15")}
						>
							{choosing ? "Cancel selection" : "Select to practice"}
						</button>
					)}

					<button type="button" className={BTN} onClick={onOpenPath} data-testid="skills-path-open" title="Your learning path: pinned skills and predicted tracks">
						<RouteIcon className="size-3.5" />
						Path
						{(() => {
							const pinned = data.skills.filter((s) => s.pinnedIndex !== undefined && !s.learned).length;
							return <PathBadge pinned={pinned} track={data.order.mode === "path" ? data.order.activeTrack : undefined} />;
						})()}
					</button>

					<div className="inline-flex rounded-xl border border-border/50 bg-card/80 p-1" role="group" aria-label="View mode">
						<button
							type="button"
							aria-pressed={viewMode === "list"}
							data-testid="skills-view-list"
							onClick={() => setViewMode("list")}
							className={cn("m3-target inline-flex h-8 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-medium transition-colors", viewMode === "list" ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground")}
						>
							<ListIcon className="size-3.5 shrink-0" />
							List
						</button>
						<button
							type="button"
							aria-pressed={viewMode === "map"}
							data-testid="map-toggle"
							onClick={() => setViewMode((v) => (v === "map" ? "list" : "map"))}
							className={cn("m3-target inline-flex h-8 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-medium transition-colors", viewMode === "map" ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground")}
						>
							<MapIcon className="size-3.5 shrink-0" />
							Map
						</button>
					</div>
				</div>

				{/* Quick filter pills */}
				<div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter skills">
					{pills.map((p) => (
						<button
							key={p.id}
							type="button"
							aria-pressed={filter === p.id}
							data-testid={`skill-filter-${p.id}`}
							onClick={() => setFilter(p.id)}
							className={cn(
								"m3-target inline-flex h-8 items-center justify-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors",
								filter === p.id
									? "border-primary/50 bg-primary/15 text-foreground"
									: "border-border/40 bg-card/70 text-muted-foreground hover:bg-accent hover:text-foreground",
							)}
						>
							<span>{p.label}</span>
							<span className="tabular-nums opacity-65">{p.count}</span>
						</button>
					))}

					{selection.band && (
						<button
							type="button"
							data-testid="clear-band"
							onClick={() => onSelectionChange({ ...selection, band: null })}
							className="m3-chip m3-target inline-flex items-center justify-center gap-1 border border-foreground/40 bg-accent px-2.5 text-xs text-foreground"
						>
							{SKILL_BAND_LABEL[selection.band]}
							<XIcon className="size-3 shrink-0" />
						</button>
					)}
					{selection.bucket && (
						<button
							type="button"
							data-testid="clear-bucket"
							onClick={() => onSelectionChange({ ...selection, bucket: null })}
							className="m3-chip m3-target inline-flex items-center justify-center gap-1 border border-foreground/40 bg-accent px-2.5 text-xs text-foreground"
						>
							Due: {DUE_BUCKET_LABEL[selection.bucket]}
							<XIcon className="size-3 shrink-0" />
						</button>
					)}
				</div>
			</div>

			{/* Map View */}
			{viewMode === "map" && (
				<div data-testid="course-map" className="space-y-2.5">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<p className="font-prose text-xs text-muted-foreground">
							{hasActiveFilter
								? `Highlighting ${filtered.length} of ${data.skills.length} skills`
								: "Tap any skill node to view details, prerequisites, and start learning."}
						</p>
						{hasActiveFilter && (
							<button
								type="button"
								onClick={() => {
									setQuery("");
									setFilter("all");
									onSelectionChange(NO_SELECTION);
								}}
								className="m3-chip m3-target inline-flex items-center gap-1 border border-border/50 bg-card/70 px-2.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
							>
								<XIcon className="size-3" />
								Clear
							</button>
						)}
					</div>
					<SkillMap
						nodes={mapNodes}
						edges={mapEdges}
						statusOf={(id) => {
							const s = skillsById.get(id);
							return s ? diagramStatus(s) : "upcoming";
						}}
						focusIds={[...data.review, ...data.nextUp]}
						fitted
						tall
						highlightedIds={highlightedIds}
						onSelectSkill={(id) => setSelectedSkillId(id)}
					/>
				</div>
			)}

			{/* List View */}
			{viewMode === "list" && (
				<>
					{filtered.length === 0 ? (
						<div className="rounded-2xl border border-border/45 bg-card/70 p-6 text-center font-prose text-sm text-muted-foreground">
							No skills match your current filter.
						</div>
					) : (
						<div className="grid grid-cols-1 gap-3 md:grid-cols-2" data-testid="course-skills-list">
							{filtered.map((s) => {
								const isCtx = contextCheckSet.has(s.id);
								const isDueNow = isDue(s, now) || reviewSet.has(s.id);
								const statusKey = skillStatusKey(s, { isContextCheck: isCtx, isDue: isDueNow });
								const isChosen = chosen.has(s.id);
								const accentBorder =
									statusKey === "due"
										? "border-l-[var(--lh-due)]/80"
										: statusKey === "known"
											? "border-l-success/70"
											: statusKey === "learning"
												? "border-l-primary/70"
												: statusKey === "locked"
													? "border-l-border/40"
													: "border-l-border/70";

								return (
									<div
										key={s.id}
										data-testid={`skill-${s.id}`}
										onClick={() => {
											if (choosing) {
												toggleChosen(s.id);
											} else {
												setSelectedSkillId(s.id);
											}
										}}
										role={choosing ? "checkbox" : "button"}
										aria-checked={choosing ? isChosen : undefined}
										tabIndex={0}
										onKeyDown={(e) => {
											if (e.key === "Enter" || e.key === " ") {
												e.preventDefault();
												if (choosing) {
													toggleChosen(s.id);
												} else {
													setSelectedSkillId(s.id);
												}
											}
										}}
										className={cn(
											"group flex cursor-pointer flex-col gap-2 rounded-xl border border-l-[3px] bg-card/90 p-3 transition-colors hover:bg-card",
											isChosen ? "border-primary/60 border-l-primary bg-primary/10" : cn("border-border/45", accentBorder),
										)}
									>
										{/* name on its own line (full width); state, track and the actions share the line below it */}
										<div className="flex min-w-0 items-start gap-2.5">
												{choosing && (
													<span
														data-testid={`choose-box-${s.id}`}
														className={cn(
															"mt-0.5 grid size-4 shrink-0 place-items-center rounded border",
															isChosen ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background",
														)}
													>
														{isChosen && <CheckIcon className="size-3" />}
													</span>
												)}
												<span className="min-w-0 flex-1 font-prose text-sm font-semibold leading-snug text-foreground">
													<RichLine>{s.name}</RichLine>
												</span>
										</div>
										<div className="flex min-w-0 items-center gap-2">
													<div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-1">
														<span
															title={SKILL_STATUS_TOOLTIP[statusKey]}
															className={cn(
																"shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-none",
																statusKey === "due"
																	? "border-[var(--lh-due)]/50 bg-[var(--lh-due)]/10 text-[var(--lh-due)]"
																	: statusKey === "known"
																		? "border-success/40 bg-success/10 text-success"
																		: statusKey === "learning"
																			? "border-primary/40 bg-primary/10 text-primary"
																			: "border-border/60 text-muted-foreground",
															)}
														>
															{SKILL_STATUS_TEXT[statusKey]}
														</span>
														{statusKey !== "not-examined" && (
															<span className="flex shrink-0">
																<WeightChip skill={s} hideModelLow />
															</span>
														)}
														{!s.learned && s.missing.length > 0 && (
															<span className="shrink-0 whitespace-nowrap text-[11px] text-muted-foreground" data-testid={`builds-on-${s.id}`} title="Builds on unlearned prerequisites — you can still start anytime">
																Builds on {s.missing.length}
															</span>
														)}
														{s.trackLabel && <span className="min-w-0 truncate text-[11px] text-muted-foreground">· {s.trackLabel}</span>}
													</div>

											{!choosing && (
											<div className="flex shrink-0 items-center gap-1.5">
											{!s.learned && (
												<button
													type="button"
													disabled={busy}
													aria-pressed={s.pinnedIndex !== undefined}
													aria-label={s.pinnedIndex !== undefined ? `Unpin ${s.name} (#${s.pinnedIndex + 1} in your queue)` : `Queue ${s.name} next`}
													title={s.pinnedIndex !== undefined ? "Pinned — tap to unpin" : "Queue next"}
													data-testid={`pin-${s.id}`}
													onClick={(e) => {
														e.stopPropagation();
														onTogglePin(s.id);
													}}
													className={cn(
														"lh-press m3-target inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-full border px-2 text-xs font-medium disabled:pointer-events-none disabled:opacity-50",
														s.pinnedIndex !== undefined ? "border-primary/45 bg-primary/10 text-primary" : "border-border/45 bg-background/60 text-muted-foreground hover:bg-accent hover:text-foreground",
													)}
												>
													<PinIcon className="size-3.5" />
													{s.pinnedIndex !== undefined ? `#${s.pinnedIndex + 1}` : null}
												</button>
											)}
												<button
													type="button"
													disabled={busy}
													data-testid={isCtx ? `check-${s.id}` : s.learned ? `practice-${s.id}` : `learn-${s.id}`}
													onClick={(e) => {
														e.stopPropagation();
														if (isCtx) onStart("check", s.id);
														else if (s.learned) onStart("practice", s.id);
														else onStart("learn", s.id);
													}}
													className={cn(
														"lh-press m3-target inline-flex h-8 shrink-0 items-center justify-center rounded-full border px-3 text-xs font-medium disabled:pointer-events-none disabled:opacity-50",
														!s.learned && !isCtx
															? "border-primary/45 bg-primary/15 text-foreground hover:bg-primary/25"
															: "border-border/45 bg-background/60 text-foreground hover:bg-accent",
													)}
												>
													{isCtx ? "Quick check" : s.learned ? "Practice" : "Learn"}
												</button>
											</div>
											)}
										</div>

										{s.learned && (
											<div className="flex items-center gap-3">
												<UnderstandingBar skill={s} now={now} className="mt-0 flex-1" />
												<span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
													{s.understanding}/{MAX_UNDERSTANDING}
												</span>
											</div>
										)}
									</div>
								);
							})}
						</div>
					)}
				</>
			)}

			{/* Sticky Choose skills bar */}
			{choosing && (
				<div
					data-testid="choose-bar"
					className="sticky bottom-[calc(0.75rem+var(--lh-safe-bottom))] z-20 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/40 bg-card/95 px-4 py-3 shadow-lg backdrop-blur"
				>
					<span className="text-sm font-medium text-foreground" data-testid="choose-count">
						{chosen.size === 0 ? "Tap skills to practice" : chosen.size === 1 ? "1 skill chosen" : `${chosen.size} skills chosen`}
					</span>
					<div className="flex items-center gap-2">
						<button
							type="button"
							data-testid="choose-cancel"
							onClick={() => {
								setChoosing(false);
								setChosen(new Set());
							}}
							className={BTN_MD}
						>
							Cancel
						</button>
						<button
							type="button"
							disabled={busy || chosen.size === 0}
							data-testid="choose-start"
							onClick={() => {
								const ids = [...chosen];
								setChoosing(false);
								setChosen(new Set());
								onPracticeSet(ids);
							}}
							className={BTN_PRIMARY}
						>
							Practice {chosen.size > 0 ? chosen.size : ""}
						</button>
					</div>
				</div>
			)}

			{/* Shared Skill Detail Sheet */}
			<CourseSkillSheet
				skill={selectedSkill}
				allSkills={skillsById}
				learnedSet={learnedSet}
				isContextCheck={selectedSkill ? contextCheckSet.has(selectedSkill.id) : false}
				now={now}
				busy={busy}
				defaultPace={data.course.pace}
				onClose={() => setSelectedSkillId(null)}
				onSelectSkill={(id) => setSelectedSkillId(id)}
				onStart={(mode, skillId, pace) => {
					setSelectedSkillId(null);
					onStart(mode, skillId, pace);
				}}
				onTogglePin={onTogglePin}
			/>
		</div>
	);
}

// ─── Activity Tab ────────────────────────────────────────────────────────────

function ActivityTab({
	data,
	now,
	busy,
	onPracticeSet,
}: {
	data: CoursePayload;
	now: number;
	busy: boolean;
	onPracticeSet: (skillIds: string[]) => void;
}) {
	const [allMissed, setAllMissed] = useState(false);
	const [finishedOpen, setFinishedOpen] = useState(false);

	const missed = data.missed ?? [];
	const shownMissed = allMissed ? missed : missed.slice(0, MISSED_SHOWN);
	const openSessions = data.sessions.filter((s) => !s.finished);
	const finishedSessions = data.sessions.filter((s) => s.finished);

	return (
		<div className="space-y-5" data-testid="course-activity-tab">
			{/* Missed problems */}
			<section data-testid="course-missed" className="space-y-2.5">
				<h2 className={SECTION_HEAD}>
					Missed problems
					{missed.length > 0 && <span className={HEAD_COUNT}>{missed.length}</span>}
				</h2>
				{missed.length === 0 ? (
					<p className="font-prose text-sm text-muted-foreground">
						No open missed problems — nice work!
					</p>
				) : (
					<div className="space-y-2">
						{shownMissed.map((m) => (
							<div
								key={m.id}
								data-testid={`course-missed-${m.id}`}
								className="flex items-center justify-between gap-2.5 rounded-xl border border-border/45 bg-card/90 px-3.5 py-2.5"
							>
								<div className="min-w-0 flex-1 space-y-0.5">
									<div className="line-clamp-2 font-prose text-sm leading-snug text-foreground">
										<RichLine>{oneLineStatement(m.statement)}</RichLine>
									</div>
									<RichLine className="truncate font-prose text-xs text-muted-foreground">
										{`${m.skills.map((s) => s.name).join(", ")} · ${m.how} · ${m.at.slice(0, 10)}`}
									</RichLine>
								</div>
								<button
									type="button"
									disabled={busy}
									aria-label="Retry as a new variant"
									onClick={() => onPracticeSet(m.skills.map((s) => s.id))}
									className={cn(BTN, "shrink-0")}
								>
									Retry
								</button>
							</div>
						))}
						{missed.length > MISSED_SHOWN && !allMissed && (
							<button type="button" data-testid="course-missed-all" onClick={() => setAllMissed(true)} className={BTN}>
								Show all {missed.length}
							</button>
						)}
					</div>
				)}
			</section>

			{/* Sessions */}
			<section className="space-y-2.5">
				<h2 className={SECTION_HEAD}>
					Sessions
					{openSessions.length > 0 && <span className={HEAD_COUNT}>{openSessions.length}</span>}
				</h2>
				<div data-testid="course-sessions-open" className="space-y-2">
					{openSessions.length === 0 ? (
						<p className="font-prose text-sm text-muted-foreground">
							No session in progress.
						</p>
					) : (
						openSessions.map((s) => (
							<Link
								key={s.id}
								href={`/chat/${s.id}`}
								className="flex items-center justify-between gap-3 rounded-xl border border-border/45 bg-card/90 px-3.5 py-2.5 transition-colors hover:bg-card"
							>
								<div className="flex min-w-0 items-center gap-2.5">
									<span className={cn("shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium", MODE_BADGE_STYLE[s.mode])}>
										{COURSE_MODE_LABEL[s.mode]}
									</span>
									<span className="truncate font-prose text-sm font-medium text-foreground">{s.title}</span>
								</div>
								<span className="shrink-0 font-mono text-xs text-muted-foreground">{relativeTimeLabel(s.updatedAt, now)}</span>
							</Link>
						))
					)}
				</div>

				{finishedSessions.length > 0 && (
					<div className="pt-1">
						<button
							type="button"
							aria-expanded={finishedOpen}
							data-testid="course-sessions-finished-toggle"
							onClick={() => setFinishedOpen((v) => !v)}
							className="m3-target inline-flex w-full items-center gap-2 rounded-xl border border-border/40 bg-card/70 px-3.5 py-2 text-left text-xs font-medium text-muted-foreground transition-colors hover:bg-card hover:text-foreground"
						>
							{finishedOpen ? <ChevronDownIcon className="size-3.5 shrink-0" /> : <ChevronRightIcon className="size-3.5 shrink-0" />}
							<span>Finished · {finishedSessions.length}</span>
						</button>
						{finishedOpen && (
							<div data-testid="course-sessions-finished" className="mt-2 space-y-1.5">
								{finishedSessions.map((s) => (
									<Link
										key={s.id}
										href={`/chat/${s.id}`}
										className="flex items-center justify-between gap-3 rounded-xl border border-border/35 bg-card/40 px-3.5 py-2 text-muted-foreground transition-colors hover:bg-card/80 hover:text-foreground"
									>
										<div className="flex min-w-0 items-center gap-2.5">
											<span className="shrink-0 rounded-full border border-border/50 px-2 py-0.5 text-[11px]">
												{COURSE_MODE_LABEL[s.mode]}
											</span>
											<span className="truncate font-prose text-sm">{s.title}</span>
										</div>
										<span className="shrink-0 font-mono text-xs">{relativeTimeLabel(s.updatedAt, now)}</span>
									</Link>
								))}
							</div>
						)}
					</div>
				)}
			</section>
		</div>
	);
}

// ─── CourseBody (pure presentation, exported for tests) ──────────────────────

export function CourseBody({
	data,
	busy,
	error,
	onDraft,
	onApprove,
	onCancelRedraft,
	onStart,
	onRetest,
	onPracticeSet,
	onMaterials,
	materialCount,
	onChanged,
	activeTab: controlledTab,
	onTabChange,
	createNoteSignal = 0,
}: {
	data: CoursePayload;
	busy: boolean;
	error: string | null;
	onDraft: (feedback?: string) => void;
	onApprove: () => void;
	onCancelRedraft?: () => void;
	onStart: (mode: CourseMode, skillId?: string, pace?: Pace) => void;
	onRetest?: () => void;
	onPracticeSet?: (skillIds: string[]) => void;
	onMaterials?: (materials: LessonMaterial[]) => void;
	materialCount: number;
	onChanged?: () => void;
	activeTab?: CourseTab;
	onTabChange?: (tab: CourseTab) => void;
	createNoteSignal?: number;
}) {
	const now = useNow();
	const [ownTab, setOwnTab] = useState<CourseTab>("overview");
	const [selection, setSelection] = useState<SkillSelection>(NO_SELECTION);
	const tab = controlledTab ?? ownTab;
	const setTab = (next: CourseTab) => {
		setOwnTab(next);
		onTabChange?.(next);
	};

	// the learning path (2026-12-21): the mode switch, pins and the Path sheet
	const [pathOpen, setPathOpen] = useState(false);
	const [pathBusy, setPathBusy] = useState(false);
	const [pathError, setPathError] = useState<string | null>(null);
	const patchPath = async (body: Record<string, unknown>) => {
		setPathBusy(true);
		setPathError(null);
		try {
			const res = await fetch(`/api/courses/${data.course.id}/path`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
			if (!res.ok) setPathError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `request failed (${res.status})`);
		} catch (err) {
			setPathError(err instanceof Error ? err.message : String(err));
		} finally {
			setPathBusy(false);
			onChanged?.();
		}
	};
	const onSetMode = (mode: OrderMode) => void patchPath({ mode });
	const onTogglePin = (skillId: string) => {
		const pinned = data.order.path.pinned;
		void patchPath({ pinned: pinned.includes(skillId) ? pinned.filter((id) => id !== skillId) : [...pinned, skillId] });
	};

	const hasSkills = data.skills.length > 0;
	const isRedrafting = hasSkills && (data.drafting || data.course.status === "drafting" || Boolean(data.course.draft));

	if (isRedrafting) {
		return (
			<div className="mx-auto max-w-2xl">
				<CourseDraftReview
					course={data.course}
					reused={data.reused}
					drafting={data.drafting}
					busy={busy}
					error={error}
					isRedraft
					onDraft={onDraft}
					onApprove={onApprove}
					onCancelRedraft={onCancelRedraft}
				/>
			</div>
		);
	}

	const jumpToSkills = ({ filter: _f, band, bucket }: { filter?: SkillFilter; band?: SkillBand | null; bucket?: DueBucket | null }) => {
		setSelection({
			chip: "all",
			band: band ?? null,
			bucket: bucket ?? null,
		});
		setTab("skills");
	};

	const missedCount = data.missed?.length ?? 0;
	const tabs: Array<{ id: CourseTab; label: string; badge?: number }> = [
		{ id: "overview", label: "Overview" },
		{ id: "skills", label: "Skills", badge: data.skills.length },
		{ id: "materials", label: "Notes & Sources" },
		{ id: "activity", label: "Activity", ...(missedCount > 0 ? { badge: missedCount } : {}) },
	];

	return (
		<div className="space-y-5">
			{error && (
				<p role="alert" className="rounded-lg border border-error/40 bg-error/10 px-3 py-2 text-xs text-error">
					{error}
				</p>
			)}

			{/* Tab bar */}
			{/* On a phone the tabs scroll sideways: the right edge fades so the cut-off tab reads as "more", and the chosen
			    tab scrolls into view. */}
			<nav
				aria-label="Course sections"
				className="lh-no-scrollbar -mx-4 overflow-x-auto border-b border-border/45 px-4 [mask-image:linear-gradient(to_right,black_calc(100%-2rem),transparent)] sm:mx-0 sm:px-0 sm:[mask-image:none]"
			>
				<div role="tablist" className="flex min-w-max items-center gap-1 pr-6 sm:pr-0">
					{tabs.map((t) => {
						const active = tab === t.id;
						return (
							<button
								key={t.id}
								type="button"
								role="tab"
								aria-selected={active}
								data-testid={`course-tab-${t.id}`}
								onClick={(e) => {
									setTab(t.id);
									// optional: the test DOM has no scrollIntoView
									e.currentTarget.scrollIntoView?.({ block: "nearest", inline: "nearest" });
								}}
								className={cn(
									"m3-target relative inline-flex items-center justify-center gap-1.5 whitespace-nowrap px-3 py-2.5 text-sm font-medium transition-colors sm:px-3.5",
									active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
								)}
							>
								<span>{t.label}</span>
								{t.badge !== undefined && (
									<span className={cn("rounded-full px-1.5 py-0.5 text-[11px] leading-none tabular-nums", active ? "bg-primary/15 text-primary" : "bg-card text-muted-foreground")}>
										{t.badge}
									</span>
								)}
								{active && <span aria-hidden className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-primary" />}
							</button>
						);
					})}
				</div>
			</nav>

			{tab === "overview" && (
				<OverviewTab
					data={data}
					now={now}
					busy={busy || pathBusy}
					onStart={(mode, skillId) => onStart(mode, skillId)}
					onRetest={() => onRetest?.()}
					onJumpToSkills={jumpToSkills}
					onChanged={() => onChanged?.()}
					onSetMode={onSetMode}
					onOpenPath={() => setPathOpen(true)}
				/>
			)}

			{tab === "skills" && (
				<SkillsTab
					data={data}
					now={now}
					busy={busy}
					selection={selection}
					onSelectionChange={setSelection}
					onStart={onStart}
					onPracticeSet={(ids) => onPracticeSet?.(ids)}
					onTogglePin={onTogglePin}
					onOpenPath={() => setPathOpen(true)}
				/>
			)}

			{pathError && (
				<p role="alert" className="font-prose text-xs text-destructive" data-testid="course-path-error">
					{pathError}
				</p>
			)}

			<CoursePathSheet
				open={pathOpen}
				data={data}
				busy={busy || pathBusy}
				onClose={() => setPathOpen(false)}
				onChanged={() => onChanged?.()}
				onLearn={(skillId) => {
					setPathOpen(false);
					onStart("learn", skillId);
				}}
			/>

			{tab === "materials" && (
				<div className="space-y-6" data-testid="course-materials-tab">
					<LectureNotesRow courseId={data.course.id} layout="grid" createSignal={createNoteSignal} />

					<section className="space-y-3 border-t border-border/45 pt-5">
						<div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
							<h2 className={cn(SECTION_HEAD, "mb-0")}>Curriculum sources</h2>
							{materialCount > 0 && (
								<button type="button" disabled={busy || data.drafting} onClick={() => onDraft()} className={BTN}>
									Re-draft skill map
								</button>
							)}
						</div>
						<CourseMaterialsPanel
							courseId={data.course.id}
							collapseAfter={5}
							compactWhenPopulated
							onMaterialsChange={onMaterials}
							hint="Exam priorities update automatically when you add new sources. You can re-draft the skill map anytime."
						/>
					</section>
				</div>
			)}

			{tab === "activity" && (
				<ActivityTab
					data={data}
					now={now}
					busy={busy}
					onPracticeSet={(ids) => onPracticeSet?.(ids)}
				/>
			)}
		</div>
	);
}

// ─── CoursePage Container ────────────────────────────────────────────────────

export function CoursePage({
	courseId,
	initial,
	folders = [],
	globalPace,
}: {
	courseId: string;
	initial: CoursePayload;
	folders?: readonly string[];
	globalPace?: Pace;
}) {
	const router = useRouter();
	const searchParams = useSearchParams();
	const [data, setData] = useState<CoursePayload>(initial);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [title, setTitle] = useState(initial.course.title);
	const [materials, setMaterials] = useState<LessonMaterial[]>([]);
	const [settingsOpen, setSettingsOpen] = useState(false);
	const [activeTab, setActiveTab] = useState<CourseTab>("overview");
	const [createNoteSignal, setCreateNoteSignal] = useState(0);
	const [legacySkipped, setLegacySkipped] = useState(false);
	const [localOnboardingDone, setLocalOnboardingDone] = useState(false);

	useEffect(() => {
		setLegacySkipped(readPlacementSkipped(courseId));
	}, [courseId]);

	const refresh = useCallback(async () => {
		try {
			const res = await fetch(`/api/courses/${courseId}`, { cache: "no-store" });
			if (res.status === 404) {
				router.push("/");
				return;
			}
			const next = (await res.json()) as CoursePayload;
			setData(next);
		} catch {
			/* keep last snapshot */
		}
	}, [courseId, router]);

	const debounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const schedule = () => {
		if (debounceRef.current) clearTimeout(debounceRef.current);
		debounceRef.current = setTimeout(() => {
			debounceRef.current = undefined;
			void refresh();
		}, 250);
	};
	useServerEvent("courses-changed", schedule);
	useServerEvent("turn-settled", schedule);
	useServerEvent("chats-changed", schedule);
	useServerEvent("activity-changed", schedule);
	useServerResync(() => void refresh());
	useEffect(() => () => debounceRef.current && clearTimeout(debounceRef.current), []);
	useEffect(() => setTitle(data.course.title), [data.course.title]);

	const call = useCallback(
		async (url: string, body: unknown, method: "POST" | "PATCH" | "DELETE" = "POST"): Promise<Response | null> => {
			setBusy(true);
			setError(null);
			try {
				const res = await fetch(url, {
					method,
					headers: method === "DELETE" ? undefined : { "Content-Type": "application/json" },
					body: method === "DELETE" ? undefined : JSON.stringify(body),
				});
				if (!res.ok) {
					setError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `request failed (${res.status})`);
					return null;
				}
				return res;
			} catch (err) {
				setError(err instanceof Error ? err.message : String(err));
				return null;
			} finally {
				setBusy(false);
				void refresh();
			}
		},
		[refresh],
	);

	const onDraft = (feedback?: string) => void call(`/api/courses/${courseId}/draft`, feedback ? { feedback } : {});
	const onApprove = () => void call(`/api/courses/${courseId}/approve`, {});
	const onCancelRedraft = () => void call(`/api/courses/${courseId}/draft`, {}, "DELETE");

	const onStart = useCallback(
		async (mode: CourseMode, skillId?: string, pace?: Pace) => {
			const res = await call(`/api/courses/${courseId}/sessions`, {
				mode,
				...(skillId ? { skillId } : {}),
				...(pace ? { pace } : {}),
			});
			if (!res) return;
			const { id, prompt } = (await res.json()) as { id: string; prompt: string };
			router.push(`/chat/${id}?prompt=${encodeURIComponent(prompt)}`);
		},
		[call, courseId, router],
	);

	const onRetest = async () => {
		const res = await call(`/api/courses/${courseId}/sessions`, { mode: "placement", retest: true });
		if (!res) return;
		const { id, prompt } = (await res.json()) as { id: string; prompt: string };
		router.push(`/chat/${id}?prompt=${encodeURIComponent(prompt)}`);
	};

	const onPracticeSet = async (skillIds: string[]) => {
		const res = await call(`/api/courses/${courseId}/sessions`, { mode: "practice", skillIds });
		if (!res) return;
		const { id, prompt } = (await res.json()) as { id: string; prompt: string };
		router.push(`/chat/${id}?prompt=${encodeURIComponent(prompt)}`);
	};

	const onCompleteOnboarding = useCallback(
		async (takePlacement: boolean) => {
			writePlacementSkipped(courseId);
			setLocalOnboardingDone(true);
			await call(`/api/courses/${courseId}`, { onboardingCompleted: true }, "PATCH");
			if (takePlacement) {
				await onStart("placement");
			}
		},
		[call, courseId, onStart],
	);

	// Backward-compatible ?learn=<skillId> deep link: 1-click start with course default pace.
	const wantedLearn = searchParams.get("learn");
	const handledLearnRef = useRef<string | null>(null);
	useEffect(() => {
		if (!wantedLearn || handledLearnRef.current === wantedLearn) return;
		handledLearnRef.current = wantedLearn;
		router.replace(`/course/${courseId}`);
		if (data.skills.some((s) => s.id === wantedLearn)) {
			void onStart("learn", wantedLearn);
		}
	}, [wantedLearn, courseId, data.skills, onStart, router]);

	const onMaterialsChange = useCallback((list: LessonMaterial[]) => setMaterials(list), []);
	const materialCount = materials.length;
	const readingCount = materials.filter((m) => m.status === "reading").length;

	// Fetch initial material count quietly for Settings sheet disable state.
	useEffect(() => {
		void fetch(`/api/courses/${courseId}/materials`)
			.then((r) => (r.ok ? (r.json() as Promise<{ materials?: LessonMaterial[] }>) : { materials: [] }))
			.then((b) => setMaterials(b.materials ?? []))
			.catch(() => {});
	}, [courseId]);

	const editWeight = useCallback(
		async (skillId: string, weight: SkillWeightValue | null) => {
			try {
				const res = await fetch(`/api/courses/${courseId}`, {
					method: "PATCH",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ weights: { [skillId]: weight } }),
				});
				if (!res.ok) setError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `weight rejected (${res.status})`);
			} catch {
				setError("Could not reach the server — try again.");
			}
			void refresh();
		},
		[courseId, refresh],
	);

	const commitTitle = async () => {
		const t = title.trim();
		if (!t || t === data.course.title) {
			setTitle(data.course.title);
			return;
		}
		await fetch(`/api/courses/${courseId}`, {
			method: "PATCH",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ title: t }),
		}).catch(() => {});
		void refresh();
	};

	const hasSkills = data.skills.length > 0;
	const isOnboardingDone =
		localOnboardingDone ||
		data.course.onboardingCompleted === true ||
		data.sessions.length > 0 ||
		legacySkipped;
	const showOnboarding = !hasSkills || !isOnboardingDone;
	const allContextCheck = hasSkills && data.contextCheck.length === data.skills.length;
	const progress = courseProgress(data);

	return (
		// RichLine/RichText take their size from --lh-prose-size (the reading size, 16 px by default); 1em hands each one
		// its host's own text-* size instead, so a skill name in a text-sm row is text-sm (UI pass 2026-12-21).
		<div className="relative h-dvh overflow-y-auto [scrollbar-gutter:stable] bg-background text-foreground [--lh-prose-size:1em]">
			<header className="lh-drag sticky top-0 z-10 border-b border-border/60 bg-background/90 pb-2 pl-[var(--lh-safe-left)] pr-[var(--lh-safe-right)] pt-[calc(0.5rem+var(--lh-safe-top))] backdrop-blur">
				<div className="mx-auto flex min-h-[56px] max-w-5xl items-center gap-3 px-4 sm:px-6">
					<SidebarToggle />
					<FitTitleInput
						value={title}
						onChange={(e) => setTitle(e.target.value)}
						onBlur={() => void commitTitle()}
						onKeyDown={(e) => {
							if (e.key === "Enter") e.currentTarget.blur();
							if (e.key === "Escape") {
								setTitle(data.course.title);
								e.currentTarget.blur();
							}
						}}
						aria-label="Course title"
						data-testid="course-title"
						className="lh-no-drag min-w-0 flex-1 resize-none overflow-y-auto bg-transparent font-title leading-tight outline-none"
					/>
					{progress && !showOnboarding && (
						<span
							className="hidden shrink-0 rounded-full border border-border/40 bg-card/80 px-2.5 py-1 font-mono text-[11px] font-medium tabular-nums text-muted-foreground sm:inline-flex"
							title="Skills at 6/10 understanding or higher"
							data-testid="course-progress"
						>
							{progress}
						</span>
					)}
					{!showOnboarding && (
						<button
							type="button"
							data-testid="course-new-note"
							title="New lecture note"
							aria-label="New note"
							onClick={() => setCreateNoteSignal((n) => n + 1)}
							className="m3-button lh-press m3-target lh-no-drag inline-flex shrink-0 items-center justify-center gap-1.5 border border-border/60 bg-card/80 px-3 text-sm font-medium text-foreground hover:bg-accent sm:px-4"
						>
							<NotebookPenIcon className="size-4 shrink-0" aria-hidden />
							<span className="hidden sm:inline">New note</span>
						</button>
					)}
					<button
						type="button"
						className="m3-icon-button m3-target lh-press lh-no-drag inline-flex shrink-0 items-center justify-center border border-border/50 bg-card/80 text-foreground hover:bg-accent"
						aria-label="Course settings"
						title="Course settings"
						data-testid="course-settings-toggle"
						onClick={() => setSettingsOpen(true)}
					>
						<SettingsIcon className="size-4" aria-hidden />
					</button>
				</div>
			</header>

			<WeightEditContext.Provider value={(id, w) => void editWeight(id, w)}>
				{showOnboarding ? (
					<CourseOnboarding
						course={data.course}
						reused={data.reused}
						skillCount={data.skills.length}
						allContextCheck={allContextCheck}
						drafting={data.drafting}
						weighing={Boolean(data.weighing)}
						busy={busy}
						error={error}
						materialCount={materialCount}
						readingCount={readingCount}
						onMaterialsChange={onMaterialsChange}
						onDraft={onDraft}
						onApprove={onApprove}
						onCompleteOnboarding={(takePlacement) => void onCompleteOnboarding(takePlacement)}
					/>
				) : (
					<div className="mx-auto max-w-5xl px-4 pb-[calc(3rem+var(--lh-safe-bottom))] pt-5 sm:px-6">
						{data.course.archived && (
							<div
								data-testid="course-archived-banner"
								className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/50 bg-card/80 px-4 py-3"
							>
								<div className="flex min-w-0 items-center gap-2.5 text-muted-foreground">
									<ArchiveIcon className="size-4 shrink-0" aria-hidden />
									<p className="font-prose text-sm">
										This course is archived. It&apos;s hidden from Today and the Knowledge Graph, while your learned skills stay saved.
									</p>
								</div>
								<button
									type="button"
									data-testid="course-unarchive-button"
									disabled={busy}
									onClick={async () => {
										try {
											const res = await fetch(`/api/courses/${courseId}`, {
												method: "PATCH",
												headers: { "Content-Type": "application/json" },
												body: JSON.stringify({ archived: false }),
											});
											if (res.ok) void refresh();
										} catch (err) {
											console.error("could not unarchive course:", err);
										}
									}}
									className={BTN_MD}
								>
									Unarchive
								</button>
							</div>
						)}
						<CourseBody
							data={data}
							busy={busy}
							error={error}
							onDraft={onDraft}
							onApprove={onApprove}
							onCancelRedraft={onCancelRedraft}
							onStart={(mode, skillId, pace) => void onStart(mode, skillId, pace)}
							onRetest={() => void onRetest()}
							onPracticeSet={(ids) => void onPracticeSet(ids)}
							onMaterials={onMaterialsChange}
							materialCount={materialCount}
							onChanged={() => void refresh()}
							activeTab={activeTab}
							onTabChange={setActiveTab}
							createNoteSignal={createNoteSignal}
						/>
					</div>
				)}
			</WeightEditContext.Provider>

			{/* Headless lecture-notes handler keeps ?notes=<id> deep links and Overview + New note working from any tab */}
			{activeTab !== "materials" && (
				<LectureNotesRow courseId={courseId} headless createSignal={createNoteSignal} />
			)}

			<CourseSettingsSheet
				open={settingsOpen}
				course={data.course}
				folders={folders}
				globalPace={globalPace}
				hasSkills={hasSkills}
				materialCount={materialCount}
				drafting={data.drafting}
				weighing={Boolean(data.weighing)}
				busy={busy}
				onClose={() => setSettingsOpen(false)}
				onChanged={() => void refresh()}
				onRedraft={() => {
					setActiveTab("overview");
					onDraft();
				}}
				onPlacement={() => void onStart("placement")}
				onDeleted={() => router.push("/")}
			/>
		</div>
	);
}
