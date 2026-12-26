"use client";

import { useState } from "react";
import Link from "next/link";
import { BookOpenIcon, CalendarClockIcon, CheckIcon, ChevronRightIcon, FileTextIcon, FlagIcon, NotebookPenIcon, RotateCcwIcon, ShuffleIcon } from "lucide-react";
import { dayOfMonth, examDateLabel, formatScheduleDayHeading, minutesLabel, WEEKDAY_SHORT, type ForecastStatus, type ScheduleCourseWeek, type ScheduleDay, type ScheduleWeek } from "@/src/core";
import { priorityShort } from "@/components/course-labels";
import { DayGroup, DayRow, examDaysLine, plural, reviewSub } from "@/components/day-rows";
import { LazyRichLine as RichLine } from "@/components/rich-text-lazy";
import { clockOf, FINAL_TITLE, paperHref, timesLabel } from "@/components/study-start";
import { useFadeThrough } from "@/components/motion/slide";
import { cn } from "@/lib/utils";

/**
 * THIS WEEK on the Schedule page (PR #5, restyled; owner, 2026-12-22): seven days to pick from, the picked day's work as the
 * same rows as Today, then one card per course.
 */

export interface DayActions {
	busy: boolean;
	onReview: (courseId: string) => void;
	onLearn: (courseId: string, skillId: string) => void;
	/** Start mixed problems across the course. */
	onMixed?: (courseId: string, minutes?: number) => void;
}

/** Things to do on a day, counted as Today counts them: a course's reviews are one, each lesson is one. Pure. */
export const dayItemCount = (day: ScheduleDay) => day.courses.reduce((n, c) => n + (c.reviewsDue > 0 ? 1 : 0) + c.lessons.length + (c.final && !c.final.done ? 1 : 0) + (c.work?.length ?? 0), 0);

/** The reviews of a day: one a course, however many skills it covers. Pure. */
const reviewRounds = (day: ScheduleDay) => day.courses.filter((c) => c.reviewsDue > 0).length;

/** Things done on a day, counted the same way, and as the day lists them. Pure. */
export const dayDoneCount = (day: ScheduleDay) => day.courses.reduce((n, c) => n + ((day.relation === "today" ? c.reviewsDue === 0 && c.reviewDoneToday : c.reviewsDone > 0) ? 1 : 0) + c.doneLessons.length, 0);

/** What the whole week adds up to; `items` is counted as Today counts. Pure. */
export function weekTotals(week: ScheduleWeek | undefined): { items: number; reviews: number; lessons: number; done: number; exams: number } {
	const sum = (of: (d: ScheduleDay) => number) => (week?.days ?? []).reduce((n, d) => n + of(d), 0);
	return { items: sum(dayItemCount), reviews: sum(reviewRounds), lessons: sum((d) => d.lessonsPlanned), done: sum(dayDoneCount), exams: sum((d) => d.exams.length) };
}

/** "3 reviews due, 1 lesson, 2 done": what a day adds up to. Pure. */
export function dayLine(day: ScheduleDay): string {
	const done = dayDoneCount(day), reviews = reviewRounds(day);
	return [
		day.exams.length > 0 && plural(day.exams.length, "exam"),
		reviews > 0 && `${plural(reviews, "review")} due`,
		day.lessonsPlanned > 0 && plural(day.lessonsPlanned, "lesson"),
		done > 0 && `${done} done`,
	].filter(Boolean).join(", ");
}

const FORECAST: Partial<Record<ForecastStatus, { label: string; className: string }>> = {
	"on-track": { label: "On track", className: "bg-success-container text-on-success-container" },
	behind: { label: "Behind", className: "bg-error-container text-on-error-container" },
	done: { label: "All learned", className: "bg-success-container text-on-success-container" },
	"exam-today": { label: "Exam today", className: "bg-primary-container text-on-primary-container" },
};

