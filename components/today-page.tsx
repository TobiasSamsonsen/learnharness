"use client";

import Link from "next/link";
import { CalendarIcon, CheckIcon, ChevronRightIcon } from "lucide-react";
import type { TodayOverview } from "@/src/core";
import { SidebarToggle } from "@/components/sidebar";
import { todayDoneCount, todayItemCount, useStartLearn, useStartReview, useTodayOverview } from "@/components/today-section";
import { priorityShort } from "@/components/course-labels";
import { RichLine } from "@/components/rich-text";
import { cn } from "@/lib/utils";

/**
 * Upgraded /today daily study hub:
 *   - Clean daily summary header (total reviews due, lessons today, completed today).
 *   - Action cards matching the Course Overview Hero style, with 1-click Learn.
 *   - "Coming up this week" & active courses strip when today's queue is light or done.
 */

const BTN =
	"lh-press m3-target inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-full border border-border/60 bg-background/70 px-3.5 text-xs font-medium text-foreground hover:bg-accent disabled:pointer-events-none disabled:opacity-50";
const BTN_PRIMARY =
	"m3-button lh-press m3-target inline-flex shrink-0 items-center justify-center gap-1.5 bg-primary px-4 text-xs font-medium text-primary-foreground shadow-sm hover:bg-primary/90 disabled:pointer-events-none disabled:opacity-50";
const CARD = "min-w-0 rounded-2xl border border-border/45 bg-card p-5";

/** "15 days to the exam", "exam today", "exam passed", or nothing without a date. Pure. */
export function examDaysLine(daysLeft: number | undefined): string | null {
	if (daysLeft === undefined) return null;
	if (daysLeft < 0) return "exam passed";
	if (daysLeft === 0) return "exam today";
	return daysLeft === 1 ? "1 day to the exam" : `${daysLeft} days to the exam`;
}

/** Short mobile exam badge: "15d", "Today", "Passed". Pure. */
function examDaysShort(daysLeft: number | undefined): string | null {
	if (daysLeft === undefined) return null;
	if (daysLeft < 0) return "Passed";
	if (daysLeft === 0) return "Today";
	return `${daysLeft}d`;
}

