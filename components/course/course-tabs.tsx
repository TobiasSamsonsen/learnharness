"use client";

import { useEffect, useState, type KeyboardEvent, type ReactNode } from "react";
import { useSlidingMark } from "@/components/motion/slide";
import { Segmented } from "@/components/ui/segmented";
import { cn } from "@/lib/utils";

/**
 * The course page's tabs (owner, 2026-12-27): the lower row of its header, so they stay in view. On a phone all five share the
 * width; where there is room the last one has its full name and Progress its number. The page and its template both use this.
 */

export type CourseTab = "path" | "progress" | "cards" | "papers" | "materials";
/** How the Skills tab shows them. */
export type SkillsView = "path" | "list" | "map";
const VIEW_KEY = "lh:course-view";

const TABS: ReadonlyArray<{ id: CourseTab; label: string; long?: string }> = [
	{ id: "path", label: "Skills" },
	{ id: "progress", label: "Progress" },
	{ id: "cards", label: "Cards" },
	{ id: "papers", label: "Exams" },
	{ id: "materials", label: "Notes", long: "Notes and materials" },
];

/** The tab an address asks for (?tab=). Pure. */
export const askedTab = (asked: string | null | undefined): CourseTab => (asked === "papers" || asked === "cards" ? asked : "path");

/** Where a key takes the choice; null: it is not a key for the tabs. Pure. */
export function tabAfterKey(tab: CourseTab, key: string): CourseTab | null {
	const at = TABS.findIndex((t) => t.id === tab);
	const to = key === "ArrowRight" ? (at + 1) % TABS.length : key === "ArrowLeft" ? (at + TABS.length - 1) % TABS.length : key === "Home" ? 0 : key === "End" ? TABS.length - 1 : -1;
	return TABS[to]?.id ?? null;
}

export function CourseTabs({ tab, missed = 0, onTab, end }: {
	tab: CourseTab;
	/** Open missed problems. */
	missed?: number;
	/** Absent in the template: nothing can be pressed yet. */
	onTab?: (tab: CourseTab) => void;
	/** At the right end, from 640 px. */
	end?: ReactNode;
}) {
	const list = useSlidingMark<HTMLDivElement>(tab);
	useEffect(() => {
		// only very large text makes the row wider than the screen; the page itself must not move, so no scrollIntoView
		const chosen = list.current?.querySelector<HTMLElement>("[aria-selected=true]"), row = list.current?.parentElement;
		if (!chosen || !row || row.scrollWidth <= row.clientWidth) return;
		row.scrollLeft = chosen.offsetLeft - (row.clientWidth - chosen.offsetWidth) / 2;
	}, [tab, list]);
	const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
		const next = e.ctrlKey || e.metaKey || e.altKey || e.shiftKey ? null : tabAfterKey(tab, e.key);
		if (!next || !onTab) return;
		e.preventDefault();
		e.stopPropagation();
		onTab(next);
		e.currentTarget.querySelector<HTMLElement>(`[data-testid="course-tab-${next}"]`)?.focus({ preventScroll: true });
	};
	return (
		<div className="@container mx-auto max-w-5xl" aria-hidden={onTab ? undefined : true}>
			<div className="flex items-center justify-between gap-3 px-2 sm:px-6">
				<nav aria-label="Course sections" className="lh-no-scrollbar min-w-0 overflow-x-auto max-sm:flex-1 sm:-ml-2.5">
					<div ref={list} role={onTab ? "tablist" : undefined} onKeyDown={onKeyDown} className="relative flex min-w-max">
						{TABS.map((t) => {
							const active = tab === t.id;
							const className = cn(
								"lh-no-drag relative inline-flex min-h-12 flex-auto items-center justify-center gap-1.5 px-1.5 text-sm font-medium whitespace-nowrap transition-colors sm:flex-none sm:px-2.5 @min-[44rem]:px-3",
								active ? "text-foreground" : "text-muted-foreground",
								onTab && !active && "hover:text-foreground",
							);
							const inside = (
								<>
									<span className="relative">
										{t.long ? <><span className="@min-[44rem]:hidden">{t.label}</span><span className="hidden @min-[44rem]:inline">{t.long}</span></> : t.label}
										{t.id === "progress" && missed > 0 && <span aria-hidden data-testid="course-missed-dot" className="absolute -top-0.5 -right-2 size-1.5 rounded-full bg-primary @min-[44rem]:hidden" />}
									</span>
									{t.id === "progress" && missed > 0 && (
										<>
											<span aria-hidden className={cn("hidden rounded-full px-1.5 py-0.5 text-xs leading-none tabular-nums @min-[44rem]:inline", active ? "bg-primary/15 text-primary" : "bg-container text-muted-foreground")}>{missed}</span>
											<span className="sr-only">, {missed} missed {missed === 1 ? "problem" : "problems"}</span>
										</>
									)}
									{active && <span data-mark="" aria-hidden className="absolute inset-x-1.5 bottom-0 h-[3px] rounded-t-full bg-primary" />}
								</>
							);
							return onTab
								? <button key={t.id} type="button" role="tab" aria-selected={active} tabIndex={active ? 0 : -1} data-testid={`course-tab-${t.id}`} onClick={() => onTab(t.id)} className={className}>{inside}</button>
								: <span key={t.id} className={className}>{inside}</span>;
						})}
					</div>
				</nav>
				{end && <div className="hidden shrink-0 sm:block">{end}</div>}
			</div>
		</div>
	);
}

/** Path, list or map: in the header from 640 px, right above the skills on a phone. */
export function SkillsViewSwitch({ view, onView, testid = "skills-view", className }: { view: SkillsView; onView: (view: SkillsView) => void; testid?: string; className?: string }) {
	return <Segmented label="Show the skills as" testid={testid} value={view} onChange={onView} options={[{ value: "path", label: "Path" }, { value: "list", label: "List" }, { value: "map", label: "Map" }]} className={cn("lh-no-drag", className)} />;
}

/** How this device last looked at the skills. A look that is not kept is for this once. */
export function useSkillsView(): [SkillsView, (next: SkillsView, keep?: boolean) => void] {
	const [view, setView] = useState<SkillsView>("path");
	useEffect(() => {
		// after mount: the server cannot know it
		try {
			const kept = window.localStorage.getItem(VIEW_KEY);
			if (kept === "list" || kept === "map") setView(kept);
		} catch {
			// remembering is a convenience
		}
	}, []);
	return [view, (next, keep = true) => {
		setView(next);
		if (!keep) return;
		try {
			window.localStorage.setItem(VIEW_KEY, next);
		} catch {
			// remembering is a convenience
		}
	}];
}
