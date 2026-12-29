"use client";

import { useRef } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { PlusIcon } from "lucide-react";
import { formatWeekRange, type TodayOverview } from "@/src/core";
import { StatusBarStrip } from "@/components/shell/page";
import { plural } from "@/components/day-rows";
import { SurfaceRegion, usePageSurfaceBoundary } from "@/components/plugin-surfaces";
import { RightPanelRegion } from "@/components/right-panel";
import { TODAY_CTA, TodayTab } from "@/components/today-tab";
import { todayDoneCount, todayItemCount, useStartLearn, useStartReview, useTodayOverview } from "@/components/today-section";
import { PlanTab } from "@/components/plan-tab";
import { useStartSession } from "@/components/study-start";
import { Segmented } from "@/components/ui/segmented";
import { WeekTab, weekTotals } from "@/components/week-tab";
import { useFadeThrough } from "@/components/motion/slide";
import { cn } from "@/lib/utils";

/**
 * SCHEDULE, the start screen (owner, 2026-12-22, docs/ui-overhaul-round-3-plan.md): the tabs Today, This week and Plan. The tab
 * lives in the address (`/?view=week`), so Back from a course returns to the week, while the navigation and a fresh start
 * always open Today.
 */

export type ScheduleView = "today" | "week" | "plan";

/** The address of a tab. Pure. */
export const scheduleHref = (view: ScheduleView) => (view === "today" ? "/" : `/?view=${view}`);

/** "5 reviews due, 2 lessons planned, 3 done, 1 exam": what is left of the week. Pure. */
export function weekLine(t: ReturnType<typeof weekTotals>): string {
	const parts = [
		t.reviews > 0 && `${plural(t.reviews, "review")} due`,
		t.lessons > 0 && `${plural(t.lessons, "lesson")} planned`,
		t.done > 0 && `${t.done} done`,
		t.exams > 0 && plural(t.exams, "exam"),
	].filter(Boolean);
	return parts.length > 0 ? parts.join(", ") : "Nothing planned";
}

const TabLabel = ({ children, count }: { children: string; count: number }) => (
	<>{children}{count > 0 && <span className="text-xs font-semibold tabular-nums opacity-75" aria-label={`${count} to do`}>{count}</span>}</>
);

export function SchedulePage({ initial, view = "today", onView = () => {}, initialDate, initialConfigured = true, ask = false }: {
	initial: TodayOverview;
	view?: ScheduleView;
	onView?: (view: ScheduleView) => void;
	/** The day This week opens on; today when left out. */
	initialDate?: string;
	initialConfigured?: boolean;
	/** The route shows the ask box; a bare render (tests) does not mount the composer. */
	ask?: boolean;
}) {
	const overview = useTodayOverview(initial) ?? initial;
	const { busy: reviewBusy, startReview } = useStartReview();
	const { busy: learnBusy, startLearn } = useStartLearn();
	const { busy: startBusy, start } = useStartSession();
	const actions = { busy: reviewBusy || learnBusy || startBusy, onMixed: (courseId: string, minutes?: number) => void start(courseId, { mode: "practice", mixed: true, ...(minutes ? { minutes } : {}) }), onReview: (courseId: string) => void startReview(courseId), onLearn: (courseId: string, skillId: string) => void startLearn(courseId, skillId) };
	const done = todayDoneCount(overview.courses);
	const { week } = overview;
	const totals = weekTotals(week);
	const noCourses = overview.totalActive === 0;
	const [shown, box] = useFadeThrough(view);

	return (
		<div className="mx-auto max-w-[720px] space-y-8 px-4 pt-[calc(1.25rem+var(--lh-safe-top))] pb-[calc(2.5rem+var(--lh-safe-bottom))] [--lh-prose-size:1em] min-[700px]:px-8 min-[700px]:pt-9" data-testid="schedule-page">
			<header>
				<div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
					<h1 className="font-title text-3xl leading-tight font-bold">Schedule</h1>
					<Segmented
						label="Show"
						testid="schedule-tab"
						value={view}
						onChange={onView}
						options={[
							{ value: "today", label: <TabLabel count={todayItemCount(overview.courses)}>Today</TabLabel> },
							{ value: "week", label: <TabLabel count={totals.items}>This week</TabLabel> },
							{ value: "plan", label: "Plan" },
						]}
					/>
				</div>
			</header>

			<div ref={box} className="-mt-6 space-y-8">
				{shown === "today" ? (
					<p className="text-base text-muted-foreground" suppressHydrationWarning>
						{new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}
						{done > 0 && `, ${done} done`}
					</p>
				) : shown === "plan" ? (
					<p className="text-base text-muted-foreground">When you study, and what it is for: every course until its exam.</p>
				) : week && (
					<p className="text-base text-muted-foreground" data-testid="week-summary">
						{formatWeekRange(week.startDate, week.endDate)}
						{!noCourses && <span className="block">{weekLine(totals)}</span>}
					</p>
				)}

			{noCourses && !(shown === "today" && overview.continue) && (
				<section data-testid="today-first-course" className="grid justify-items-start gap-5 rounded-xxl bg-primary-container p-6 text-on-primary-container sm:p-7">
					<div>
						<h2 className="font-title text-[28px] leading-tight font-bold sm:text-3xl">Make your first course</h2>
						<p className="mt-2 max-w-[52ch] text-base leading-snug">Add your slides, a syllabus or old exams. You get a path of skills, short lessons, and reviews at the right time.</p>
					</div>
					<Link href="/course/new" className={cn(TODAY_CTA, "gap-2")}><PlusIcon className="size-5" aria-hidden />New course</Link>
				</section>
			)}

			{/* only hidden, so a question half typed in the ask box survives a look at the week */}
			<div hidden={shown !== "today"}><TodayTab overview={overview} {...actions} initialConfigured={initialConfigured} ask={ask} onPlan={() => onView("plan")} /></div>
			{shown === "week" && week && !noCourses && <WeekTab week={week} {...actions} initialDate={initialDate} />}
			{shown === "plan" && !noCourses && <PlanTab />}
			</div>
		</div>
	);
}

/** The route's frame: the page plus the side panel plugins open on the home surface. */
export function ScheduleScreen({ initial, initialConfigured }: { initial: TodayOverview; initialConfigured: boolean }) {
	const pathname = usePathname();
	const asked = useSearchParams()?.get("view");
	const view: ScheduleView = asked === "week" || asked === "plan" ? asked : "today";
	const bodyRef = useRef<HTMLDivElement>(null);
	const frameRef = useRef<HTMLDivElement>(null);
	const panelRef = useRef<HTMLElement>(null);
	const target = usePageSurfaceBoundary({ active: pathname === "/", viewKey: "/", bodyRef, frameRef, panelRef, panelView: ["home"] });
	return (
		<div ref={frameRef} data-page-frame="" className="flex h-full min-w-0">
			<div ref={bodyRef} data-page-main-body="" className="relative flex min-w-0 flex-1">
				<main className="min-w-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
					<StatusBarStrip />
					{/* replaceState: a tab is not a page, so it adds no step to Back; Next keeps useSearchParams in step with it */}
					<SchedulePage initial={initial} initialConfigured={initialConfigured} ask view={view} onView={(v) => window.history.replaceState(null, "", scheduleHref(v))} />
				</main>
				<SurfaceRegion target={target} />
			</div>
			<RightPanelRegion regionRef={panelRef} />
		</div>
	);
}
