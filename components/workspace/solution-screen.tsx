"use client";

import { CheckIcon, LightbulbIcon } from "lucide-react";
import { useRef } from "react";
import { MessageResponse } from "@/components/ai-elements/message";
import { useInteractionLayer } from "@/components/interaction-layers";
import { RatingChangeNote } from "@/components/rating-change";
import { RichText } from "@/components/rich-text";
import { SketchThumbnail } from "@/components/sketch/sketch-thumbnail";
import { SubmittedImages } from "@/components/submitted-images";
import { Button } from "@/components/ui/button";
import { FigureFirst } from "@/components/workspace/figure-first";
import { checksOf, type SentWork } from "@/components/workspace/work-reply";
import { repairMathForDisplay, typedMathSource, workLines, type ArtifactPartProps } from "@/src/core";

/** What the last screen is called, by outcome. Plain and honest: hints and corrections are named. Pure. */
export function solutionTitle(outcome: string, checks: number): string {
	if (outcome === "solved") return checks <= 1 ? "Solved" : checks === 2 ? "Solved after one check" : `Solved after ${checks - 1} checks`;
	if (outcome === "solvedWithHints") return "Solved with a hint";
	if (outcome === "taught") return "Worked through together";
	return "Here’s how it goes";
}

/**
 * The end of a problem (owner, 2026-12-22): the learner's work beside a full solution, the tutor's verdict, and one way on.
 * It opens where the problem page was; the transcript keeps its concluded card.
 */
export function SolutionScreen({ chatId, part, statement = "", work, continueLabel, busy, onContinue, onClose }: {
	chatId: string;
	part: ArtifactPartProps["part"];
	/** The whole problem, parts included; folded, to look back at. */
	statement?: string;
	work: readonly SentWork[];
	continueLabel: string;
	/** The tutor is still finishing its turn. */
	busy: boolean;
	onContinue: () => void;
	onClose: () => void;
}) {
	const root = useRef<HTMLDivElement>(null);
	useInteractionLayer({ kind: "view", enabled: true, coversPage: true, rootRef: root, onClose: () => { onClose(); return "closed"; } });
	const input = (part.input ?? {}) as { outcome?: string; verdict?: string };
	const solution = typeof part.reveal === "string" ? part.reveal : "";
	const good = input.outcome === "solved" || input.outcome === "solvedWithHints";
	const last = work.at(-1);
	const lines = last ? workLines(last.text) : [];
	return (
		<div ref={root} data-testid="solution-screen" role="dialog" aria-label="Solution" className="lh-no-drag absolute inset-0 z-30 flex flex-col bg-background">
			<div className="min-h-0 flex-1 overflow-y-auto">
				<div className="mx-auto max-w-[1040px] px-4 pt-[calc(2rem+var(--lh-safe-top))] pb-8 min-[700px]:px-8 min-[700px]:pt-14">
					<header className="flex items-start gap-5">
						<span className={`lh-seal grid size-16 shrink-0 place-items-center rounded-[22px] ${good ? "bg-primary text-primary-foreground" : "bg-primary-container text-on-primary-container"}`}>
							{good ? <CheckIcon className="size-8" strokeWidth={2.6} aria-hidden /> : <LightbulbIcon className="size-7" aria-hidden />}
						</span>
						<div className="min-w-0 flex-1">
							<h1 className="font-title text-3xl leading-tight font-bold text-balance">{solutionTitle(input.outcome ?? "", checksOf(work))}</h1>
							{input.verdict && <div className="mt-1.5 max-w-[65ch] text-base text-muted-foreground"><MessageResponse>{repairMathForDisplay(input.verdict)}</MessageResponse></div>}
						</div>
					</header>
					{statement !== "" && (
						<details data-testid="solution-problem" className="mt-8 rounded-[24px] bg-container-low px-5 py-3">
							<summary className="lh-touch flex cursor-pointer items-center text-base font-semibold">The problem</summary>
							<div className="lh-prose mt-2 pb-2"><FigureFirst text={statement} which="first" /></div>
						</details>
					)}
					<div className={`${statement !== "" ? "mt-4" : "mt-8"} grid gap-4 ${last ? "min-[860px]:grid-cols-2" : ""}`}>
						{last && (
							<section className="self-start rounded-[24px] bg-container-low p-5">
								<h2 className="mb-3 text-base font-semibold">Your work</h2>
								{lines.length > 0 && (
									<ol className="grid gap-1 [--lh-prose-size:1em]">
										{lines.map((l, i) => <li key={i} className="rounded-xl bg-container px-3.5 py-2.5 text-[17px] leading-snug"><RichText className="[--lh-prose-size:1em] [&_p]:my-0">{typedMathSource(l)}</RichText></li>)}
									</ol>
								)}
								{last.sketch && <div className={lines.length > 0 ? "mt-3" : undefined}><SketchThumbnail chatId={chatId} sketch={last.sketch} /></div>}
								{last.images?.length ? <div className={lines.length > 0 || last.sketch ? "mt-3" : undefined}><SubmittedImages images={last.images} /></div> : null}
							</section>
						)}
						{solution && (
							<section className="self-start rounded-[24px] bg-container-low p-5">
								<h2 className="mb-3 text-base font-semibold">A full solution</h2>
								<div className="lh-prose"><FigureFirst text={solution} which="all" /></div>
							</section>
						)}
					</div>
					<div className="mt-4"><RatingChangeNote chatId={chatId} callId={part.toolCallId} /></div>
				</div>
			</div>
			<footer className="flex shrink-0 items-center justify-between gap-3 bg-container-low px-4 pt-3 pb-[calc(0.875rem+var(--lh-safe-bottom))] min-[700px]:px-8">
				<Button type="button" variant="ghost" size="lg" data-testid="solution-chat" onClick={onClose}>Ask about a step</Button>
				<Button type="button" size="lg" data-testid="solution-continue" disabled={busy} onClick={onContinue} className="min-w-44">{continueLabel}</Button>
			</footer>
		</div>
	);
}
