"use client";

import { CheckIcon, ChevronRightIcon, PanelLeftCloseIcon, PinIcon } from "lucide-react";
import type { ReactNode } from "react";
import { MessageResponse } from "@/components/ai-elements/message";
import { FigureFirst } from "@/components/workspace/figure-first";
import { cn } from "@/lib/utils";
import { repairMathForDisplay } from "@/src/core";

/**
 * The problem beside the page (owner, 2026-12-22): the page is the whole screen, and the problem waits behind a small tab at
 * the left edge. Tap the tab to pull it out; writing tucks it away; the pin keeps it beside the page, which then starts to
 * its right. It replaced the floating box.
 *
 * On Android the ink is drawn UNDER the page: the tab and the panel are touch holes (data-ink-hole), and the panel stays
 * inside the sketch view, never in a portal (everything else is hidden while native ink is on).
 */

const PIN_KEY = "lh:problem-panel-pin";

export function loadPin(fallback: boolean): boolean {
	try {
		const stored = window.localStorage.getItem(PIN_KEY);
		return stored === null ? fallback : stored === "1";
	} catch {
		return fallback;
	}
}
export function savePin(pinned: boolean): void {
	try {
		window.localStorage.setItem(PIN_KEY, pinned ? "1" : "0");
	} catch {
		// remembering is a convenience
	}
}

export interface ProblemPanelProps {
	label: string;
	/** What the tab says while the panel is away, when it is more than the label ("Problem · b"). */
	tab?: string;
	statement: string;
	/** The teaching text the question was posed with (its `lead`), folded under the statement (owner, 2026-11-14). */
	lessonText?: string;
	open: boolean;
	pinned: boolean;
	/** Offered where there is room for both. */
	canPin: boolean;
	onOpen: (open: boolean) => void;
	onPin: (pinned: boolean) => void;
	/** Hints already taken; they stay listed here. */
	hints?: readonly { text: string }[];
	/** Something new from the tutor is on the page (a dot on the tab). */
	news?: boolean;
	/** An option is picked (multiple choice): the tab says so while the panel is away. */
	answered?: boolean;
	/** The question's answer controls (multiple choice), under the statement. */
	children?: ReactNode;
}

export function ProblemPanel({ label, tab, statement, lessonText, open, pinned, canPin, onOpen, onPin, hints = [], news = false, answered = false, children }: ProblemPanelProps) {
	const beside = open && pinned && canPin;
	return (
		<>
			{!open && (
				<button
					type="button"
					data-ink-hole=""
					data-testid="sketch-problem-pill"
					aria-label={`Show the ${label.toLowerCase()}`}
					aria-expanded={false}
					onClick={() => onOpen(true)}
					className="lh-problem-tab lh-press absolute top-[4.75rem] left-0 z-20 flex h-12 items-center gap-2 rounded-r-full bg-primary-container pr-3 pl-4 text-sm font-semibold text-on-primary-container shadow-lg"
				>
					{tab ?? label}
					{answered && <CheckIcon data-testid="sketch-problem-answered" className="size-4" aria-label="Answer picked" />}
					{news && <span className="size-2 rounded-full bg-primary" aria-label="New from the tutor" />}
					<ChevronRightIcon className="size-4" aria-hidden />
				</button>
			)}
			{open && (
				<aside
					data-ink-hole=""
					data-testid="sketch-problem-box"
					aria-label={label}
					className={cn(
						"lh-problem-panel z-20 flex flex-col overflow-hidden bg-container-low",
						beside ? "relative w-[23rem] shrink-0 pt-[4.25rem]" : "absolute top-[4.5rem] bottom-3 left-0 w-[min(25rem,90%)] rounded-r-xxl shadow-2xl",
					)}
				>
					<header className="flex shrink-0 items-center gap-1 pt-2 pr-2 pl-5">
						<h2 className="min-w-0 flex-1 truncate text-lg font-semibold">{label}</h2>
						{canPin && (
							<button
								type="button"
								data-testid="sketch-problem-pin"
								aria-label={pinned ? "Unpin: put the problem away while writing" : "Pin the problem beside the page"}
								aria-pressed={pinned}
								title={pinned ? "Unpin" : "Keep beside the page"}
								onClick={() => onPin(!pinned)}
								className={cn("m3-icon-button m3-target lh-press grid place-items-center", pinned ? "bg-primary-container text-on-primary-container" : "text-muted-foreground hover:bg-accent")}
							>
								<PinIcon className="size-[18px]" />
							</button>
						)}
						<button
							type="button"
							data-testid="sketch-problem-collapse"
							aria-label={`Hide the ${label.toLowerCase()}`}
							aria-expanded
							onClick={() => onOpen(false)}
							className="lh-press flex h-11 shrink-0 items-center gap-2 rounded-full px-3.5 text-sm font-semibold text-muted-foreground hover:bg-accent"
						>
							<PanelLeftCloseIcon className="size-[18px]" aria-hidden />
							Hide
						</button>
					</header>
					<div className="lh-prose min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pt-2 pb-6">
						<FigureFirst text={statement} which="first" />
						{lessonText && lessonText.trim() !== "" && (
							<details data-testid="sketch-lesson-text" className="rounded-2xl bg-container px-4 py-2 text-sm text-muted-foreground">
								<summary className="lh-touch flex cursor-pointer items-center font-semibold">Lesson text</summary>
								<div className="mt-2 pb-2">
									<MessageResponse className="h-auto">{repairMathForDisplay(lessonText)}</MessageResponse>
								</div>
							</details>
						)}
						{children}
						{hints.map((h, i) => (
							<div key={i} data-testid="problem-panel-hint" className="rounded-2xl bg-review-container px-4 py-3 text-base text-on-review-container">
								<p className="mb-0.5 text-sm font-semibold">Hint {i + 1}</p>
								<MessageResponse className="h-auto">{repairMathForDisplay(h.text)}</MessageResponse>
							</div>
						))}
					</div>
				</aside>
			)}
		</>
	);
}
