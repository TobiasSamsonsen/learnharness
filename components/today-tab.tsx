"use client";

import Link from "next/link";
import { BookOpenIcon, CalendarIcon, CheckIcon, RotateCcwIcon } from "lucide-react";
import type { ContinueItem, TodayCourse, TodayOverview } from "@/src/core";
import { AskBox } from "@/components/ask-box";
import { priorityShort } from "@/components/course-labels";
import { DayGroup, DayRow, plural, reviewSub } from "@/components/day-rows";
import { RichLine, RichTitle } from "@/components/rich-text";
import { todayDoneCount, todayItemCount } from "@/components/today-section";
import type { DayActions } from "@/components/week-tab";

/**
 * TODAY, the first tab of the Schedule page (owner, 2026-12-22). One large Continue: the thing the learner is in the middle of, or the next
 * step when nothing is open. Then the rest of the day, the ask box for anything else, and what is coming.
 */

export const TODAY_CTA = "w-full sm:w-auto lh-press inline-flex h-14 shrink-0 items-center justify-center rounded-xxl bg-primary px-8 text-lg font-semibold text-primary-foreground hover:brightness-110 active:rounded-2xl disabled:pointer-events-none disabled:opacity-50";

/** What the big card says about an open session. Pure. */
export function waitingLine(waiting: "problem" | "question" | "lesson"): string {
	return waiting === "problem" ? "A problem is waiting. Your work is saved." : waiting === "question" ? "A question is waiting for you." : "Pick up the lesson where you left it.";
}

function ContinueCard({ item, busy, onReview, onLearn }: { item: ContinueItem; busy: boolean; onReview: (courseId: string) => void; onLearn: (courseId: string, skillId: string) => void }) {
	const kicker = item.kind === "session" ? (item.courseTitle ?? "Your session") : item.kind === "lesson" && item.track ? `${item.courseTitle}, ${item.track}` : item.courseTitle;
	const title = item.kind === "session" ? item.title : item.kind === "review" ? `Review ${plural(item.batch, "skill")}` : item.name;
	const line = item.kind === "session" ? waitingLine(item.waiting) : item.kind === "review"
		? (item.batch < item.due ? `${item.due} are due. This round takes ${item.batch}.` : "A short review keeps them from fading.")
		: "Your next lesson.";
	return (
		<section data-testid="today-continue" data-opens={item.kind === "session" ? `/chat/${item.chatId}` : item.kind === "review" ? `review:${item.courseId}` : `learn:${item.skillId}`} data-kind={item.kind} className="grid gap-5 rounded-xxl bg-primary-container p-6 text-on-primary-container sm:p-7">
			<div className="min-w-0">
				<p className="truncate text-base font-medium">{kicker}</p>
				<h2 className="mt-1 line-clamp-3 font-title text-[28px] leading-tight font-bold text-balance sm:text-3xl"><RichTitle>{title}</RichTitle></h2>
			</div>
			{item.kind === "session" && item.progress !== undefined && item.progress > 0 && (
				<div role="progressbar" aria-label="How far you got" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(item.progress * 100)} className="h-2.5 overflow-hidden rounded-full bg-black/25">
					<div className="lh-gauge h-full rounded-full bg-primary" style={{ width: `${Math.round(item.progress * 100)}%` }} />
				</div>
			)}
			<div className="flex flex-wrap items-center gap-x-5 gap-y-4">
				<p className="min-w-40 flex-1 text-base leading-snug">{line}</p>
				{item.kind === "session"
					? <Link href={`/chat/${item.chatId}`} data-testid="continue" className={TODAY_CTA}>Continue</Link>
					: item.kind === "review"
						? <button type="button" data-testid="continue" disabled={busy} onClick={() => onReview(item.courseId)} className={TODAY_CTA}>Start review</button>
						: <button type="button" data-testid="continue" disabled={busy} onClick={() => onLearn(item.courseId, item.skillId)} className={TODAY_CTA}>Start lesson</button>}
			</div>
		</section>
	);
}

/** Is this line the one the big card already offers? */
const onCard = (item: ContinueItem | null | undefined, c: TodayCourse, skillId?: string) =>
	item?.kind === "session" ? skillId !== undefined && item.courseId === c.courseId && item.lessonOn === skillId : item?.kind === "review" ? skillId === undefined && item.courseId === c.courseId : item?.kind === "lesson" ? item.skillId === skillId && item.courseId === c.courseId : false;

