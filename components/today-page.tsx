"use client";

import { useRef, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookOpenIcon, CalendarIcon, CheckIcon, ChevronRightIcon, PlusIcon, RotateCcwIcon } from "lucide-react";
import type { ContinueItem, TodayCourse, TodayOverview } from "@/src/core";
import { AskBox } from "@/components/ask-box";
import { priorityShort } from "@/components/course-labels";
import { SurfaceRegion, usePageSurfaceBoundary } from "@/components/plugin-surfaces";
import { RichLine } from "@/components/rich-text";
import { RightPanelRegion } from "@/components/right-panel";
import { todayDoneCount, todayItemCount, useStartLearn, useStartReview, useTodayOverview } from "@/components/today-section";
import { cn } from "@/lib/utils";

/**
 * TODAY, the start screen (owner, 2026-12-22). One large Continue: the thing the learner is in the middle of, or the next
 * step when nothing is open. Then the rest of the day, the ask box for anything else, and what is coming.
 */

const CTA = "lh-press inline-flex h-14 shrink-0 items-center justify-center rounded-xxl bg-primary px-8 text-lg font-semibold text-primary-foreground hover:brightness-110 active:rounded-2xl disabled:pointer-events-none disabled:opacity-50";

/** "15 days to the exam", "exam today", "exam passed", or nothing without a date. Pure. */
export function examDaysLine(daysLeft: number | undefined): string | null {
	if (daysLeft === undefined) return null;
	if (daysLeft < 0) return "exam passed";
	if (daysLeft === 0) return "exam today";
	return daysLeft === 1 ? "1 day to the exam" : `${daysLeft} days to the exam`;
}

/** What the big card says about an open session. Pure. */
export function waitingLine(waiting: "problem" | "question" | "lesson"): string {
	return waiting === "problem" ? "A problem is waiting. Your work is saved." : waiting === "question" ? "A question is waiting for you." : "Pick up the lesson where you left it.";
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

function ContinueCard({ item, busy, onReview, onLearn }: { item: ContinueItem; busy: boolean; onReview: (courseId: string) => void; onLearn: (courseId: string, skillId: string) => void }) {
	const kicker = item.kind === "session" ? (item.courseTitle ?? "Your session") : item.kind === "lesson" && item.track ? `${item.courseTitle}, ${item.track}` : item.courseTitle;
	const title = item.kind === "session" ? item.title : item.kind === "review" ? `Review ${plural(item.due, "skill")}` : item.name;
	const line = item.kind === "session" ? waitingLine(item.waiting) : item.kind === "review"
		? (item.batch < item.due ? `${item.batch} in this round. A short review keeps them from fading.` : "A short review keeps them from fading.")
		: "Your next lesson.";
	return (
		<section data-testid="today-continue" data-kind={item.kind} className="grid gap-5 rounded-xxl bg-primary-container p-6 text-on-primary-container sm:p-7">
			<div className="min-w-0">
				<p className="truncate text-base font-medium">{kicker}</p>
				<h2 className="mt-1 line-clamp-3 font-title text-[28px] leading-tight font-bold text-balance sm:text-3xl"><RichLine className="[--font-prose:var(--font-title)]">{title}</RichLine></h2>
			</div>
			{item.kind === "session" && item.progress !== undefined && item.progress > 0 && (
				<div role="progressbar" aria-label="How far you got" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(item.progress * 100)} className="h-2.5 overflow-hidden rounded-full bg-black/25">
					<div className="h-full rounded-full bg-primary" style={{ width: `${Math.round(item.progress * 100)}%` }} />
				</div>
			)}
			<div className="flex flex-wrap items-center gap-x-5 gap-y-4">
				<p className="min-w-40 flex-1 text-base leading-snug">{line}</p>
				{item.kind === "session"
					? <Link href={`/chat/${item.chatId}`} data-testid="continue" className={CTA}>Continue</Link>
					: item.kind === "review"
						? <button type="button" data-testid="continue" disabled={busy} onClick={() => onReview(item.courseId)} className={CTA}>Start review</button>
						: <button type="button" data-testid="continue" disabled={busy} onClick={() => onLearn(item.courseId, item.skillId)} className={CTA}>Start lesson</button>}
			</div>
		</section>
	);
}

type Tone = "review" | "lesson" | "done" | "plain";
const TONE: Record<Tone, string> = {
	review: "bg-review-container text-on-review-container",
	lesson: "bg-primary-container text-on-primary-container",
	done: "bg-success-container text-on-success-container",
	plain: "bg-container-high text-foreground",
};

