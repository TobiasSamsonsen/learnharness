"use client";

import { useRef, useState, type ReactNode } from "react";
import { SlidersHorizontalIcon } from "lucide-react";
import { MaterialsControl } from "@/components/materials-control";
import { LanguageControl } from "@/components/language-control";
import { LessonLengthControl } from "@/components/lesson-length-control";
import { DifficultyControl } from "@/components/difficulty-control";
import { MenuShell } from "@/components/menu-shell";
import { Hint } from "@/components/ui/hint";
import { usePopoverDismiss } from "./popover-dismiss.ts";

/**
 * The composer shell's bottom edge (owner, 2026-10-25 — the bottom-bar
 * declutter, "split by scope"): what shapes the CONTENT — the lesson's
 * sources and language — and the mic sit where the learner types; the
 * row beneath the shell keeps only the session's stats and the model.
 *
 * Chat box round (owner, 2026-12-18): the row holds only attach, one
 * Session settings button, the mic and send. Sources, language, lesson length and
 * difficulty live in that button's popover, so the row fits a 360px phone.
 *
 * The composer renders the edge itself (its send button closes the row);
 * the question and practice docks get the standalone row beneath them, so
 * the mic stays where it was while an answer is dictated.
 */

/** The session's content settings as M3 list rows: Sources + language, and lesson length or difficulty on a running session. */
export function ComposerEdgeTools({ chatId }: { chatId?: string }) {
	return (
		<>
			<MaterialsControl chatId={chatId} variant="row" />
			<LanguageControl chatId={chatId} variant="row" />
			{/* Lesson length: a running session only; the new-session screen has its setup panel. */}
			{chatId && <LessonLengthControl chatId={chatId} variant="row" />}
			{/* Difficulty (fork addition, 2026-11-07): a practice session only — the mirror of the length. */}
			{chatId && <DifficultyControl chatId={chatId} variant="row" />}
		</>
	);
}

/** One icon button whose popover holds the session's content settings. */
export function SessionSettingsButton({ chatId }: { chatId?: string }) {
	const [open, setOpen] = useState(false);
	const rootRef = useRef<HTMLDivElement>(null);
	const panelRef = useRef<HTMLDivElement>(null);
	usePopoverDismiss(rootRef, open, () => setOpen(false), { insideRef: panelRef });
	return (
		<div ref={rootRef} className="relative flex items-center" data-testid="session-settings">
			<Hint label="Session settings" side="top">
				<button
					type="button"
					data-testid="session-settings-button"
					aria-label="Session settings"
					aria-expanded={open}
					onClick={() => setOpen((o) => !o)}
					className="lh-press m3-icon-button m3-target flex shrink-0 items-center justify-center text-muted-foreground hover:bg-accent hover:text-foreground aria-expanded:bg-accent aria-expanded:text-foreground"
				>
					<SlidersHorizontalIcon className="size-4" />
				</button>
			</Hint>
			{open && (
				<MenuShell
					anchorRef={rootRef}
					testid="session-settings-menu"
					preferredSide="up"
					align="left"
					highlightOptions={false}
					menuClass="w-72 max-w-[calc(100vw-1rem)] rounded-xl border bg-card p-2 shadow-xl"
				>
					<div ref={panelRef} className="flex flex-col gap-0.5">
						<ComposerEdgeTools chatId={chatId} />
					</div>
				</MenuShell>
			)}
		</div>
	);
}

/** The standalone edge row (beneath a dock): tools left, the mic right.
 *  While recording, the mic's meter fills the free middle. */
export function ComposerEdge({ chatId, mic, trailing, leading }: { chatId?: string; mic?: ReactNode; trailing?: ReactNode; leading?: ReactNode }) {
	return (
		<div data-testid="composer-edge" className="flex min-w-0 items-center gap-1">
			{/* The attach paperclip (upstream v0.5.0), first in the row. */}
			{leading}
			<SessionSettingsButton chatId={chatId} />
			<div className="flex min-w-0 flex-1 items-center justify-end">{mic}</div>
			{trailing}
		</div>
	);
}