function DayButton({ day, picked, todayDate, onPick }: { day: ScheduleDay; picked: boolean; todayDate: string; onPick: () => void }) {
	const today = day.relation === "today";
	const todo = dayItemCount(day);
	const done = dayDoneCount(day);
	return (
		<button
			type="button"
			aria-pressed={picked}
			aria-label={[formatScheduleDayHeading(day.date, day.relation, todayDate), dayLine(day)].filter(Boolean).join(", ")}
			data-testid={`week-day-${day.date}`}
			onClick={onPick}
			className={cn(
				"lh-press grid min-w-0 content-start justify-items-center gap-1 rounded-2xl px-0.5 py-3 transition-colors sm:py-3.5",
				picked ? "bg-primary-container text-on-primary-container" : "bg-container-low hover:bg-container",
			)}
		>
			<span className={cn("text-xs font-semibold", !picked && (today ? "text-primary" : "text-muted-foreground"))}>{WEEKDAY_SHORT[day.weekday]}</span>
			<span className={cn("text-xl leading-tight font-bold tabular-nums", !picked && today && "text-primary")}>{dayOfMonth(day.date)}</span>
			<span className={cn("flex h-4 items-center gap-0.5 text-xs font-semibold tabular-nums [&_svg]:size-3.5", !picked && "text-muted-foreground")}>
				{day.exams.length > 0 && <FlagIcon aria-hidden />}
				{todo > 0 ? todo : done > 0 ? <><CheckIcon className={cn(!picked && "text-success")} strokeWidth={3} aria-hidden />{day.relation === "past" && done}</> : null}
			</span>
		</button>
	);
}

/** The picked day's lines. Days behind us only tell; a planned lesson can be taken early. */
function dayRows(day: ScheduleDay, { busy, onReview, onLearn, onMixed }: DayActions) {
	const due = (day.deadlines ?? []).map((d) => <DayRow key={`d-${d.id}`} testid="week-day-deadline" tone="plain" icon={<CalendarClockIcon />} title={d.title} sub={`${d.courseTitle} · due ${day.relation === "today" ? "today" : "this day"}`} href={`/course/${d.courseId}`} />);
	const exams = day.exams.map((e) => <DayRow key={`e-${e.courseId}`} testid="week-day-exam" tone="plain" icon={<FlagIcon />} title={`${e.title} exam`} sub={day.relation === "today" ? "Today" : "Exam day"} href={`/course/${e.courseId}`} />);
	const open = day.courses.flatMap((c) => [
		...(c.reviewsDue > 0 ? [day.relation === "today"
			? <DayRow key={`r-${c.courseId}`} testid="week-day-review" tone="review" icon={<RotateCcwIcon />} title={`Review ${plural(c.reviewBatch ?? c.reviewsDue, "skill")}`} sub={reviewSub(c.title, c.reviewsDue, c.reviewBatch)} disabled={busy} opens={`review:${c.courseId}`} onClick={() => onReview(c.courseId)} />
			: <DayRow key={`r-${c.courseId}`} testid="week-day-review" tone="review" icon={<RotateCcwIcon />} title={`${plural(c.reviewsDue, "skill")} to review`} sub={c.title} />] : []),
		...c.lessons.map((l) => (
			<DayRow key={`l-${c.courseId}-${l.skillId}`} testid={day.relation === "future" ? `week-day-ahead-${c.courseId}-${l.skillId}` : "week-day-learn"} tone="lesson" icon={<BookOpenIcon />} title={<RichLine>{l.name}</RichLine>} sub={[day.relation === "future" ? "Get ahead" : "Lesson", c.title, l.weight !== 1 ? priorityShort(l.weight) : null].filter(Boolean).join(" · ")} disabled={busy} opens={`learn:${l.skillId}`} onClick={() => onLearn(c.courseId, l.skillId)} />
		)),
	]);
	const today = day.relation === "today";
	for (const c of day.courses) {
		const last = c.final;
		if (last && !last.done) {
			const sub = [c.title, last.minutes ? minutesLabel(last.minutes) : null].filter(Boolean).join(" · ");
			open.push(last.kind === "paper"
				? <DayRow key={`p-${c.courseId}`} testid="week-day-paper" tone="lesson" icon={<FileTextIcon />} title={last.paper?.title ?? FINAL_TITLE.paper} sub={`Old paper · ${sub}`} {...(last.paper ? { href: paperHref(c.courseId, last.paper.id, last.minutes) } : {})} />
				: <DayRow key={`m-${c.courseId}`} testid="week-day-mixed" tone="lesson" icon={<ShuffleIcon />} title={FINAL_TITLE[last.kind]} sub={sub} disabled={busy} {...(today && onMixed ? { onClick: () => onMixed(c.courseId, last.minutes) } : {})} />);
		}
		for (const w of c.work ?? []) open.push(<DayRow key={`w-${w.id}`} testid="week-day-work" tone="plain" icon={<NotebookPenIcon />} title={w.title} sub={`${c.title} · ${minutesLabel(w.minutes)} · due ${examDateLabel(w.due)}`} href={`/course/${c.courseId}`} />);
	}
	const done = day.courses.flatMap((c) => [
		...(today
			? (c.reviewsDue === 0 && c.reviewDoneToday ? [<DayRow key={`rd-${c.courseId}`} testid="week-day-done" tone="done" icon={<CheckIcon aria-label="Done" />} title="Review" sub={c.title} struck />] : [])
			: c.reviewsDone > 0 ? [<DayRow key={`rd-${c.courseId}`} testid="week-day-done" tone="done" icon={<CheckIcon aria-label="Done" />} title={`${plural(c.reviewsDone, "skill")} reviewed`} sub={c.title} />] : []),
		...c.doneLessons.map((l) => <DayRow key={`ld-${c.courseId}-${l.skillId}`} testid="week-day-done" tone="done" icon={<CheckIcon aria-label="Done" />} title={<RichLine>{l.name}</RichLine>} sub={`Learned · ${c.title}`} struck={today} />),
	]);
	return [...exams, ...due, ...open, ...done];
}

