"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { BookOpenIcon, PenLineIcon, TabletIcon } from "lucide-react";
import type { CompanionMode } from "@/src/core";
import { useCompanion, type Companion } from "@/components/companion-provider";
import { Segmented } from "@/components/ui/segmented";
import { cn } from "@/lib/utils";

/**
 * SKETCH OR LESSON ON THE CONNECTED TABLET (owner, 2026-12-26, docs/connect-a-tablet.md). In Sketch, what the computer has open
 * and can be drawn on opens on the tablet with the pen, by itself. In Lesson the tablet shows the computer's page and no pen page
 * opens by itself. The switch stands on both devices and a press on either changes both.
 */

/** Should this problem or question stand open with the pen on this window? Pure. */
export function opensPen(
	c: Pick<Companion, "tablet" | "mode" | "follow" | "computerKey" | "asked" | "closed">,
	item: { key: string; canDraw: boolean; shown: boolean },
): boolean {
	if (!c.tablet || c.mode !== "sketch" || !item.canDraw || c.closed.has(item.key)) return false;
	return item.shown || c.asked === item.key || (c.follow && c.computerKey === item.key);
}

/**
 * A problem or question that has a pen page. On the computer it is offered to the tablet while it is `shown`; on the tablet its
 * page opens and closes with the mode. `open` must also bring it out of a folded box: the computer may have revealed it first.
 */
export function useTabletPen({ key, canDraw, shown, open, close }: { key: string; canDraw: boolean; shown: boolean; open: () => void; close: () => void }): void {
	const c = useCompanion();
	const { offer, hasTablet, press } = c;
	useEffect(() => (hasTablet && canDraw && shown ? offer(key) : undefined), [hasTablet, canDraw, shown, offer, key]);
	const act = useRef({ open, close });
	act.current = { open, close };
	const wanted = opensPen(c, { key, canDraw, shown });
	useEffect(() => {
		if (wanted) act.current.open();
	}, [wanted, press, key]);
	const lesson = c.tablet && c.mode === "lesson";
	useEffect(() => {
		if (lesson) act.current.close();
	}, [lesson]);
}

/** This session's model cannot read a drawing: pressing Sketch says so. */
export function useCannotDraw(cannot: boolean): void {
	const { cannotDraw } = useCompanion();
	useEffect(() => (cannot ? cannotDraw() : undefined), [cannot, cannotDraw]);
}

/** Sketch | Lesson. Nothing where no tablet is connected. `named` says from which width the words show beside the icons. */
export function TabletModeSwitch({ named = "min-[1000px]:not-sr-only", testid = "tablet-mode", className }: { named?: string; testid?: string; className?: string }) {
	const c = useCompanion();
	if (!(c.tablet || c.hasTablet) || c.mode === null) return null;
	const name = (icon: ReactNode, text: string) => <>{icon}<span className={cn("sr-only", named)}>{text}</span></>;
	const control = (
		<Segmented<CompanionMode>
			label={c.tablet ? "This tablet" : "Your tablet"}
			testid={testid}
			value={c.mode}
			onChange={c.setMode}
			options={[
				{ value: "sketch", title: "Problems open on the tablet with the pen", label: name(<PenLineIcon className="size-4" aria-hidden />, "Sketch") },
				{ value: "lesson", title: "The tablet shows the computer's page", label: name(<BookOpenIcon className="size-4" aria-hidden />, "Lesson") },
			]}
			className={cn("lh-no-drag", c.tablet ? className : "bg-transparent")}
		/>
	);
	if (c.tablet) return control;
	// on the computer it must say whose mode this is
	return (
		<div title="Your tablet" className={cn("inline-flex shrink-0 items-center rounded-full bg-container pl-2.5", className)}>
			<TabletIcon className="size-4 text-muted-foreground" aria-hidden />
			{control}
		</div>
	);
}

/** The same switch as a row of a box's + menu, named after what a press does. */
export function tabletModeWay(c: Companion): { testid: string; label: string; icon: ReactNode; onPick: () => void } {
	const next: CompanionMode = c.mode === "sketch" ? "lesson" : "sketch";
	return { testid: "tablet-mode-way", label: next === "sketch" ? "Sketch on the tablet" : "Lesson on the tablet", icon: next === "sketch" ? <PenLineIcon /> : <BookOpenIcon />, onPick: () => c.setMode(next) };
}
