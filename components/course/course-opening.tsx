"use client";

import { useParams, useSearchParams } from "next/navigation";
import { knownCourse } from "@/components/course/known-courses";
import { offsetOf, ROW } from "@/components/course/path-shape";
import { SidebarToggle } from "@/components/sidebar";
import { cn } from "@/lib/utils";

/** The course page's own frame, shared with it so that nothing moves when the course fills in. */
export const COURSE_PAGE = "relative h-full overflow-y-auto [scrollbar-gutter:stable] bg-background text-foreground [--lh-prose-size:1em]";
export const COURSE_HEAD = "lh-drag sticky top-0 z-10 border-b border-border/60 bg-background/90 pb-2 pl-[var(--lh-safe-left)] pr-[var(--lh-safe-right)] pt-[calc(0.5rem+var(--lh-safe-top))] backdrop-blur";
export const COURSE_HEAD_ROW = "mx-auto flex min-h-[56px] max-w-5xl items-center gap-3 px-4 sm:px-6 [&_textarea]:block";
export const COURSE_BODY = "mx-auto max-w-5xl px-4 pb-[calc(3rem+var(--lh-safe-bottom))] pt-5 sm:px-6";

const TABS = ["Skills", "Progress", "Exams", "Notes and materials"];
const ROWS = [0, 1, 2, 3, 4];
const Block = ({ className }: { className: string }) => <span className={cn("block rounded-full bg-container-high", className)} />;

/**
 * The course page before the course is read (owner, 2026-12-25): the same frame, its name when a list has shown it, and quiet
 * shapes where the path and "Up next" come. A course without skills opens on its setup steps, so it gets the frame only.
 */
export function CourseOpening() {
	const { id } = useParams<{ id: string }>();
	const papers = useSearchParams()?.get("tab") === "papers";
	const course = knownCourse(id);
	return (
		<div className={COURSE_PAGE} data-testid="course-loading" aria-busy="true">
			<p role="status" className="sr-only">Opening {course?.title ?? "the course"}…</p>
			<header className={COURSE_HEAD}>
				<div className={COURSE_HEAD_ROW}>
					<SidebarToggle />
					<div className="min-w-0 flex-1 truncate font-title text-[30px] leading-tight">{course?.title ?? "\u00a0"}</div>
					{course?.total !== 0 && <span aria-hidden className="h-10 w-10 shrink-0 rounded-full bg-container-high sm:w-[111px]" />}
					<span aria-hidden className="m3-icon-button shrink-0 bg-container-high" />
				</div>
			</header>
			{course?.total !== 0 && (
				<div aria-hidden className={cn(COURSE_BODY, "space-y-5")}>
					<div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
						<div className="-mx-4 flex min-w-0 items-center gap-1 overflow-hidden px-4 sm:mx-0 sm:px-0">
							{TABS.map((label, i) => {
								const active = i === (papers ? 2 : 0);
								return (
									<span key={label} className={cn("relative whitespace-nowrap px-3 py-2.5 text-sm font-medium sm:px-3.5", active ? "text-foreground" : "text-muted-foreground")}>
										{label}
										{active && <span className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-primary" />}
									</span>
								);
							})}
						</div>
						{!papers && <span className="h-10 w-[179px] rounded-full bg-container" />}
					</div>
					{!papers && (
						<div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-8">
							<div className="min-w-0 rounded-[28px] bg-container-low p-5 sm:p-6 lg:order-2">
								<p className="text-sm font-semibold text-muted-foreground">Up next</p>
								<div className="motion-safe:animate-pulse">
									<Block className="mt-3 h-6 w-3/5" />
									<Block className="mt-3 h-4 w-4/5" />
									<Block className="mt-5 h-12 w-full" />
									<Block className="mt-6 h-9 w-1/2" />
								</div>
							</div>
							<div className="min-w-0 space-y-2 motion-safe:animate-pulse lg:order-1">
								<div className="flex h-[70px] items-center justify-between rounded-[20px] bg-container-low px-5">
									<Block className="h-4 w-2/5" />
									<Block className="h-2 w-[72px]" />
								</div>
								<div className="mx-auto max-w-[460px] py-2.5">
									{ROWS.map((i) => (
										<div key={i} style={{ height: ROW, paddingLeft: offsetOf(i) + 8 }} className="flex items-center gap-4 pb-4">
											<Block className="size-[72px] shrink-0" />
											<Block className="h-4 w-2/5" />
										</div>
									))}
								</div>
							</div>
						</div>
					)}
				</div>
			)}
		</div>
	);
}
