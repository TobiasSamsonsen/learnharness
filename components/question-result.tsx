"use client";

import { ArrowRightIcon, CheckIcon, ChevronRightIcon, LightbulbIcon, XIcon } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { ToolContentResponse } from "@/components/ai-elements/message";
import { useEnterSubmits } from "@/components/enter-submits";
import { FigureScope } from "@/components/figures/figure-scope";
import { AnsweredOptionRow, ANSWERED_OPTION_LIST } from "@/components/question-option-presentation";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { answeredOptionLetters, answerForPresentation, parseQuizInput, type QuestionAnswerData } from "@/src/core";

/** A multiple-choice question with a right answer whose result is still on show (owner, 2026-12-22, E1). */
export interface HeldResult {
	key: string;
	toolCallId: string;
	messageId: string;
	input: unknown;
	answer: QuestionAnswerData;
}

/** Whether an answer has a result to show in place: graded multiple choice, not set aside. Pure. */
export function holdsResult(answer: Pick<QuestionAnswerData, "kind" | "dismissed" | "options">): boolean {
	return answer.kind === "quiz" && !answer.dismissed && (answer.options?.length ?? 0) > 0;
}

/** Where a held question stands in the transcript: everything from it on stays out of sight. Null when its answer is not
 *  there (the send was refused: the question itself comes back). Pure. */
export function heldAt(
	messages: ReadonlyArray<{ parts: ReadonlyArray<{ toolCallId?: string; state?: string; output?: unknown; input?: unknown; sourceMessageId?: string }> }>,
	toolCallId: string | null,
	messageId: string | null,
): { m: number; p: number } | null {
	if (toolCallId === null) return null;
	for (let m = messages.length - 1; m >= 0; m--) {
		const p = messages[m]!.parts.findIndex((part) => part.toolCallId === toolCallId && (messageId === null || part.sourceMessageId === undefined || part.sourceMessageId === messageId));
		if (p < 0) continue;
		const part = messages[m]!.parts[p]!;
		return part.state === "output-available" && holdsResult(part.output as QuestionAnswerData) ? { m, p } : null;
	}
	return null;
}

const verdictOf = (answer: QuestionAnswerData): { tone: "right" | "wrong" | "neutral"; title: string } =>
	answer.dontKnow ? { tone: "neutral", title: "Here is the answer" } : answer.correct ? { tone: "right", title: "Correct" } : { tone: "wrong", title: "Not quite" };

/**
 * The result where the question was: right and wrong on the options, the explanation, and Continue. The tutor is already at
 * work behind it; its reply comes into view with Continue. Enter and Escape press it (chat.tsx routes Escape here, so it
 * can never stop a reply the learner has not seen).
 */
export function QuestionResult({ held, expanded, onExpand, onContinue }: { held: HeldResult; expanded: boolean; onExpand: () => void; onContinue: () => void }) {
	const root = useRef<HTMLDivElement>(null);
	const shownAt = useRef(Date.now());
	// the Enter that sent the answer, still held down, must not press Continue as well
	useEnterSubmits(() => { if (Date.now() - shownAt.current > 500) onContinue(); }, root);
	useEffect(() => {
		// a screen reader lands on the result; no ring for a pointer (the page's focus rule)
		root.current?.focus({ preventScroll: true });
	}, []);
	const answer = answerForPresentation(held.answer, held.input);
	const letters = answeredOptionLetters(held.answer, held.input);
	const details = parseQuizInput(held.input)?.details;
	const picked = new Set(answer.answers.map((a) => a.index));
	const right = new Set(answer.correctIndices ?? []);
	const verdict = verdictOf(answer);
	const Icon = verdict.tone === "right" ? CheckIcon : verdict.tone === "wrong" ? XIcon : LightbulbIcon;
	const seal: ReactNode = (
		<span className={cn(
			"lh-seal grid size-8 shrink-0 place-items-center rounded-full",
			verdict.tone === "right" ? "bg-success/15 text-success" : verdict.tone === "wrong" ? "bg-error/15 text-error" : "bg-container-high text-muted-foreground",
		)}>
			<Icon className="size-4.5" strokeWidth={2.4} aria-hidden />
		</span>
	);

	if (!expanded) {
		return (
			<div ref={root} tabIndex={-1} className="flex items-center gap-2 py-2 pr-2 pl-4 outline-none">
				<button type="button" data-testid="question-result-bar" onClick={onExpand} className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 py-1 text-left text-sm text-muted-foreground hover:text-foreground">
					<ChevronRightIcon className="size-4 shrink-0 rotate-90" aria-hidden />
					<span className="truncate font-medium">{verdict.title}</span>
				</button>
				<Button type="button" data-testid="question-continue" onClick={onContinue}>Continue</Button>
			</div>
		);
	}
	return (
		<FigureScope texts={[answer.questionText, details, answer.explanation, ...(answer.options ?? []).map((o) => o.label)]}>
			<div ref={root} tabIndex={-1} data-testid="question-result" data-verdict={verdict.tone} className="outline-none">
				<div data-dock-scroll-area="" className="max-h-[var(--dock-max-h,55dvh)] overflow-y-auto px-4 pt-3 pb-3">
					<div className="lh-prose text-base">
						<ToolContentResponse>{answer.questionText}</ToolContentResponse>
						{details && <ToolContentResponse className="text-muted-foreground">{details}</ToolContentResponse>}
					</div>
					<div className={cn(ANSWERED_OPTION_LIST, "mt-3")}>
						{answer.options?.map((option) => (
							<AnsweredOptionRow key={option.index} selected={picked.has(option.index)} correct={right.has(option.index)} letter={letters.get(option.index)} className="min-h-11">
								<ToolContentResponse>{option.label}</ToolContentResponse>
							</AnsweredOptionRow>
						))}
					</div>
					<section role="status" className="mt-4 flex gap-3">
						{seal}
						<div className="min-w-0 flex-1">
							<h2 className="pt-1 text-lg leading-tight font-semibold">{verdict.title}</h2>
							{answer.explanation && (
								<div data-testid="question-result-why" className="lh-prose mt-1.5 max-w-[65ch] text-base">
									<ToolContentResponse>{answer.explanation}</ToolContentResponse>
								</div>
							)}
						</div>
					</section>
				</div>
				<div className="flex justify-end border-t border-border/60 px-3 py-2.5">
					<Button type="button" size="lg" data-testid="question-continue" onClick={onContinue} className="min-w-40">
						Continue
						<ArrowRightIcon className="size-4" aria-hidden />
					</Button>
				</div>
			</div>
		</FigureScope>
	);
}