/** One line of the day: an icon, what it is, where it belongs. The whole row is the control. */
function DayRow({ tone, icon, title, sub, testid, onClick, href, disabled, struck }: { tone: Tone; icon: ReactNode; title: ReactNode; sub: ReactNode; testid?: string; onClick?: () => void; href?: string; disabled?: boolean; struck?: boolean }) {
	const inner = (
		<>
			<span className={cn("grid size-11 shrink-0 place-items-center rounded-[14px] [&_svg]:size-[22px]", TONE[tone])}>{icon}</span>
			<span className="min-w-0 flex-1">
				<span className={cn("block truncate text-[17px] leading-snug font-semibold", struck && "font-medium text-muted-foreground line-through decoration-muted-foreground/60")}>{title}</span>
				<span className="block truncate text-sm text-muted-foreground">{sub}</span>
			</span>
			{(onClick || href) && <ChevronRightIcon className="size-5 shrink-0 text-muted-foreground" aria-hidden />}
		</>
	);
	const cls = "flex min-h-[72px] w-full items-center gap-4 rounded-md bg-container-low px-4 py-3 text-left";
	if (href) return <Link href={href} data-testid={testid} className={cn(cls, "transition-colors hover:bg-container")}>{inner}</Link>;
	if (onClick) return <button type="button" disabled={disabled} onClick={onClick} data-testid={testid} className={cn(cls, "transition-colors hover:bg-container disabled:opacity-60")}>{inner}</button>;
	return <div data-testid={testid} className={cls}>{inner}</div>;
}

function Group({ title, children, testid }: { title: string; children: ReactNode; testid?: string }) {
	return (
		<section data-testid={testid}>
			<h2 className="mb-2.5 px-1 text-base font-semibold">{title}</h2>
			<div className="grid gap-[3px] overflow-hidden rounded-[24px]">{children}</div>
		</section>
	);
}

/** Is this line the one the big card already offers? */
const onCard = (item: ContinueItem | null | undefined, c: TodayCourse, skillId?: string) =>
	item?.kind === "session" ? skillId !== undefined && item.courseId === c.courseId && item.lessonOn === skillId : item?.kind === "review" ? skillId === undefined && item.courseId === c.courseId : item?.kind === "lesson" ? item.skillId === skillId && item.courseId === c.courseId : false;

