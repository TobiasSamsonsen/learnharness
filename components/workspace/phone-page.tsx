"use client";

import { CameraIcon, ChevronDownIcon, ChevronUpIcon, LightbulbIcon, PenLineIcon, TabletIcon, XIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { MessageResponse } from "@/components/ai-elements/message";
import type { HintControl } from "@/components/use-hints";
import { Leave } from "@/components/motion/leave";
import { Button } from "@/components/ui/button";
import { FigureFirst } from "@/components/workspace/figure-first";
import { cn } from "@/lib/utils";
import { repairMathForDisplay } from "@/src/core";

/**
 * The problem page on a phone while typing (owner, 2026-12-22): the problem on top, folding to one line so the work has the
 * screen, the lines under it, and the controls at the bottom by the thumb. Writing by hand is one tap away and uses the
 * ordinary sketch page.
 */
export function PhonePage({ label, statement, parts, lessonText, startOpen, hint, onClose, onSketch, onTablet, onPhoto, children, dock, tab, drawing, sendLabel, onSend, sendBlock }: {
	label: string;
	statement: string;
	/** The problem's parts, under the statement. */
	parts?: ReactNode;
	lessonText?: string;
	/** A fresh problem opens unfolded; one with work on it folded. */
	startOpen: boolean;
	hint?: HintControl;
	onClose: () => void;
	/** Absent when the model cannot read images. */
	onSketch?: () => void;
	/** A tablet is connected: drawing happens there, in place of Sketch. */
	onTablet?: () => void;
	onPhoto?: () => void;
	/** The lines and what is attached to them. */
	children: ReactNode;
	/** Takes the place of the controls: the confidence question, or the tutor's reply. */
	dock?: ReactNode;
	/** A small line above the send row, which stays (the tutor's answer, made small). */
	tab?: ReactNode;
	/** What is being drawn on the tablet, above the send row. */
	drawing?: ReactNode;
	sendLabel: string;
	onSend: () => void;
	sendBlock: string | null;
}) {
	const [open, setOpen] = useState(startOpen);
	const text = [statement, lessonText?.trim() ? `**Lesson text**\n\n${lessonText}` : ""].filter(Boolean).join("\n\n");
	return (
		<div data-ink-hole="" data-testid="phone-page" className="absolute inset-0 z-30 flex flex-col overflow-clip bg-background">
			<header className="flex shrink-0 items-center gap-1 px-2 py-1.5">
				<button type="button" data-testid="phone-page-close" aria-label="Back to the conversation" onClick={onClose} className="m3-icon-button m3-target grid shrink-0 place-items-center text-muted-foreground">
					<XIcon className="size-[22px]" />
				</button>
				<button
					type="button"
					data-testid="phone-problem-toggle"
					aria-expanded={open}
					onClick={() => setOpen((v) => !v)}
					className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-full bg-container px-4 text-left text-base font-semibold"
				>
					<span className="min-w-0 flex-1 truncate">{label}</span>
					{open ? <ChevronUpIcon className="size-5 shrink-0 text-muted-foreground" /> : <ChevronDownIcon className="size-5 shrink-0 text-muted-foreground" />}
				</button>
				{onTablet && (
					<Button type="button" variant="ghost" data-testid="phone-draw-on-tablet" aria-label="Draw on tablet" onClick={onTablet} className="px-3">
						<TabletIcon />
						Draw
					</Button>
				)}
				{onSketch && !onTablet && (
					<Button type="button" variant="ghost" data-testid="phone-sketch" onClick={onSketch} className="px-3">
						<PenLineIcon />
						Sketch
					</Button>
				)}
			</header>
			<div className="min-h-0 flex-1 overflow-y-auto px-3 pb-6">
				<Leave>{open && <div data-motion="fold">
					<section data-testid="phone-problem" className="lh-prose mb-3 rounded-[24px] bg-container-low px-5 py-4">
						<FigureFirst text={text} which="first" />
						{parts && <div className="mt-3">{parts}</div>}
					</section>
				</div>}</Leave>
				{children}
				{hint?.lines.map((h, i) => (
					<div key={i} data-testid="phone-hint" className="mt-3 rounded-2xl bg-review-container px-4 py-3 text-base text-on-review-container">
						<p className="mb-0.5 text-sm font-semibold">Hint {i + 1}</p>
						<MessageResponse>{repairMathForDisplay(h.text)}</MessageResponse>
					</div>
				))}
				{hint?.error && <p role="alert" className="mt-3 px-1 text-sm text-destructive">{hint.error}</p>}
			</div>
			{!dock && tab && <div className="flex shrink-0 justify-end px-3 pb-2">{tab}</div>}
			{!dock && drawing && <div className="shrink-0 px-3 pb-2">{drawing}</div>}
			<Leave>{dock && <div data-motion="up" className="z-10 max-h-[70%] shrink-0 overflow-y-auto data-leaving:absolute data-leaving:inset-x-0 data-leaving:bottom-0">{dock}</div>}</Leave>
			{!dock && (
				<footer className="shrink-0 rounded-t-[24px] bg-container-low px-3 pt-2.5 pb-3">
					<div className="flex items-center gap-2">
						{hint && (
							<Button type="button" variant="secondary" size="lg" data-testid="phone-hint-button" disabled={hint.disabled || hint.busy} onClick={hint.ask} className="px-4">
								<LightbulbIcon className={cn(hint.busy && "animate-pulse")} />
								Hint
							</Button>
						)}
						{onPhoto && (
							<button type="button" data-testid="phone-photo" aria-label="Take a photo of your work" onClick={onPhoto} className="lh-press grid size-12 shrink-0 place-items-center rounded-full bg-container-high text-foreground active:rounded-xl">
								<CameraIcon className="size-5" />
							</button>
						)}
						<Button type="button" size="lg" data-testid="phone-send" aria-disabled={sendBlock !== null} title={sendBlock ?? undefined} onClick={onSend} className={cn("min-w-0 flex-1", sendBlock !== null && "opacity-50")}>
							{sendLabel}
						</Button>
					</div>
				</footer>
			)}
		</div>
	);
}
