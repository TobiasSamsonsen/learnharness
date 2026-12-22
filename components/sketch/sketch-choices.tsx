"use client";

import { MessageResponse } from "@/components/ai-elements/message";
import { cn } from "@/lib/utils";
import type { DockSelection } from "@/src/core";

/**
 * A multiple-choice question's answer controls inside the sketch view's
 * floating box (Android plan M3): the options and "I don't know" (quiz) or
 * "Other…" (ask). The confidence is not asked here: the sketch page's Submit expands into the confidence buttons
 * (owner, 2026-10-28). Purely
 * presentational: every value and handler is the question dock's own
 * (`sel`, `other`), so there is ONE source of truth and the
 * dock's submit gate governs both surfaces.
 */

export interface SketchChoicesProps {
	kind: "quiz" | "ask" | "explain";
	multi: boolean;
	options: readonly { value: string; label: string; description?: string }[];
	sel: DockSelection;
	onToggle: (index: number) => void;
	onDontKnow: () => void;
	onOther: () => void;
	other: string;
	onOtherText: (text: string) => void;
}

export function SketchChoices({
	kind,
	multi,
	options,
	sel,
	onToggle,
	onDontKnow,
	onOther,
	other,
	onOtherText,
}: SketchChoicesProps) {
	return (
		<div data-testid="sketch-choices" className="flex flex-col gap-2">
			<div role={multi ? "group" : "radiogroup"} className="flex flex-col gap-2">
				{options.map((opt, i) => {
					const isSel = sel.selected.has(i);
					return (
						<button
							key={opt.value}
							type="button"
							role={multi ? "checkbox" : "radio"}
							aria-checked={isSel}
							data-testid={`sketch-choice-${i}`}
							onClick={() => onToggle(i)}
							className={cn(
								"flex min-h-12 items-center gap-3 rounded-2xl px-4 py-2.5 text-left text-base transition-colors",
								isSel ? "bg-primary-container text-on-primary-container" : "bg-container hover:bg-container-high",
							)}
						>
							<span
								className={cn(
									"flex size-5 shrink-0 items-center justify-center border text-xs leading-none",
									multi ? "rounded-sm" : "rounded-full",
									isSel ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/40",
								)}
							>
								{isSel && (multi ? "✓" : <span className="size-1.5 rounded-full bg-current" />)}
							</span>
							<span className="min-w-0">
								<MessageResponse className="h-auto">{opt.label}</MessageResponse>
								{/* Quiz options never show a description (it telegraphed correctness). */}
								{kind !== "quiz" && opt.description && (
									<MessageResponse className="lh-prose block text-xs text-muted-foreground">{opt.description}</MessageResponse>
								)}
							</span>
						</button>
					);
				})}
				{kind === "quiz" && (
					<button
						type="button"
						aria-pressed={sel.dontKnow}
						data-testid="sketch-choice-dontknow"
						onClick={onDontKnow}
						className={cn(
							"min-h-12 rounded-2xl px-4 py-2.5 text-left text-base transition-colors",
							sel.dontKnow ? "bg-primary-container text-on-primary-container" : "text-muted-foreground hover:bg-accent",
						)}
					>
						I don't know
					</button>
				)}
				{kind === "ask" && (
					<div
						className={cn(
							"flex min-h-12 items-center gap-3 rounded-2xl px-4 text-base",
							sel.otherSelected ? "bg-primary-container text-on-primary-container" : "text-muted-foreground hover:bg-accent",
						)}
					>
						<button
							type="button"
							role={multi ? "checkbox" : "radio"}
							aria-checked={sel.otherSelected}
							data-testid="sketch-choice-other"
							onClick={onOther}
							className="lh-touch shrink-0 self-stretch"
						>
							Other…
						</button>
						{sel.otherSelected && (
							<input
								value={other}
								onChange={(e) => onOtherText(e.target.value)}
								data-testid="sketch-choice-other-input"
								aria-label="Your own answer"
								className="min-w-0 flex-1 bg-transparent text-foreground outline-none"
							/>
						)}
					</div>
				)}
			</div>
		</div>
	);
}