export function TodayPage({ initial, initialConfigured = true, ask = false }: { initial: TodayOverview; initialConfigured?: boolean; /** The route shows the ask box; a bare render (tests) does not mount the composer. */ ask?: boolean }) {
	const overview = useTodayOverview(initial) ?? initial;
	const { courses, upcoming } = overview;
	const item = overview.continue ?? null;
	const { busy: reviewBusy, startReview } = useStartReview();
	const { busy: learnBusy, startLearn } = useStartLearn();
	const busy = reviewBusy || learnBusy;
	const count = todayItemCount(courses);
	const done = todayDoneCount(courses);
	const listed = new Set(courses.map((c) => c.courseId));
	const later = upcoming.filter((c) => !listed.has(c.courseId));
	const exams = [...courses, ...later].filter((c) => c.daysLeft !== undefined && c.daysLeft >= 0).sort((a, b) => a.daysLeft! - b.daysLeft!);
	const noCourses = overview.totalActive === 0;

	const open = courses.flatMap((c) => [
		...(c.reviewDue > 0 && !onCard(item, c)
			? [<DayRow key={`r-${c.courseId}`} testid="today-review" tone="review" icon={<RotateCcwIcon />} title={`Review ${plural(c.reviewDue, "skill")}`} sub={c.title} disabled={busy} onClick={() => void startReview(c.courseId)} />]
			: []),
		...c.lessons.filter((l) => !onCard(item, c, l.skillId)).map((l) => (
			<DayRow key={`l-${c.courseId}-${l.skillId}`} testid="today-learn" tone="lesson" icon={<BookOpenIcon />} title={<RichLine>{l.name}</RichLine>} sub={["Lesson", c.title, c.activeTrack, l.weight !== 1 ? priorityShort(l.weight) : null].filter(Boolean).join(" · ")} disabled={busy} onClick={() => void startLearn(c.courseId, l.skillId)} />
		)),
	]);
	const finished = courses.flatMap((c) => [
		...(c.reviewDue === 0 && c.reviewDoneToday ? [<DayRow key={`rd-${c.courseId}`} testid="today-review-done" tone="done" icon={<CheckIcon aria-label="Done" />} title="Review" sub={c.title} struck />] : []),
		...(c.doneLessons ?? []).map((l) => <DayRow key={`ld-${c.courseId}-${l.skillId}`} testid="today-learn-done" tone="done" icon={<CheckIcon aria-label="Done" />} title={<RichLine>{l.name}</RichLine>} sub={`Learned today · ${c.title}`} struck />),
	]);

	return (
		<div className="mx-auto max-w-[720px] space-y-8 px-4 pt-[calc(1.25rem+var(--lh-safe-top))] pb-[calc(2.5rem+var(--lh-safe-bottom))] [--lh-prose-size:1em] min-[700px]:px-8 min-[700px]:pt-9" data-testid="today-page">
			<header>
				<h1 className="font-title text-3xl leading-tight font-bold">Today</h1>
				<p className="mt-1 text-base text-muted-foreground" suppressHydrationWarning>
					{new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}
					{done > 0 && `, ${done} done`}
				</p>
			</header>

			{item && <ContinueCard item={item} busy={busy} onReview={(id) => void startReview(id)} onLearn={(id, skill) => void startLearn(id, skill)} />}

			{noCourses && !item && (
				<section data-testid="today-first-course" className="grid justify-items-start gap-5 rounded-xxl bg-primary-container p-6 text-on-primary-container sm:p-7">
					<div>
						<h2 className="font-title text-[28px] leading-tight font-bold sm:text-3xl">Make your first course</h2>
						<p className="mt-2 max-w-[52ch] text-base leading-snug">Add your slides, a syllabus or old exams. You get a path of skills, short lessons, and reviews at the right time.</p>
					</div>
					<Link href="/course/new" className={cn(CTA, "gap-2")}><PlusIcon className="size-5" aria-hidden />New course</Link>
				</section>
			)}

			{!noCourses && count === 0 && done === 0 && !item && (
				<section className="rounded-xxl bg-container-low p-7" data-testid="today-empty">
					<h2 className="text-xl font-semibold">Nothing due right now</h2>
					<p className="mt-1 text-base text-muted-foreground">You’re caught up. Open a course to learn ahead, or ask for something else below.</p>
				</section>
			)}

			{open.length > 0 && <Group title={item ? "Rest of today" : "Today’s plan"}>{open}</Group>}
			{finished.length > 0 && <Group title="Done today">{finished}</Group>}

			{ask && (
				<section>
					<h2 className="mb-2.5 px-1 text-base font-semibold">{noCourses ? "Or just ask" : "Something else"}</h2>
					<AskBox initialConfigured={initialConfigured} />
				</section>
			)}

			{(exams.length > 0 || later.length > 0) && (
				<Group title="Coming up" testid="today-upcoming">
					{exams.map((c) => (
						<DayRow key={`e-${c.courseId}`} tone="plain" icon={<CalendarIcon />} title={`${c.title} exam`} sub={c.daysLeft === 0 ? "Today" : c.daysLeft === 1 ? "Tomorrow" : `In ${c.daysLeft} days${c.total ? `, ${c.known ?? 0} of ${c.total} skills known` : ""}`} href={`/course/${c.courseId}`} />
					))}
					{later.map((c) => c.nextSkill ? (
						<DayRow key={`a-${c.courseId}`} testid={`today-ahead-${c.courseId}`} tone="plain" icon={<BookOpenIcon />} title={<RichLine>{c.nextSkill.name}</RichLine>} sub={`Get ahead · ${c.title}${c.dueThisWeek > 0 ? ` · ${c.dueThisWeek} due this week` : ""}`} disabled={busy} onClick={() => void startLearn(c.courseId, c.nextSkill!.skillId)} />
					) : (
						<DayRow key={`u-${c.courseId}`} testid={`today-upcoming-${c.courseId}`} tone="plain" icon={<BookOpenIcon />} title={c.title} sub={c.dueThisWeek > 0 ? `${c.dueThisWeek} due this week` : `${c.known} of ${c.total} skills known`} href={`/course/${c.courseId}`} />
					))}
				</Group>
			)}
		</div>
	);
}

/** The route's frame: the page plus the side panel plugins open on the home surface. */
export function TodayScreen({ initial, initialConfigured }: { initial: TodayOverview; initialConfigured: boolean }) {
	const pathname = usePathname();
	const bodyRef = useRef<HTMLDivElement>(null);
	const frameRef = useRef<HTMLDivElement>(null);
	const panelRef = useRef<HTMLElement>(null);
	const target = usePageSurfaceBoundary({ active: pathname === "/", viewKey: "/", bodyRef, frameRef, panelRef, panelView: ["home"] });
	return (
		<div ref={frameRef} data-page-frame="" className="flex h-full min-w-0">
			<div ref={bodyRef} data-page-main-body="" className="relative flex min-w-0 flex-1">
				<main className="min-w-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
					<TodayPage initial={initial} initialConfigured={initialConfigured} ask />
				</main>
				<SurfaceRegion target={target} />
			</div>
			<RightPanelRegion regionRef={panelRef} />
		</div>
	);
}