export function TodayTab({ overview, busy, onReview, onLearn, initialConfigured, ask }: DayActions & { overview: TodayOverview; initialConfigured: boolean; ask: boolean }) {
	const { courses, upcoming } = overview;
	const item = overview.continue ?? null;
	const count = todayItemCount(courses);
	const done = todayDoneCount(courses);
	const listed = new Set(courses.map((c) => c.courseId));
	const later = upcoming.filter((c) => !listed.has(c.courseId));
	const exams = [...courses, ...later].filter((c) => c.daysLeft !== undefined && c.daysLeft >= 0).sort((a, b) => a.daysLeft! - b.daysLeft!);
	const noCourses = overview.totalActive === 0;

	const open = courses.flatMap((c) => [
		...(c.reviewDue > 0 && !onCard(item, c)
			? [<DayRow key={`r-${c.courseId}`} testid="today-review" tone="review" icon={<RotateCcwIcon />} title={`Review ${plural(c.reviewBatch ?? c.reviewDue, "skill")}`} sub={reviewSub(c.title, c.reviewDue, c.reviewBatch)} disabled={busy} opens={`review:${c.courseId}`} onClick={() => onReview(c.courseId)} />]
			: []),
		...c.lessons.filter((l) => !onCard(item, c, l.skillId)).map((l) => (
			<DayRow key={`l-${c.courseId}-${l.skillId}`} testid="today-learn" tone="lesson" icon={<BookOpenIcon />} title={<RichLine>{l.name}</RichLine>} sub={["Lesson", c.title, c.activeTrack, l.weight !== 1 ? priorityShort(l.weight) : null].filter(Boolean).join(" · ")} disabled={busy} opens={`learn:${l.skillId}`} onClick={() => onLearn(c.courseId, l.skillId)} />
		)),
	]);
	const finished = courses.flatMap((c) => [
		...(c.reviewDue === 0 && c.reviewDoneToday ? [<DayRow key={`rd-${c.courseId}`} testid="today-review-done" tone="done" icon={<CheckIcon aria-label="Done" />} title="Review" sub={c.title} struck />] : []),
		...(c.doneLessons ?? []).map((l) => <DayRow key={`ld-${c.courseId}-${l.skillId}`} testid="today-learn-done" tone="done" icon={<CheckIcon aria-label="Done" />} title={<RichLine>{l.name}</RichLine>} sub={`Learned today · ${c.title}`} struck />),
	]);

	return (
		<div className="space-y-8" data-testid="today-page">
			{item && <ContinueCard item={item} busy={busy} onReview={onReview} onLearn={onLearn} />}

			{!noCourses && count === 0 && done === 0 && !item && (
				<section className="rounded-xxl bg-container-low p-7" data-testid="today-empty">
					<h2 className="text-xl font-semibold">Nothing due right now</h2>
					<p className="mt-1 text-base text-muted-foreground">You’re caught up. Open a course to learn ahead, or ask for something else below.</p>
				</section>
			)}

			{open.length > 0 && <DayGroup title={item ? "Rest of today" : "Today’s plan"}>{open}</DayGroup>}
			{finished.length > 0 && <DayGroup title="Done today">{finished}</DayGroup>}

			{ask && (
				<section>
					<h2 className="mb-2.5 px-1 text-base font-semibold">{noCourses ? "Or just ask" : "Something else"}</h2>
					<AskBox initialConfigured={initialConfigured} />
				</section>
			)}

			{(exams.length > 0 || later.length > 0) && (
				<DayGroup title="Coming up" testid="today-upcoming">
					{exams.map((c) => (
						<DayRow key={`e-${c.courseId}`} tone="plain" icon={<CalendarIcon />} title={`${c.title} exam`} sub={c.daysLeft === 0 ? "Today" : c.daysLeft === 1 ? "Tomorrow" : `In ${c.daysLeft} days${c.total ? `, ${c.known ?? 0} of ${c.total} skills known` : ""}`} href={`/course/${c.courseId}`} />
					))}
					{later.map((c) => c.nextSkill ? (
						<DayRow key={`a-${c.courseId}`} testid={`today-ahead-${c.courseId}`} tone="plain" icon={<BookOpenIcon />} title={<RichLine>{c.nextSkill.name}</RichLine>} sub={`Get ahead · ${c.title}${c.dueThisWeek > 0 ? ` · ${c.dueThisWeek} due this week` : ""}`} disabled={busy} opens={`learn:${c.nextSkill.skillId}`} onClick={() => onLearn(c.courseId, c.nextSkill!.skillId)} />
					) : (
						<DayRow key={`u-${c.courseId}`} testid={`today-upcoming-${c.courseId}`} tone="plain" icon={<BookOpenIcon />} title={c.title} sub={c.dueThisWeek > 0 ? `${c.dueThisWeek} due this week` : `${c.known} of ${c.total} skills known`} href={`/course/${c.courseId}`} />
					))}
				</DayGroup>
			)}
		</div>
	);
}
