"use client";

import { useState } from "react";
import Link from "next/link";
import { CalendarIcon, CheckIcon, ChevronRightIcon, FlagIcon } from "lucide-react";
import {
	dayOfMonth,
	examDateLabel,
	formatScheduleDayHeading,
	formatWeekRange,
	WEEKDAY_SHORT,
	type ForecastStatus,
	type ScheduleDay,
	type TodayOverview,
} from "@/src/core";
import { SidebarToggle } from "@/components/sidebar";
import { todayDoneCount, todayItemCount, useStartLearn, useStartReview, useTodayOverview } from "@/components/today-section";
import { priorityShort } from "@/components/course-labels";
import { RichLine } from "@/components/rich-text";
import { cn } from "@/lib/utils";

/**
 * /schedule study hub:
 *   - Segmented tabs: "Today" | "This week"
 *   - Today tab: daily summary strip + actionable course cards (with struck-through completions).
 *   - This week tab: Mon–Sun interactive 7-day strip, selected day detail (past completions,
 *     today live actions, future FSRS reviews & projected lessons with 1-click Get ahead),
 *     plus per-course weekly summary cards.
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

function forecastBadge(status: ForecastStatus | undefined): { label: string; className: string } | null {
	switch (status) {
		case "on-track":
			return { label: "On track", className: "border-success/40 bg-success/10 text-success" };
		case "behind":
			return { label: "Behind", className: "border-destructive/40 bg-destructive/10 text-destructive" };
		case "done":
			return { label: "All learned", className: "border-success/40 bg-success/10 text-success" };
		case "exam-today":
			return { label: "Exam today", className: "border-primary/40 bg-primary/10 text-primary" };
		default:
			return null;
	}
}

function relationLabel(relation: ScheduleDay["relation"]): string {
	if (relation === "past") return "Past";
	if (relation === "today") return "Today";
	return "Upcoming";
}

export function SchedulePage({
	initial,
	initialTab = "today",
	initialSelectedDate,
}: {
	initial: TodayOverview;
	initialTab?: "today" | "week";
	initialSelectedDate?: string;
}) {
	const overview = useTodayOverview(initial) ?? initial;
	const { courses, week } = overview;
	const { busy: reviewBusy, startReview } = useStartReview();
	const { busy: learnBusy, startLearn } = useStartLearn();
	const busy = reviewBusy || learnBusy;

	const [tab, setTab] = useState<"today" | "week">(initialTab);
	const [selectedDate, setSelectedDate] = useState<string>(initialSelectedDate ?? week?.todayDate ?? "");

	const count = todayItemCount(courses);
	const done = todayDoneCount(courses);
	const totalReviews = courses.reduce((sum, c) => sum + c.reviewDue, 0);
	const totalLessons = courses.reduce((sum, c) => sum + c.lessons.length, 0);

	const weekDays = week?.days ?? [];
	const weekCourses = week?.courses ?? [];
	const weekReviewsDue = weekDays.reduce((sum, d) => sum + d.reviewsDue, 0);
	const weekLessonsPlanned = weekDays.reduce((sum, d) => sum + d.lessonsPlanned, 0);
	const weekReviewsDone = weekDays.reduce((sum, d) => sum + d.reviewsDone, 0);
	const weekLessonsDone = weekDays.reduce((sum, d) => sum + d.lessonsDone, 0);
	const weekExamCount = weekDays.reduce((sum, d) => sum + d.exams.length, 0);
	const weekRemainingTotal = weekReviewsDue + weekLessonsPlanned;

	const activeDate =
		weekDays.find((d) => d.date === selectedDate)?.date ??
		week?.todayDate ??
		weekDays[0]?.date ??
		"";
	const selectedDay = weekDays.find((d) => d.date === activeDate) ?? null;

	return (
		<div className="relative h-dvh overflow-y-auto [scrollbar-gutter:stable] bg-background text-foreground">
			<header className="lh-drag sticky top-0 z-10 border-b border-border/45 bg-background/90 pb-2 pl-[var(--lh-safe-left)] pr-[var(--lh-safe-right)] pt-[calc(0.5rem+var(--lh-safe-top))] backdrop-blur">
				<div className="mx-auto flex min-h-[56px] max-w-5xl items-center gap-3 px-4 sm:px-6">
					<SidebarToggle />
					<h1 className="min-w-0 flex-1 font-title text-[26px] leading-tight sm:text-[30px]">Schedule</h1>
				</div>
			</header>

			<div className="mx-auto max-w-5xl space-y-5 px-4 pb-[calc(3rem+var(--lh-safe-bottom))] pt-5 sm:px-6">
				{/* Segmented Today | This week switcher */}
				<div
					role="tablist"
					aria-label="Schedule views"
					className="grid max-w-xs grid-cols-2 gap-1 rounded-xl border border-border/35 bg-card/70 p-1"
				>
					<button
						type="button"
						role="tab"
						aria-selected={tab === "today"}
						data-testid="schedule-tab-today"
						onClick={() => setTab("today")}
						className={cn(
							"lh-press flex min-h-8 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors [@media(pointer:coarse)]:min-h-9",
							tab === "today" ? "bg-accent text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
						)}
					>
						Today
						{count > 0 ? (
							<span className="rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium leading-none tabular-nums text-primary">
								{count}
							</span>
						) : done > 0 ? (
							<CheckIcon className="size-3 shrink-0 text-success" aria-hidden />
						) : null}
					</button>
					<button
						type="button"
						role="tab"
						aria-selected={tab === "week"}
						data-testid="schedule-tab-week"
						onClick={() => setTab("week")}
						className={cn(
							"lh-press flex min-h-8 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors [@media(pointer:coarse)]:min-h-9",
							tab === "week" ? "bg-accent text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
						)}
					>
						This week
						{weekRemainingTotal > 0 ? (
							<span className="text-[11px] font-normal tabular-nums text-muted-foreground/75">
								{weekRemainingTotal}
							</span>
						) : weekExamCount > 0 ? (
							<span className="size-1.5 rounded-full bg-primary" aria-hidden />
						) : null}
					</button>
				</div>

				{tab === "today" ? (
					<div role="tabpanel" aria-label="Today" className="space-y-5" data-testid="today-page">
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
									You&apos;re caught up for today. Check this week&apos;s schedule or open a course to get ahead.
								</p>
								<div className="mt-4 flex justify-center">
									<button type="button" className={BTN} onClick={() => setTab("week")}>
										View this week
									</button>
								</div>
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
					</div>
				) : (
					<div role="tabpanel" aria-label="This week" className="space-y-6" data-testid="schedule-week">
						{/* Weekly Summary Strip */}
						{week && (
							<section className="flex flex-wrap items-center gap-2" data-testid="week-summary">
								<span className="font-prose text-xs font-medium text-muted-foreground">
									{formatWeekRange(week.startDate, week.endDate)}
								</span>
								{(weekLessonsDone > 0 || weekReviewsDone > 0) && (
									<span className="inline-flex items-center gap-1 rounded-full border border-success/40 bg-success/10 px-2.5 py-1 text-xs tabular-nums text-success">
										<CheckIcon className="size-3" />
										{weekLessonsDone + weekReviewsDone} done this week
									</span>
								)}
								<span className="rounded-full border border-border/45 bg-card/80 px-2.5 py-1 text-xs tabular-nums text-foreground">
									{weekReviewsDue} review{weekReviewsDue === 1 ? "" : "s"} due
								</span>
								<span className="rounded-full border border-border/45 bg-card/80 px-2.5 py-1 text-xs tabular-nums text-foreground">
									{weekLessonsPlanned} lesson{weekLessonsPlanned === 1 ? "" : "s"} planned
								</span>
								{weekExamCount > 0 && (
									<span className="inline-flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-2.5 py-1 text-xs tabular-nums text-primary">
										<FlagIcon className="size-3" />
										{weekExamCount} exam{weekExamCount === 1 ? "" : "s"} this week
									</span>
								)}
							</section>
						)}

						{/* Interactive 7-day Mon–Sun Strip */}
						{weekDays.length > 0 && (
							<section className="space-y-4">
								<div className="grid grid-cols-7 gap-1 sm:gap-2" data-testid="week-strip">
									{weekDays.map((day) => {
										const isSelected = day.date === activeDate;
										const isToday = day.relation === "today";
										const dayDoneTotal = day.lessonsDone + day.reviewsDone;
										const dayTodoTotal = day.lessonsPlanned + day.reviewsDue;
										const hasExam = day.exams.length > 0;
										return (
											<button
												key={day.date}
												type="button"
												aria-pressed={isSelected}
												data-testid={`week-day-${day.date}`}
												onClick={() => setSelectedDate(day.date)}
												className={cn(
													"lh-press flex min-w-0 flex-col items-center gap-1 rounded-xl border px-1 py-2 text-center transition-colors sm:px-2 sm:py-2.5",
													isSelected
														? "border-primary bg-accent text-foreground shadow-xs"
														: isToday
															? "border-primary/45 bg-card/90 text-foreground hover:bg-accent/70"
															: "border-border/40 bg-card/60 text-muted-foreground hover:bg-accent/50 hover:text-foreground",
												)}
											>
												<span className="text-[11px] font-medium leading-none">
													{WEEKDAY_SHORT[day.weekday] ?? ""}
												</span>
												<span className={cn("text-sm font-semibold leading-tight tabular-nums", isSelected || isToday ? "text-foreground" : "")}>
													{dayOfMonth(day.date)}
												</span>
												<span className="flex h-4 items-center justify-center gap-0.5 text-[10px] leading-none tabular-nums">
													{hasExam && (
														<span className="size-1.5 shrink-0 rounded-full bg-primary" title="Exam" aria-label="Exam" />
													)}
													{day.relation === "past" ? (
														dayDoneTotal > 0 ? (
															<span className="inline-flex items-center gap-0.5 text-success">
																<CheckIcon className="size-2.5 shrink-0" />
																{dayDoneTotal}
															</span>
														) : (
															<span className="text-muted-foreground/50">–</span>
														)
													) : dayTodoTotal > 0 ? (
														<span className={cn(isToday ? "font-medium text-primary" : "text-muted-foreground")}>
															{dayTodoTotal}
														</span>
													) : dayDoneTotal > 0 ? (
														<CheckIcon className="size-3 shrink-0 text-success" aria-label="Done" />
													) : (
														<span className="text-muted-foreground/50">·</span>
													)}
												</span>
											</button>
										);
									})}
								</div>

								{/* Selected Day Detail */}
								{selectedDay && week && (
									<div className="space-y-3 rounded-2xl border border-border/45 bg-card/60 p-4 sm:p-5" data-testid="week-day-detail">
										<div className="flex flex-wrap items-center justify-between gap-2">
											<div className="flex flex-wrap items-center gap-2">
												<h2 className="font-prose text-base font-semibold text-foreground">
													{formatScheduleDayHeading(selectedDay.date, selectedDay.relation, week.todayDate)}
												</h2>
												<span className="rounded-full border border-border/50 bg-background/70 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
													{relationLabel(selectedDay.relation)}
												</span>
											</div>
											<div className="flex flex-wrap items-center gap-2 text-xs tabular-nums text-muted-foreground">
												{selectedDay.relation === "past" ? (
													<>
														{selectedDay.lessonsDone > 0 && <span>{selectedDay.lessonsDone} lesson{selectedDay.lessonsDone === 1 ? "" : "s"} done</span>}
														{selectedDay.reviewsDone > 0 && <span>{selectedDay.reviewsDone} review{selectedDay.reviewsDone === 1 ? "" : "s"} done</span>}
													</>
												) : (
													<>
														{selectedDay.reviewsDue > 0 && <span>{selectedDay.reviewsDue} review{selectedDay.reviewsDue === 1 ? "" : "s"} due</span>}
														{selectedDay.lessonsPlanned > 0 && <span>{selectedDay.lessonsPlanned} lesson{selectedDay.lessonsPlanned === 1 ? "" : "s"}</span>}
													</>
												)}
											</div>
										</div>

										{selectedDay.exams.length > 0 && (
											<div className="flex flex-wrap gap-2" data-testid="week-day-exams">
												{selectedDay.exams.map((exam) => (
													<Link
														key={exam.courseId}
														href={`/course/${exam.courseId}`}
														className="inline-flex items-center gap-1.5 rounded-xl border border-primary/40 bg-primary/10 px-3 py-1.5 text-xs font-medium text-primary hover:bg-primary/15"
													>
														<FlagIcon className="size-3.5 shrink-0" />
														<span>Exam: {exam.title}</span>
													</Link>
												))}
											</div>
										)}

										{selectedDay.courses.length === 0 ? (
											<p className="py-3 font-prose text-sm text-muted-foreground" data-testid="week-day-empty">
												{selectedDay.relation === "past"
													? "Nothing completed on this day."
													: selectedDay.relation === "today"
														? "You're caught up for today."
														: "Nothing scheduled for this day."}
											</p>
										) : (
											<div className="grid items-start gap-3 md:grid-cols-2">
												{selectedDay.courses.map((c) => (
													<div
														key={c.courseId}
														className="min-w-0 rounded-2xl border border-border/45 bg-card p-4"
														data-testid={`week-day-course-${c.courseId}`}
													>
														<div className="mb-2 flex items-center justify-between gap-2">
															<Link
																href={`/course/${c.courseId}`}
																className="inline-flex min-w-0 items-center gap-1 truncate font-prose text-sm font-semibold text-foreground hover:text-primary"
															>
																<span className="truncate">{c.title}</span>
																<ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground/70" aria-hidden />
															</Link>
															{c.isExamDay && (
																<span className="shrink-0 rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
																	Exam day
																</span>
															)}
														</div>

														<div className="divide-y divide-border/35">
															{selectedDay.relation === "past" && (
																<>
																	{c.reviewsDone > 0 && (
																		<div className="flex items-center justify-between gap-2 py-2 font-prose text-sm text-muted-foreground">
																			<span>{c.reviewsDone} review{c.reviewsDone === 1 ? "" : "s"} completed</span>
																			<CheckIcon className="size-3.5 shrink-0 text-success" aria-label="Done" />
																		</div>
																	)}
																	{c.doneLessons.map((l) => (
																		<div key={l.skillId} className="flex items-center justify-between gap-2 py-2 font-prose text-sm text-muted-foreground">
																			<span className="min-w-0 truncate">
																				<RichLine>{l.name}</RichLine>
																			</span>
																			<CheckIcon className="size-3.5 shrink-0 text-success" aria-label="Done" />
																		</div>
																	))}
																</>
															)}

															{selectedDay.relation === "today" && (
																<>
																	{c.reviewsDue > 0 && (
																		<div className="flex items-center justify-between gap-3 py-2 text-sm">
																			<span className="flex items-center gap-2 font-prose">
																				<span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: "var(--lh-due)" }} />
																				<span>
																					{c.reviewBatch !== undefined && c.reviewBatch < c.reviewsDue
																						? `Review · ${c.reviewBatch} of ${c.reviewsDue}`
																						: `Review · ${c.reviewsDue}`}
																				</span>
																			</span>
																			<button type="button" className={BTN_PRIMARY} disabled={busy} onClick={() => void startReview(c.courseId)}>
																				Start
																			</button>
																		</div>
																	)}
																	{c.lessons.map((l) => (
																		<div key={l.skillId} className="flex items-center justify-between gap-3 py-2 text-sm">
																			<div className="min-w-0 flex-1 space-y-0.5">
																				<span className="block truncate font-prose text-sm text-foreground">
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
																	{c.reviewsDue === 0 && c.reviewDoneToday && (
																		<div className="flex items-center justify-between gap-2 py-2 font-prose text-sm text-muted-foreground">
																			<span className="line-through">Review</span>
																			<CheckIcon className="size-3.5 shrink-0 text-success" aria-label="Done" />
																		</div>
																	)}
																	{c.doneLessons.map((l) => (
																		<div key={l.skillId} className="flex items-center justify-between gap-2 py-2 font-prose text-sm text-muted-foreground">
																			<span className="min-w-0 truncate line-through">
																				<RichLine>{l.name}</RichLine>
																			</span>
																			<CheckIcon className="size-3.5 shrink-0 text-success" aria-label="Done" />
																		</div>
																	))}
																</>
															)}

															{selectedDay.relation === "future" && (
																<>
																	{c.reviewsDue > 0 && (
																		<div className="flex items-center justify-between gap-2 py-2 font-prose text-sm text-foreground">
																			<span className="flex items-center gap-2">
																				<span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: "var(--lh-due)" }} />
																				<span>{c.reviewsDue} review{c.reviewsDue === 1 ? "" : "s"} due</span>
																			</span>
																		</div>
																	)}
																	{c.lessons.map((l) => (
																		<div key={l.skillId} className="flex items-center justify-between gap-3 py-2 text-sm">
																			<div className="min-w-0 flex-1 space-y-0.5">
																				<span className="block truncate font-prose text-sm text-foreground">
																					<RichLine>{l.name}</RichLine>
																				</span>
																				{l.weight !== 1 && (
																					<span className={cn("inline-flex rounded-full border px-2 py-0.5 text-[10px] leading-none", l.weight === 3 ? "border-primary/40 bg-primary/10 text-primary" : "border-border/50 text-muted-foreground")}>
																						{priorityShort(l.weight)}
																					</span>
																				)}
																			</div>
																			<button
																				type="button"
																				className={cn(BTN, "h-8 px-3")}
																				disabled={busy}
																				data-testid={`week-day-ahead-${c.courseId}-${l.skillId}`}
																				onClick={() => void startLearn(c.courseId, l.skillId)}
																			>
																				Get ahead
																			</button>
																		</div>
																	))}
																</>
															)}
														</div>
													</div>
												))}
											</div>
										)}
									</div>
								)}
							</section>
						)}

						{/* Per-Course Weekly Summary */}
						{weekCourses.length > 0 && (
							<section className="space-y-3" data-testid="week-courses">
								<h2 className="text-sm font-medium text-muted-foreground">Courses this week</h2>
								<div className="grid gap-3 md:grid-cols-2">
									{weekCourses.map((c) => {
										const days = examDaysLine(c.daysLeft);
										const badge = forecastBadge(c.forecastStatus);
										return (
											<div
												key={c.courseId}
												className="flex flex-col gap-3 rounded-2xl border border-border/45 bg-card/85 p-4"
												data-testid={`week-course-${c.courseId}`}
											>
												<div className="flex items-start justify-between gap-2">
													<div className="min-w-0 flex-1">
														<Link
															href={`/course/${c.courseId}`}
															className="inline-flex max-w-full items-center gap-1 font-prose text-sm font-semibold text-foreground hover:text-primary"
														>
															<span className="truncate">{c.title}</span>
															<ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground/70" aria-hidden />
														</Link>
														<div className="mt-1 flex flex-wrap items-center gap-1.5 font-prose text-xs text-muted-foreground">
															<span className="font-mono tabular-nums">{c.known}/{c.total} known</span>
															{c.examThisWeek ? (
																<span className="inline-flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-[10px] leading-none text-primary">
																	<FlagIcon className="size-2.5" />
																	Exam {examDateLabel(c.examThisWeek)}
																</span>
															) : days ? (
																<span>{days}</span>
															) : null}
															{badge && (
																<span className={cn("rounded-full border px-2 py-0.5 text-[10px] leading-none", badge.className)}>
																	{badge.label}
																</span>
															)}
														</div>
													</div>
													<span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">{c.progress}%</span>
												</div>

												<span className="block h-1.5 w-full overflow-hidden rounded-full bg-border/45" aria-hidden>
													<span className="block h-full rounded-full bg-primary/80" style={{ width: `${Math.min(100, Math.max(0, c.progress))}%` }} />
												</span>

												<div className="flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums text-muted-foreground">
													<span className="rounded-full border border-border/45 bg-background/60 px-2 py-0.5">
														{c.lessonsDoneWeek > 0
															? `${c.lessonsDoneWeek} done · ${c.lessonsPlannedWeek} planned`
															: `${c.lessonsPlannedWeek} lesson${c.lessonsPlannedWeek === 1 ? "" : "s"} planned`}
													</span>
													<span className="rounded-full border border-border/45 bg-background/60 px-2 py-0.5">
														{c.reviewsDoneWeek > 0
															? `${c.reviewsDoneWeek} reviewed · ${c.reviewsDueWeek} due`
															: `${c.reviewsDueWeek} review${c.reviewsDueWeek === 1 ? "" : "s"} due`}
													</span>
													{c.dailyPace > 0 && (
														<span className="rounded-full border border-border/45 bg-background/60 px-2 py-0.5">
															{c.dailyPace}/day
														</span>
													)}
												</div>

												<div className="flex flex-wrap items-center justify-between gap-2">
													<Link href={`/course/${c.courseId}`} className="font-prose text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
														Open course
													</Link>
													{c.nextSkill && (
														<button
															type="button"
															disabled={busy}
															data-testid={`week-ahead-${c.courseId}`}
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
				)}
			</div>
		</div>
	);
}