export function TodayPage({ initial }: { initial: TodayOverview }) {
	const overview = useTodayOverview(initial) ?? initial;
	const { courses, upcoming } = overview;
	const { busy: reviewBusy, startReview } = useStartReview();
	const { busy: learnBusy, startLearn } = useStartLearn();
	const busy = reviewBusy || learnBusy;

	const count = todayItemCount(courses);
	const done = todayDoneCount(courses);
	const totalReviews = courses.reduce((sum, c) => sum + c.reviewDue, 0);
	const totalLessons = courses.reduce((sum, c) => sum + c.lessons.length, 0);
	const todayCourseIds = new Set(courses.map((c) => c.courseId));
	const caughtUp = upcoming.filter((c) => !todayCourseIds.has(c.courseId));

	return (
		<div className="relative h-dvh overflow-y-auto [scrollbar-gutter:stable] bg-background text-foreground">
			<header className="lh-drag sticky top-0 z-10 border-b border-border/45 bg-background/90 pb-2 pl-[var(--lh-safe-left)] pr-[var(--lh-safe-right)] pt-[calc(0.5rem+var(--lh-safe-top))] backdrop-blur">
				<div className="mx-auto flex min-h-[56px] max-w-5xl items-center gap-3 px-4 sm:px-6">
					<SidebarToggle />
					<h1 className="min-w-0 flex-1 font-title text-[26px] leading-tight sm:text-[30px]">Today</h1>
				</div>
			</header>

			<div className="mx-auto max-w-5xl space-y-5 px-4 pb-[calc(3rem+var(--lh-safe-bottom))] pt-5 sm:px-6" data-testid="today-page">
				{/* Daily Summary Strip */}
				<section className="flex flex-wrap items-center gap-2" data-testid="today-summary">
					<span className="font-prose text-xs font-medium text-muted-foreground">Today&apos;s plan</span>
					<span className="rounded-full border border-border/45 bg-card/80 px-2.5 py-1 text-xs tabular-nums text-foreground">
						{totalReviews === 0 ? "0 reviews due" : `${totalReviews} review${totalReviews === 1 ? "" : "s"} due`}
					</span>
					<span className="rounded-full border border-border/45 bg-card/80 px-2.5 py-1 text-xs tabular-nums text-foreground">
						{totalLessons === 0 ? "0 lessons" : `${totalLessons} lesson${totalLessons === 1 ? "" : "s"}`}
					</span>
					{done > 0 && (
						<span className="inline-flex items-center gap-1 rounded-full border border-success/40 bg-success/10 px-2.5 py-1 text-xs tabular-nums text-success">
							<CheckIcon className="size-3" />
							{done} done today
						</span>
					)}
				</section>

				{/* Actionable Courses for Today */}
				{count === 0 && done === 0 ? (
					<div className="rounded-2xl border border-border/45 bg-card/70 p-6 text-center" data-testid="today-empty">
						<p className="font-prose text-base font-medium text-foreground">Nothing due right now</p>
						<p className="mt-1 font-prose text-sm text-muted-foreground">
							{caughtUp.length > 0
								? "You're caught up for today. Check what's coming up this week below or open a course to get ahead."
								: "You're caught up for today. Open a course to practice or learn ahead."}
						</p>
					</div>
				) : (
					<div className="grid items-start gap-4 md:grid-cols-2">
						{courses.map((c) => {
							const days = examDaysLine(c.daysLeft);
							const passed = c.daysLeft !== undefined && c.daysLeft < 0;
							return (
								<section key={c.courseId} className={CARD} data-testid={`today-course-${c.courseId}`}>
									<div className="mb-3 space-y-2">
										<div className="flex items-start justify-between gap-3">
											<Link
												href={`/course/${c.courseId}`}
												className="inline-flex min-w-0 items-center gap-1 truncate font-prose text-lg font-semibold text-foreground hover:text-primary"
											>
												<span className="truncate">{c.title}</span>
												<ChevronRightIcon className="size-4 shrink-0 text-muted-foreground/70" aria-hidden />
											</Link>
											{days && (
												passed ? (
													<span className="shrink-0 font-prose text-xs text-muted-foreground">
														<span className="sm:hidden">{examDaysShort(c.daysLeft)}</span>
														<span className="hidden sm:inline">{days}</span>
													</span>
												) : (
													<span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border/50 bg-background/60 px-2.5 py-0.5 text-[11px] text-muted-foreground">
														<CalendarIcon className="size-3" />
														<span className="sm:hidden">{examDaysShort(c.daysLeft)}</span>
														<span className="hidden sm:inline">{days}</span>
													</span>
												)
											)}
										</div>
										{c.progress !== undefined && (
											<div className="flex items-center gap-2.5">
												<span className="h-1.5 flex-1 overflow-hidden rounded-full bg-border/45" aria-hidden>
													<span className="block h-full rounded-full bg-primary/80" style={{ width: `${Math.min(100, Math.max(0, c.progress))}%` }} />
												</span>
												<span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">{c.progress}%</span>
											</div>
										)}
									</div>

									<div className="divide-y divide-border/35">
										{c.reviewDue > 0 && (
											<div className="flex items-center justify-between gap-3 py-2.5 text-sm" data-testid="today-review">
												<span className="flex items-center gap-2 font-prose">
													<span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: "var(--lh-due)" }} />
													<span>{c.reviewBatch < c.reviewDue ? `Review · ${c.reviewBatch} of ${c.reviewDue}` : `Review · ${c.reviewDue}`}</span>
												</span>
												<button type="button" className={BTN_PRIMARY} disabled={busy} onClick={() => void startReview(c.courseId)}>
													Start
												</button>
											</div>
										)}
										{c.activeTrack && c.lessons.length > 0 && (
											<div className="pt-2 font-prose text-[11px] text-muted-foreground" data-testid="today-active-track">
												My path · {c.activeTrack}
											</div>
										)}
										{c.lessons.map((l) => (
											<div key={l.skillId} className="flex items-center justify-between gap-3 py-2.5 text-sm" data-testid="today-learn">
												<div className="min-w-0 flex-1 space-y-0.5">
													<span className="block truncate font-prose text-[15px] text-foreground">
														<RichLine>{l.name}</RichLine>
													</span>
													{l.weight !== 1 && (
														<span className={cn("inline-flex rounded-full border px-2 py-0.5 text-[10px] leading-none", l.weight === 3 ? "border-primary/40 bg-primary/10 text-primary" : "border-border/50 text-muted-foreground")}>
															{priorityShort(l.weight)}
														</span>
													)}
												</div>
												<button type="button" className={BTN} disabled={busy} onClick={() => void startLearn(c.courseId, l.skillId)}>
													Learn
												</button>
											</div>
										))}
										{c.reviewDue === 0 && c.reviewDoneToday && (
											<div className="flex items-center justify-between gap-2 py-2 font-prose text-sm text-muted-foreground" data-testid="today-review-done">
												<span className="line-through">Review</span>
												<CheckIcon className="size-3.5 shrink-0 text-success" aria-label="Done" />
											</div>
										)}
										{(c.doneLessons ?? []).map((l) => (
											<div key={l.skillId} className="flex items-center justify-between gap-2 py-2 font-prose text-sm text-muted-foreground" data-testid="today-learn-done">
												<span className="min-w-0 truncate line-through">
													<RichLine>{l.name}</RichLine>
												</span>
												<CheckIcon className="size-3.5 shrink-0 text-success" aria-label="Done" />
											</div>
										))}
									</div>
								</section>
							);
						})}
					</div>
				)}

				{/* Coming up this week (caught-up active courses only — no duplicates of Today cards) */}
				{caughtUp.length > 0 && (
					<section className="space-y-3" data-testid="today-upcoming">
						<h2 className="text-sm font-medium text-muted-foreground">
							Coming up this week
						</h2>
						<div className="grid gap-3 md:grid-cols-2">
							{caughtUp.map((c) => {
								const days = examDaysLine(c.daysLeft);
								return (
									<div key={c.courseId} className="flex flex-col gap-3 rounded-2xl border border-border/45 bg-card/85 p-4" data-testid={`today-upcoming-${c.courseId}`}>
										<div className="flex items-start justify-between gap-2">
											<div className="min-w-0 flex-1">
												<Link href={`/course/${c.courseId}`} className="block truncate font-prose text-sm font-semibold text-foreground hover:text-primary">
													{c.title}
												</Link>
												<div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 font-prose text-xs text-muted-foreground">
													<span className="font-mono tabular-nums">{c.known}/{c.total} known</span>
													{c.dueThisWeek > 0 && (
														<span className="rounded-full border border-border/50 bg-background/60 px-2 py-0.5 text-[10px] leading-none text-foreground">
															{c.dueThisWeek} due this week
														</span>
													)}
													{days && <span>{days}</span>}
												</div>
											</div>
											<span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">{c.progress}%</span>
										</div>

										<span className="block h-1.5 w-full overflow-hidden rounded-full bg-border/45" aria-hidden>
											<span className="block h-full rounded-full bg-primary/80" style={{ width: `${Math.min(100, Math.max(0, c.progress))}%` }} />
										</span>

										<div className="flex flex-wrap items-center justify-between gap-2">
											<Link href={`/course/${c.courseId}`} className="font-prose text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
												Open course
											</Link>
											{c.nextSkill && (
												<button
													type="button"
													disabled={busy}
													data-testid={`today-ahead-${c.courseId}`}
													onClick={() => void startLearn(c.courseId, c.nextSkill!.skillId)}
													className={cn(BTN, "h-8 max-w-full px-3")}
												>
													<span className="inline-flex min-w-0 max-w-full items-center gap-1 font-prose">
														<span className="shrink-0">Get ahead:</span>
														<RichLine className="min-w-0 truncate">{c.nextSkill.name}</RichLine>
													</span>
												</button>
											)}
										</div>
									</div>
								);
							})}
						</div>
					</section>
				)}
			</div>
		</div>
	);
}