/** What a day off or a longer day may be set to. */
const DAY_LENGTHS = [0, 15, 30, 45, 60, 90, 120, 180, 240, 300, 360];

/** The day's study time, when it fits, and what the calendar holds. */
function StudyDay({ day }: { day: ScheduleDay }) {
	const s = day.study;
	const [saving, setSaving] = useState(false);
	if (!s) return null;
	const past = day.relation === "past";
	const set = async (minutes: number) => {
		setSaving(true);
		try {
			await fetch("/api/study", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ date: day.date, minutes }) });
		} finally {
			setSaving(false);
		}
	};
	const busy = s.events.filter((e) => !e.allDay);
	return (
		<section data-testid="week-day-study" className="mb-3 grid gap-3 rounded-[24px] bg-container-low p-5">
			<div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
				<p className="text-base font-semibold" suppressHydrationWarning>
					{past ? `${minutesLabel(s.done)} studied${s.wished > 0 ? ` of ${minutesLabel(s.wished)}` : ""}`
						: s.wished === 0 ? "A day off"
						: s.times.length > 0 ? `${minutesLabel(s.minutes)}, ${timesLabel(s.times)}`
						: day.relation === "today" && s.done >= s.wished ? `${minutesLabel(s.done)} studied, done for today`
						: "No room in your calendar"}
				</p>
				{!past && (
					<label className="flex items-center gap-2 text-sm text-muted-foreground">
						Study
						<select aria-label="Study time this day" data-testid="week-day-minutes" disabled={saving} value={s.wished} onChange={(e) => void set(Number(e.target.value))} className="h-10 rounded-xl bg-container-high px-3 text-sm font-semibold text-foreground outline-none focus-visible:ring-2 focus-visible:ring-primary">
							{[...new Set([...DAY_LENGTHS, s.wished])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>{m === 0 ? "Day off" : minutesLabel(m)}</option>)}
						</select>
					</label>
				)}
			</div>
			{!past && s.wished > 0 && s.times.length > 0 && s.minutes < s.wished - s.done - 4 && <p className="text-sm text-muted-foreground">Your calendar leaves {minutesLabel(s.minutes)} of the {minutesLabel(s.wished)} you wanted.</p>}
			{s.events.length > 0 && (
				<details className="text-sm">
					<summary className="lh-touch flex cursor-pointer items-center font-medium text-muted-foreground">In your calendar: {busy.length > 0 ? plural(busy.length, "event") : s.events[0]!.title}</summary>
					<ul className="mt-1 space-y-1">
						{s.events.map((e, i) => <li key={i} className="flex gap-3" suppressHydrationWarning><span className="w-24 shrink-0 text-muted-foreground tabular-nums">{e.allDay ? "All day" : `${clockOf(e.start)}–${clockOf(e.end)}`}</span><span className="min-w-0 truncate">{e.title}</span></li>)}
					</ul>
				</details>
			)}
		</section>
	);
}

