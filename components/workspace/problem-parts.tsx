"use client";

import { CheckIcon } from "lucide-react";
import { ToolContentResponse } from "@/components/ai-elements/message";
import { useSlidingMark } from "@/components/motion/slide";
import { cn } from "@/lib/utils";
import { repairMathForDisplay, type ProblemPart } from "@/src/core";

/** A problem's parts as the learner stands with them. */
export interface PartsView {
	list: readonly ProblemPart[];
	done: ReadonlySet<string>;
	/** The part a check is for. */
	active: string | null;
	/** Work on another part first; absent where the list is only a record. */
	onPick?: (label: string) => void;
}

/** "Problem · b" while part b is being worked on, "Problem" for a problem without parts. */
export function partsLabel(label: string, parts?: PartsView): string {
	return parts?.active ? `${label} · ${parts.active}` : label;
}

/**
 * The parts of a problem under its shared statement (owner, 2026-12-22, E6): all of them readable from the start, the one
 * being worked on filled in, a tick on the finished ones. A tap works on another one first.
 */
export function ProblemParts({ list, done, active, onPick }: PartsView) {
	const mark = useSlidingMark<HTMLOListElement>(active);
	return (
		<ol ref={mark} data-testid="problem-parts" className="-mx-3 grid !list-none gap-1.5 !pl-0">
			{list.map((part) => {
				const finished = done.has(part.label);
				const current = part.label === active && !finished;
				const body = (
					<>
						<span className={cn("grid size-7 shrink-0 place-items-center rounded-full text-sm font-bold", finished ? "bg-success/15 text-success" : current ? "bg-primary text-primary-foreground" : "bg-container-highest text-muted-foreground")}>
							{finished ? <CheckIcon className="size-4" strokeWidth={2.6} aria-label={`Part ${part.label}, done`} /> : part.label}
						</span>
						<span className={cn("min-w-0 flex-1 pt-0.5 text-base", finished && "text-muted-foreground")}>
							<ToolContentResponse>{repairMathForDisplay(part.ask)}</ToolContentResponse>
						</span>
					</>
				);
				const row = cn("flex w-full items-start gap-3 rounded-2xl px-3 py-2.5 text-left transition-colors duration-300", current ? "relative isolate z-0 text-on-primary-container" : "relative z-10");
				return (
					<li key={part.label} data-part={part.label} data-state={finished ? "done" : current ? "active" : "open"} aria-current={current ? "step" : undefined} className="!my-0 !pl-0">
						{onPick && !finished && !current
							? <button type="button" data-testid="problem-part-pick" title={`Work on part ${part.label}`} onClick={() => onPick(part.label)} className={cn(row, "lh-touch cursor-pointer hover:bg-container")}>{body}</button>
							: <div className={row}>{current && <span data-mark="" aria-hidden className="absolute inset-0 -z-10 rounded-2xl bg-primary-container" />}{body}</div>}
					</li>
				);
			})}
		</ol>
	);
}
