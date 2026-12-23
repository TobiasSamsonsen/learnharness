"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { CONFIDENCE_LEVELS } from "@/src/core";

/** What the row asks, and that a press sends the answer: it stands over the buttons and the slider. */
export function SureLabel({ slider = false }: { slider?: boolean }) {
	return (
		<p data-testid="sure-label" className="mb-2 text-sm font-semibold">
			How sure are you? <span className="font-normal text-muted-foreground">{slider ? "Letting go sends your answer." : "Your answer is sent when you press."}</span>
		</p>
	);
}

/** "I don't know": the same height and rounding as the levels it stands beside. */
export const DONT_KNOW = "lh-touch lh-press inline-flex min-h-11 items-center justify-center rounded-2xl bg-container-high px-4 text-sm font-semibold text-foreground active:rounded-xl hover:bg-container-highest disabled:cursor-not-allowed disabled:opacity-45";

/**
 * The confidence buttons (owner, 2026-10-28; Anki style): the learner picks an answer, then presses how sure they are, and
 * that press submits. Five levels (CONFIDENCE_LEVELS), words only (owner, 2026-12-22: no percentages and no red-to-green ramp). `leading` is a slot
 * for the "I don't know" button, which sits left of them in the quiz dock. `highlight` is the stop index the arrow keys
 * have moved to (Enter presses it).
 */
export function ConfidenceButtons({
	onPick,
	disabled = false,
	highlight = null,
	leading,
	testidPrefix = "confidence-btn",
	className,
}: {
	/** Called with the pressed level's index into CONFIDENCE_STOPS. */
	onPick: (stopIndex: number) => void;
	/** No answer is picked yet: the levels wait (the leading button may still be live). */
	disabled?: boolean;
	highlight?: number | null;
	leading?: ReactNode;
	testidPrefix?: string;
	className?: string;
}) {
	return (
		<div role="group" aria-label="How sure are you?" data-testid="confidence-buttons" className={cn("flex w-full flex-wrap items-stretch gap-1.5 sm:flex-nowrap", className)}>
			{leading}
			{CONFIDENCE_LEVELS.map((level) => (
				<button
					key={level.stop}
					type="button"
					disabled={disabled}
					onClick={() => onPick(level.index)}
					data-testid={`${testidPrefix}-${level.stop}`}
					data-highlighted={highlight === level.index ? "" : undefined}
					title={`${level.stop}% sure`}
					className={cn(
						"lh-touch lh-press flex min-h-11 min-w-[2.75rem] flex-1 items-center justify-center rounded-2xl bg-container-high px-1 text-sm font-semibold active:rounded-xl",
						"hover:bg-primary hover:text-primary-foreground disabled:pointer-events-none disabled:opacity-50",
						highlight === level.index && "bg-primary text-primary-foreground",
					)}
				>
					<span className="max-w-full truncate leading-none">{level.label}</span>
				</button>
			))}
		</div>
	);
}