function CourseCard({ c, wide, busy, onLearn }: { c: ScheduleCourseWeek; wide: boolean; busy: boolean; onLearn: DayActions["onLearn"] }) {
	const badge = c.forecastStatus && FORECAST[c.forecastStatus];
	const exam = c.examThisWeek ? `Exam ${examDateLabel(c.examThisWeek)}` : examDaysLine(c.daysLeft);
	const line = (planned: string, done: number) => (done > 0 ? `${planned}, ${done} done` : planned);
	return (
		<section data-testid={`week-course-${c.courseId}`} className={cn("flex min-w-0 flex-col gap-4 rounded-[24px] bg-container-low p-5", wide && "min-[700px]:col-span-2")}>
			<div className="flex items-start justify-between gap-3">
				<Link href={`/course/${c.courseId}`} className="m3-target relative inline-flex min-w-0 items-center gap-1 text-lg leading-snug font-semibold hover:text-primary">
					<span className="truncate">{c.title}</span>
					<ChevronRightIcon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
				</Link>
				{badge && <span className={cn("shrink-0 rounded-full px-3 py-1 text-xs font-semibold", badge.className)}>{badge.label}</span>}
			</div>
			<div>
				<div role="progressbar" aria-label={`${c.title}, skills known`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={c.progress} className="h-2.5 overflow-hidden rounded-full bg-container-highest">
					<div className="lh-gauge h-full rounded-full bg-primary" style={{ width: `${Math.min(100, Math.max(0, c.progress))}%` }} />
				</div>
				<p className="mt-2 flex justify-between gap-3 text-sm text-muted-foreground tabular-nums"><span>{c.known} of {c.total} skills known</span><span>{c.progress}%</span></p>
			</div>
			<ul className="space-y-1 text-[15px] leading-snug">
				{exam && <li className={cn(c.examThisWeek && "font-semibold")}>{exam.charAt(0).toUpperCase() + exam.slice(1)}</li>}
				<li>{line(`${plural(c.lessonsPlannedWeek, "lesson")} planned`, c.lessonsDoneWeek)}</li>
				<li>{line(`${plural(c.reviewsDueWeek, "skill")} to review`, c.reviewsDoneWeek)}</li>
				{c.dailyPace > 0 && <li>Pace: {plural(c.dailyPace, "lesson")} a day</li>}
			</ul>
			{c.nextSkill && (
				<button
					type="button"
					disabled={busy}
					data-testid={`week-ahead-${c.courseId}`}
					onClick={() => onLearn(c.courseId, c.nextSkill!.skillId)}
					className="lh-press mt-auto flex min-h-14 w-full min-w-0 items-center gap-3 rounded-2xl bg-container-high px-4 py-2 text-left hover:bg-container-highest disabled:opacity-60"
				>
					<span className="min-w-0 flex-1">
						<span className="block text-sm text-muted-foreground">Get ahead</span>
						<RichLine className="block truncate text-base font-semibold">{c.nextSkill.name}</RichLine>
					</span>
					<ChevronRightIcon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
				</button>
			)}
		</section>
	);
}

const EMPTY: Record<ScheduleDay["relation"], string> = { past: "Nothing done on this day.", today: "You’re caught up for today.", future: "Nothing planned for this day." };

export function WeekTab({ week, initialDate, ...actions }: DayActions & { week: ScheduleWeek; initialDate?: string }) {
	// null follows today, also past midnight
	const [picked, setPicked] = useState<string | null>(initialDate ?? null);
	const day = week.days.find((d) => d.date === picked) ?? week.days.find((d) => d.date === week.todayDate) ?? week.days[0];
	const [shownDate, box] = useFadeThrough(day?.date);
	const shown = week.days.find((d) => d.date === shownDate) ?? day;
	const rows = shown ? dayRows(shown, actions) : [];
	return (
		<div className="space-y-8" data-testid="schedule-week">
			<div role="group" aria-label="Days" className="grid grid-cols-7 gap-1 sm:gap-2" data-testid="week-strip">
				{week.days.map((d) => <DayButton key={d.date} day={d} picked={d === day} todayDate={week.todayDate} onPick={() => setPicked(d.date)} />)}
			</div>
			{shown && (
				<div ref={box}>
					<StudyDay key={shown.date} day={shown} />
					<DayGroup title={formatScheduleDayHeading(shown.date, shown.relation, week.todayDate)} note={dayLine(shown)} testid="week-day-detail">
						{rows.length > 0 ? rows : <p className="bg-container-low px-5 py-6 text-base text-muted-foreground" data-testid="week-day-empty">{EMPTY[shown.relation]}</p>}
					</DayGroup>
				</div>
			)}
			{week.courses.length > 0 && (
				<section data-testid="week-courses">
					<h2 className="mb-2.5 px-1 text-base font-semibold">Courses this week</h2>
					<div className="grid gap-3 min-[700px]:grid-cols-2">
						{week.courses.map((c) => <CourseCard key={c.courseId} c={c} wide={week.courses.length === 1} busy={actions.busy} onLearn={actions.onLearn} />)}
					</div>
				</section>
			)}
		</div>
	);
}
