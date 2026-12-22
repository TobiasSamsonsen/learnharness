"use client";

import { XIcon } from "lucide-react";
import { MessageResponse } from "@/components/ai-elements/message";
import { BrailleSpinner } from "@/components/braille-spinner";
import { RichText } from "@/components/rich-text";
import { Button } from "@/components/ui/button";
import { LineNumber, NOTE_TONE, noteOf } from "@/components/workspace/work-lines";
import { cn } from "@/lib/utils";
import { CONFIDENCE_LEVELS, marksSummary, repairMathForDisplay, type LineMark } from "@/src/core";

/** What the tutor has said about the newest submission, as the page needs it. */
export interface WorkReply {
	/** The tutor is reading or writing. */
	busy: boolean;
	/** Its words so far (markdown). */
	text: string;
	marks: LineMark[] | null;
	/** The text that was sent, and whether handwriting or a photo went with it. */
	sent: string | null;
	sentInk: boolean;
	/** The part this answer finished, when it finished one. */
	partDone?: string;
}

/** The tutor's answer to a check, in the corner of the page: what the marks add up to, its one or two sentences, and the
 *  way on. For handwriting it also lists the lines as the tutor read them, each with its mark: beside the ink they would
 *  need a position nobody can promise yet (docs/ui-overhaul-plan.md C8). */
export function ReplyCard({ reply, showLines = false, onClose, onFix, className }: { reply: WorkReply; /** The marked lines are not on the page beside it (the sketch page): list them here. */ showLines?: boolean; onClose: () => void; onFix: (line: number | null) => void; className?: string }) {
	const { busy, marks, text, sentInk } = reply;
	const sum = marks ? marksSummary(marks) : null;
	const tone = !sum ? "bg-container text-foreground" : sum.tone === "slip" ? "bg-error-container text-on-error-container" : sum.tone === "right" ? "bg-success-container text-on-success-container" : "bg-review-container text-on-review-container";
	const slip = marks?.find((m) => m.mark === "slip")?.n ?? null;
	return (
		<section data-ink-hole="" data-testid="work-reply" role="status" className={cn("lh-reply-card pointer-events-auto flex max-h-full flex-col rounded-xxl shadow-2xl", tone, className)}>
			<div className="flex items-start gap-2 pt-4 pr-2 pl-5">
				<div className="min-w-0 flex-1">
					{sum ? (
						<>
							<h3 className="text-lg leading-snug font-bold">{reply.partDone && slip === null ? `Part ${reply.partDone} is done` : sum.title}</h3>
							<p className="text-base">{sum.detail}</p>
						</>
					) : (
						<h3 className="flex items-center gap-2.5 py-1 text-base font-semibold">
							{busy && <BrailleSpinner label="The tutor is reading your work" />}
							{busy ? "Reading your work…" : "From the tutor"}
						</h3>
					)}
				</div>
				{!busy && (
					<button type="button" aria-label="Close" data-testid="work-reply-close" onClick={onClose} className="m3-icon-button m3-target -mt-1.5 grid shrink-0 place-items-center hover:bg-black/15">
						<XIcon className="size-5" />
					</button>
				)}
			</div>
			<div className="min-h-0 overflow-y-auto px-5 pb-4 text-base">
				{marks && (sentInk || showLines) && (
					<ol data-testid="marked-copy" className="mt-3 grid gap-1 rounded-2xl bg-container-low p-2 text-foreground">
						{marks.map((m) => {
							const note = noteOf(m);
							return (
								<li key={m.n} className="grid grid-cols-[2rem_minmax(0,1fr)] items-start gap-x-2.5 py-1">
									<LineNumber n={m.n} mark={m} />
									<div className="min-w-0 pt-1 [--lh-prose-size:1em]">
										<RichText className="[--lh-prose-size:1em] [&_p]:my-0">{m.text}</RichText>
										{note && <div className={cn("mt-1 inline-block rounded-xl px-3 py-1.5 text-sm", NOTE_TONE[m.mark])}>{note}</div>}
									</div>
								</li>
							);
						})}
					</ol>
				)}
				{text.trim() !== "" && (
					<div className="mt-2.5 [--lh-ink-strong:currentColor] [&_.lh-prose]:text-inherit">
						<MessageResponse>{repairMathForDisplay(text)}</MessageResponse>
					</div>
				)}
				{sum && !busy && (
					<div className="mt-3.5 flex justify-end">
						<Button type="button" data-testid="work-reply-next" onClick={() => onFix(slip)} className={slip !== null ? "bg-error text-on-error hover:bg-error/90" : undefined}>
							{slip !== null ? "Fix it" : "Keep going"}
						</Button>
					</div>
				)}
			</div>
		</section>
	);
}

export type SureMark = { confidence?: number; dontKnow?: true; unfinished?: true };

/** How sure the learner is, asked once at Check my work (owner, 2026-12-22, C6): two ways to claim no answer, then the five
 *  levels. The press sends the work. */
export function SureButtons({ onPick, className }: { onPick: (mark: SureMark) => void; className?: string }) {
	const btn = "lh-press min-h-12 rounded-2xl px-2 text-center text-[15px] leading-tight font-semibold active:rounded-xl";
	return (
		<div role="group" aria-label="How sure are you?" data-testid="sure-buttons" className={className}>
			<p className="mb-3 text-base font-semibold">How sure are you of your answer?</p>
			<div className="grid grid-cols-2 gap-1.5">
				<button type="button" data-testid="sure-unfinished" onClick={() => onPick({ unfinished: true })} className={cn(btn, "bg-primary-container text-on-primary-container")}>Still working</button>
				<button type="button" data-testid="sure-dont-know" onClick={() => onPick({ dontKnow: true })} className={cn(btn, "bg-container-highest")}>I don’t know</button>
			</div>
			<div className="mt-1.5 grid grid-cols-5 gap-1.5 max-[420px]:grid-cols-3">
				{CONFIDENCE_LEVELS.map((level) => (
					<button key={level.stop} type="button" data-testid={`sure-${level.stop}`} title={`${level.stop}% sure`} onClick={() => onPick({ confidence: level.stop })} className={cn(btn, "bg-container-highest hover:bg-primary hover:text-primary-foreground")}>
						{level.label}
					</button>
				))}
			</div>
		</div>
	);
}
