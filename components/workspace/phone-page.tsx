"use client";

import { CameraIcon, ChevronDownIcon, ChevronUpIcon, CodeIcon, FastForwardIcon, ImageIcon, LightbulbIcon, MessageSquareIcon, PenLineIcon, PlusIcon, ScissorsIcon, TabletIcon, Trash2Icon, XIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { MessageResponse } from "@/components/ai-elements/message";
import type { HintControl } from "@/components/use-hints";
import { ClarifyWording } from "@/components/clarify-wording";
import { DictateButton } from "@/components/dictate-button";
import { Leave } from "@/components/motion/leave";
import type { ProblemSwap } from "@/components/problem-swap";
import { Button } from "@/components/ui/button";
import { FigureFirst } from "@/components/workspace/figure-first";
import { cn } from "@/lib/utils";
import { repairMathForDisplay } from "@/src/core";

/**
 * The problem page on a phone while typing (owner, 2026-12-22): the problem on top, folding to one line so the work has the
 * screen, the lines under it, and the controls at the bottom by the thumb. Writing by hand is one tap away and uses the
 * ordinary sketch page.
 */
export function PhonePage({ label, statement, parts, lessonText, startOpen, passage, hint, onClose, onSketch, drawPending = false, onTablet, onPhoto, onImage, code, onSteer, onDiscard, onSwap, children, dock, tab, tray, drawing, sendLabel, onSend, sendBlock }: {
	label: string;
	statement: string;
	/** The problem's parts, under the statement. */
	parts?: ReactNode;
	lessonText?: string;
	/** A fresh problem opens unfolded; one with work on it folded. */
	startOpen: boolean;
	/** The message and call the wording belongs to: its text can be marked and asked about. */
	passage?: { messageId: string; callId: string };
	hint?: HintControl;
	onClose: () => void;
	/** Absent when the model cannot read images. */
	onSketch?: () => void;
	/** A tablet is connected: drawing happens there, in place of Sketch. */
	onTablet?: () => void;
	/** Whether drawing is offered is not known yet: its button's room is kept. */
	drawPending?: boolean;
	onPhoto?: () => void;
	onImage?: () => void;
	/** Write the answer in a code editor. */
	code?: { on: boolean; toggle: () => void };
	onSteer?: () => void;
	/** Ask to discard the problem; the host confirms first. */
	onDiscard?: () => void;
	/** Set this problem aside for a shorter one, or for a quick check that the learner knows it (docs/student-tools.md 2). */
	onSwap?: (to: ProblemSwap) => void;
	/** The lines and what is attached to them. */
	children: ReactNode;
	/** Takes the place of the controls: the confidence question, or the tutor's reply. */
	dock?: ReactNode;
	/** A small line above the send row, which stays (the tutor's answer, made small). */
	tab?: ReactNode;
	/** The pictures attached to the answer, above the send row. */
	tray?: ReactNode;
	/** What is being drawn on the tablet, above the send row. */
	drawing?: ReactNode;
	sendLabel: string;
	onSend: () => void;
	sendBlock: string | null;
}) {
	const [open, setOpen] = useState(startOpen);
	const [more, setMore] = useState(false);
	const ways: { testid: string; label: string; icon: ReactNode; onPick: () => void }[] = [
		...(onPhoto ? [{ testid: "phone-photo", label: "Take a photo", icon: <CameraIcon />, onPick: onPhoto }] : []),
		...(onImage ? [{ testid: "phone-image", label: "Add an image", icon: <ImageIcon />, onPick: onImage }] : []),
		...(code ? [{ testid: "phone-code", label: code.on ? "Write as text" : "Write as code", icon: <CodeIcon />, onPick: code.toggle }] : []),
		...(onSteer ? [{ testid: "phone-steer", label: "Tell the tutor", icon: <MessageSquareIcon />, onPick: onSteer }] : []),
		...(onSwap ? [
			{ testid: "phone-shorter", label: "Make it shorter", icon: <ScissorsIcon />, onPick: () => onSwap("shorter") },
			{ testid: "phone-known", label: "I know this", icon: <FastForwardIcon />, onPick: () => onSwap("known") },
		] : []),
		...(onDiscard ? [{ testid: "phone-discard", label: "Discard problem", icon: <Trash2Icon />, onPick: onDiscard }] : []),
	];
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
				{(onSketch || drawPending) && !onTablet && (
					<Button type="button" variant="ghost" data-testid="phone-sketch" onClick={onSketch} className={cn("px-3", !onSketch && "invisible")}>
						<PenLineIcon />
						Sketch
					</Button>
				)}
			</header>
			<div className="min-h-0 flex-1 overflow-y-auto px-3 pb-6">
				<Leave>{open && <div data-motion="fold">
					<section data-testid="phone-problem" className="lh-prose mb-3 rounded-[24px] bg-container-low px-5 py-4">
						<ClarifyWording messageId={passage?.messageId} callId={passage?.callId} dock><FigureFirst text={statement} which="first" /></ClarifyWording>
						{lessonText?.trim() && (
							<details data-testid="phone-lesson-text" className="mt-3 rounded-2xl bg-container px-4 py-2 text-sm text-muted-foreground">
								<summary className="lh-touch flex cursor-pointer items-center font-semibold">Lesson text</summary>
								<div className="mt-2 pb-2"><MessageResponse className="h-auto">{repairMathForDisplay(lessonText)}</MessageResponse></div>
							</details>
						)}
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
			{!dock && tray}
			{!dock && drawing && <div className="shrink-0 px-3 pb-2">{drawing}</div>}
			<Leave>{dock && <div data-motion="up" className="z-10 max-h-[70%] shrink-0 overflow-y-auto data-leaving:absolute data-leaving:inset-x-0 data-leaving:bottom-0">{dock}</div>}</Leave>
			{!dock && (
				<footer className="shrink-0 rounded-t-[24px] bg-container-low px-3 pt-2.5 pb-3">
					<Leave>{more && <div data-motion="fold">
						<div data-testid="phone-more" className="grid grid-cols-2 gap-1.5 pb-2.5">
							{ways.map((way) => (
								<button key={way.testid} type="button" data-testid={way.testid} onClick={() => { setMore(false); way.onPick(); }} className="lh-press flex min-h-12 items-center gap-2.5 rounded-2xl bg-container-high px-3.5 text-left text-[15px] font-medium [&_svg]:size-[18px] [&_svg]:shrink-0 [&_svg]:text-muted-foreground">
									{way.icon}
									{way.label}
								</button>
							))}
						</div>
					</div>}</Leave>
					<div className="flex items-center gap-2">
						{ways.length > 0 && (
							<button type="button" data-testid="phone-more-button" aria-label="More ways to answer" aria-expanded={more} onClick={() => setMore((on) => !on)} className="lh-press grid size-12 shrink-0 place-items-center rounded-full bg-container-high text-foreground active:rounded-xl aria-expanded:bg-primary-container aria-expanded:text-on-primary-container">
								<PlusIcon className="size-5" />
							</button>
						)}
						<DictateButton className="lh-press grid size-12 shrink-0 place-items-center rounded-full bg-container-high text-foreground active:rounded-xl" />
						{hint && (
							<Button type="button" variant="secondary" size="lg" data-testid="phone-hint-button" disabled={hint.disabled || hint.busy} onClick={hint.ask} className="px-3.5">
								<LightbulbIcon className={cn(hint.busy && "animate-pulse")} />
								Hint
							</Button>
						)}
						<Button type="button" size="lg" data-testid="phone-send" aria-disabled={sendBlock !== null} title={sendBlock ?? undefined} onClick={onSend} className={cn("min-w-0 flex-1 px-3", sendBlock !== null && "opacity-50")}>
							{sendLabel === "Check my work" ? "Check" : sendLabel}
						</Button>
					</div>
				</footer>
			)}
		</div>
	);
}
