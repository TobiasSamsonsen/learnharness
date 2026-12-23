"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronRightIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/** The rows a day is made of, shared by Today and This week on the Schedule page. */

export const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** Under a review: its course, and how many are due when this round does not take them all. Pure. */
export const reviewSub = (title: string, due: number, batch: number | undefined) => (batch !== undefined && batch < due ? `${title} · ${due} due` : title);

/** "15 days to the exam", "exam today", "exam passed", or nothing without a date. Pure. */
export function examDaysLine(daysLeft: number | undefined): string | null {
	if (daysLeft === undefined) return null;
	if (daysLeft < 0) return "exam passed";
	if (daysLeft === 0) return "exam today";
	return `${plural(daysLeft, "day")} to the exam`;
}

type Tone = "review" | "lesson" | "done" | "plain";
const TONE: Record<Tone, string> = {
	review: "bg-review-container text-on-review-container",
	lesson: "bg-primary-container text-on-primary-container",
	done: "bg-success-container text-on-success-container",
	plain: "bg-container-high text-foreground",
};

/** One line of the day: an icon, what it is, where it belongs. The whole row is the control. */
export function DayRow({ tone, icon, title, sub, testid, onClick, href, opens = href, disabled, struck }: { tone: Tone; icon: ReactNode; title: ReactNode; sub: ReactNode; testid?: string; onClick?: () => void; href?: string; /** What it opens, so the page grows from this row and goes back into it (motion/page-turn.ts). */ opens?: string; disabled?: boolean; struck?: boolean }) {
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
	if (href) return <Link href={href} data-opens={opens} data-testid={testid} className={cn(cls, "transition-colors hover:bg-container")}>{inner}</Link>;
	if (onClick) return <button type="button" disabled={disabled} onClick={onClick} data-opens={opens} data-testid={testid} className={cn(cls, "transition-colors hover:bg-container disabled:opacity-60")}>{inner}</button>;
	return <div data-testid={testid} className={cls}>{inner}</div>;
}

export function DayGroup({ title, note, children, testid }: { title: string; /** What the group adds up to, beside its title. */ note?: string; children: ReactNode; testid?: string }) {
	return (
		<section data-testid={testid}>
			<div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-x-4 px-1">
				<h2 className="text-base font-semibold">{title}</h2>
				{note && <p className="text-sm text-muted-foreground">{note}</p>}
			</div>
			<div className="grid grid-cols-1 gap-[3px] overflow-hidden rounded-[24px]">{children}</div>
		</section>
	);
}
