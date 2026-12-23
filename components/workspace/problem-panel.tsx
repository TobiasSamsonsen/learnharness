"use client";

import { CheckIcon, ChevronRightIcon, PanelLeftCloseIcon } from "lucide-react";
import type { ReactNode } from "react";
import { MessageResponse } from "@/components/ai-elements/message";
import { ClarifyWording } from "@/components/clarify-wording";
import { Leave } from "@/components/motion/leave";
import { FigureFirst } from "@/components/workspace/figure-first";
import { cn } from "@/lib/utils";
import { repairMathForDisplay } from "@/src/core";

/**
 * The problem beside the page (owner, 2026-12-22): it stands at the left and the page starts to its right, also while writing,
 * until Hide puts it behind a small tab at the edge. Whether it was open is remembered. A phone has no room for both: there it
 * lies over the page, and writing tucks it away. (A pin that chose between the two did nothing one could see, and went.)
 *
 * On Android the ink is drawn UNDER the page: the tab and the panel are touch holes (data-ink-hole), and the panel stays
 * inside the sketch view, never in a portal (everything else is hidden while native ink is on).
 */

const OPEN_KEY = "lh:problem-panel-open";

export function loadPanelOpen(): boolean {
	try {
		return window.localStorage.getItem(OPEN_KEY) !== "0";
	} catch {
		return true;
	}
}
export function savePanelOpen(open: boolean): void {
	try {
		window.localStorage.setItem(OPEN_KEY, open ? "1" : "0");
	} catch {
		// remembering is a convenience
	}
}

export interface ProblemPanelProps {
	label: string;
	/** What the tab says while the panel is away, when it is more than the label ("Problem · b"). */
	tab?: string;
	statement: string;
	/** The message and call the wording belongs to: its text can be marked and asked about. */
	passage?: { messageId: string; callId: string };
	/** The teaching text the question was posed with (its `lead`), folded under the statement (owner, 2026-11-14). */
	lessonText?: string;
	open: boolean;
	/** There is room for both: the panel stands beside the page instead of over it. */
	beside: boolean;
	/** The colour of the paper, seen where the panel is about to stand. */
	paper?: string;
	onOpen: (open: boolean) => void;
	/** Hints already taken; they stay listed here. */
	hints?: readonly { text: string }[];
	/** An option is picked (multiple choice): the tab says so while the panel is away. */
	answered?: boolean;
	/** The question's answer controls (multiple choice), under the statement. */
	children?: ReactNode;
}

export function ProblemPanel({ label, tab, statement, passage, lessonText, open, beside, paper, onOpen, hints = [], answered = false, children }: ProblemPanelProps) {
	return (
		<>
			<Leave>
				{!open && (
					<div data-motion="left" className="absolute top-[4.75rem] left-0 z-20">
						<button
							type="button"
							data-ink-hole=""
							data-testid="sketch-problem-pill"
							aria-label={`Show the ${label.toLowerCase()}`}
							aria-expanded={false}
							onClick={() => onOpen(true)}
							className="lh-problem-tab lh-press flex h-12 items-center gap-2 rounded-r-full bg-primary-container pr-3 pl-4 text-sm font-semibold text-on-primary-container shadow-lg"
						>
							{tab ?? label}
							{answered && <CheckIcon data-testid="sketch-problem-answered" className="size-4" aria-label="Answer picked" />}
							<ChevronRightIcon className="size-4" aria-hidden />
						</button>
					</div>
				)}
			</Leave>
			{open && beside && paper && <div aria-hidden className="absolute inset-y-0 left-0 w-[23rem]" style={{ backgroundColor: paper }} />}
			<Leave>{open && (
				<aside
					data-motion="left"
					data-ink-hole=""
					data-testid="sketch-problem-box"
					aria-label={label}
					className={cn(
						"z-20 flex flex-col overflow-hidden bg-container-low",
						// on its way out it lies over the page, which has the whole width again
						beside ? "relative w-[23rem] shrink-0 pt-[4.25rem] data-leaving:absolute data-leaving:inset-y-0 data-leaving:left-0" : "absolute top-[4.5rem] bottom-3 left-0 w-[min(25rem,90%)] rounded-r-xxl shadow-2xl",
					)}
				>
					<header className="flex shrink-0 items-center gap-1 pt-2 pr-2 pl-5">
						<h2 className="min-w-0 flex-1 truncate text-lg font-semibold">{label}</h2>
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
						<ClarifyWording messageId={passage?.messageId} callId={passage?.callId} dock><FigureFirst text={statement} which="first" /></ClarifyWording>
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
			)}</Leave>
		</>
	);
}
