"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { ArrowRightIcon, CornerDownLeftIcon, SquareIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { ComposerEdge } from "@/components/composer-edge";
import { enterSends } from "@/components/enter-submits";
import { useServerReachable } from "@/components/server-events";
import { PathInput } from "@/components/path-input";
import { AttachFilesButton } from "@/components/attach-files-button";
import { useOptionalInteractionLayers } from "./interaction-layers";
import { isInteractionScopeEligible } from "./plugin-input-focus";
import { useEnterSubmits } from "./enter-submits";
import { LearnerImageStrip, useLearnerImageClipboard, type LearnerImageClipboard } from "./learner-image-clipboard";
import type { CaptureClipboardSubmission } from "./plugin-submission-adapters";

/**
 * The chat composer — content row ONLY (the persistent rounded shell lives in
 * the chat view's overlay, so the shell can later morph chat → question
 * without remounting).
 *
 * Shapes follow Material 3 (owner, 2026-12-18): the shell is 16dp, buttons
 * are 40dp full pills (.m3-button / .m3-icon-button in globals.css).
 */
/** What one Enter press does, in precedence order: stop a busy stream,
 *  otherwise send the message, otherwise — practice sessions only — fire
 *  the next-problem signal while the between-problems pause is live
 *  (owner round 16: Enter on an EMPTY composer is the go-ahead; typing
 *  anything makes Enter a send again). Pure so the static-render harness
 *  can pin the decision (key events can't be simulated in
 *  renderToStaticMarkup). */
export function enterAction(state: {
	busy: boolean;
	canSend: boolean;
	/** The between-problems pause is live: practice session, nothing
	 *  active, no turn/compaction in flight (the caller's fold). */
	nextProblem?: boolean;
}): "stop" | "send" | "next" | "none" {
	// Composer steering (owner arc 2026-10-03): while a turn runs, typed
	// text makes Enter a STEER (the queue-and-redirect send); Enter with
	// an empty composer stays the stop shortcut. The button itself keeps
	// the square — Stop stays one click away at all times.
	if (state.busy) return state.canSend ? "send" : "stop";
	if (state.canSend) return "send";
	if (state.nextProblem) return "next";
	return "none";
}

/**
 * Session composer with local keystroke state. The owning Chat keeps the
 * current draft in a ref for send/dictation, so typing doesn't rerender the
 * transcript; revision signals explicit parent-driven draft resets.
 */
export function ChatSessionComposer({
	busy,
	value,
	revision,
	onChange,
	onSend,
	onStop,
	sendAllowed,
	dictationActive,
	autoFocus,
	inputRef,
	onEscape,
	placeholder,
	nextProblem,
	onNext,
	planContinue,
	onPlanContinue,
	edge,
	pendingInput = false,
	clipboard,
}: {
	busy: boolean;
	value: string;
	revision: number;
	onChange: (value: string) => void;
	onSend: () => void;
	onStop: () => void;
	sendAllowed: boolean;
	dictationActive: boolean;
	autoFocus?: boolean;
	inputRef?: React.RefObject<HTMLDivElement | null>;
	onEscape?: () => void;
	placeholder?: string;
	nextProblem?: boolean;
	onNext?: () => void;
	/** The plan stands and teaching has not begun: the Continue chip. */
	planContinue?: boolean;
	onPlanContinue?: () => void;
	/** The fork's composer edge (see Composer). */
	edge?: { chatId?: string; mic?: React.ReactNode };
	/** A plugin adapter has input waiting (images): an empty draft may still be sent. */
	pendingInput?: boolean;
	clipboard?: LearnerImageClipboard;
}) {
	const [draft, setDraft] = useState(value);
	useLayoutEffect(() => { setDraft(value); }, [revision, value]);
	// Send waits while the server is not reachable (it is starting again after the Android app rested it): the text can be typed meanwhile.
	const reachable = useServerReachable();
	const canSend = reachable && (draft.trim().length > 0 || dictationActive || pendingInput);
	const applyDraft = useCallback((next: string) => {
		setDraft(next);
		onChange(next);
	}, [onChange]);

	return (
		<Composer
			busy={busy}
			value={draft}
			onChange={applyDraft}
			onSend={onSend}
			onStop={onStop}
			canSend={canSend}
			sendAllowed={sendAllowed}
			autoFocus={autoFocus}
			inputRef={inputRef}
			onEscape={onEscape}
			placeholder={reachable ? placeholder : "Starting the server…"}
			nextProblem={nextProblem}
			onNext={onNext}
			planContinue={planContinue}
			onPlanContinue={onPlanContinue}
			edge={edge}
			clipboard={clipboard}
		/>
	);
}

export function Composer({
	busy,
	value,
	onChange,
	onSend,
	onStop,
	canSend: canSendWithoutImages,
	sendAllowed = true,
	starting = false,
	sendLabel = "Send",
	autoFocus,
	inputRef,
	onEscape,
	placeholder = "Ask, answer, or steer the lesson…",
	nextProblem = false,
	onNext,
	planContinue = false,
	onPlanContinue,
	edge,
	defaultDropTarget = true,
	fileInsertion = true,
	clipboard,
	mainAction = true,
}: {
	busy: boolean;
	value: string;
	onChange: (v: string) => void;
	onSend: (captureImages?: CaptureClipboardSubmission) => void;
	onStop: () => void;
	canSend: boolean;
	sendAllowed?: boolean;
	/** Session creation locks the source snapshot until navigation or refusal. */
	starting?: boolean;
	sendLabel?: string;
	autoFocus?: boolean;
	/** The page's handle to the textarea — the dictation-end focus (owner,
	 *  2026-10-01): a run ending hands the cursor to the bare composer. */
	inputRef?: React.RefObject<HTMLDivElement | null>;
	/** Escape while a dictation runs stops it (STT wave, 2026-09-17). No-op
	 *  when absent — Esc otherwise means nothing in the composer. */
	onEscape?: () => void;
	/** The textarea's placeholder (owner refinement round, 2026-09-24):
	 *  active sessions read "Ask, answer, or steer the lesson…"; the fresh
	 *  new-session page asks the graph view's opening question instead. */
	placeholder?: string;
	/** The practice pause is live (owner round 16): Enter on the empty
	 *  composer fires the next-problem signal instead of doing nothing —
	 *  the keyboard-first move-on. */
	nextProblem?: boolean;
	/** The signal's dispatcher (send({type:"next"})) — the chip and the
	 *  empty-Enter share it. */
	onNext?: () => void;
	/** The plan stands and teaching has not begun: an empty composer morphs
	 *  the button into Continue, which sends the learner's go-ahead. */
	planContinue?: boolean;
	onPlanContinue?: () => void;
	/** The shell's bottom edge (owner, 2026-10-25 — composer-edge.tsx):
	 *  present → the textarea takes the full width and the edge row below
	 *  it carries sources, language, the mic, and the send button. */
	edge?: { chatId?: string; mic?: React.ReactNode };
	/** Neutral plugin composers opt out without changing core defaults. */
	defaultDropTarget?: boolean;
	fileInsertion?: boolean;
	/** Learner composers paste by default. Chat retains its draft above the
	 * morphing dock; the plugin-only composer explicitly opts out. */
	clipboard?: LearnerImageClipboard | false;
	/** Whether Enter from elsewhere on the page sends from this composer. */
	mainAction?: boolean;
}) {
	const controller = useOptionalInteractionLayers();
	const local = useLearnerImageClipboard(clipboard === undefined && !starting);
	const images = clipboard === false ? undefined : clipboard ?? local;
	const canSend = sendAllowed && (canSendWithoutImages || !!images?.images.length);
	const act = () => {
		if (starting) return;
		const action = enterAction({ busy, canSend, nextProblem });
		if (action === "stop") onStop();
		else if (action === "send") onSend(images?.capture);
		else if (action === "next") onNext?.();
	};
	const planChip = planContinue && !nextProblem && !busy && !canSend;
	const submit = planChip ? (
		<button
			type="button"
			data-testid="plan-continue-button"
			aria-label="Continue"
			// preventDefault: the go-ahead makes the turn busy inside this same click, and React then turns this very
			// element into the submit button below (Stop). Without it the browser finishes the click by submitting the
			// form, which reads as Stop and opens the abort-turn popup (owner report, 2026-11-12).
			onClick={(e) => {
				e.preventDefault();
				onPlanContinue?.();
			}}
			className="lh-press m3-button m3-label m3-target flex shrink-0 items-center justify-center gap-2 bg-primary pl-4 pr-3 text-primary-foreground hover:bg-primary/90"
		>
			Continue
			<ArrowRightIcon className="size-4" />
		</button>
	) : nextProblem && !busy && !canSend ? (
		<button
			type="submit"
			data-testid="next-problem-button"
			aria-label="Next problem"
			className="lh-press m3-button m3-label m3-target flex shrink-0 items-center justify-center gap-2 bg-primary pl-4 pr-3 text-primary-foreground hover:bg-primary/90"
		>
			Next problem
			<ArrowRightIcon className="size-4" />
		</button>
	) : (
		<button
			type="submit"
			aria-label={busy && !canSend ? "Stop" : sendLabel}
			disabled={starting || (!busy && !canSend)}
			className={cn(
				// Material 3 (owner, 2026-12-18, superseding the 48 dp touch size of 2026-10-29): one 40 dp pill on
				// every screen, a 48 dp hit area, squaring off under the finger. With nothing to send it
				// stays a visible quiet gold tone (gold glyph on 25% gold, about 5:1), not a faded copy of itself.
				"lh-press m3-icon-button m3-target flex shrink-0 items-center justify-center",
				busy && !canSend
					? "bg-secondary text-foreground hover:bg-accent"
					: "bg-primary text-primary-foreground hover:opacity-90 disabled:bg-primary/25 disabled:text-primary",
			)}
		>
			{busy && !canSend ? <SquareIcon className="size-4" /> : <CornerDownLeftIcon className="size-5" />}
		</button>
	);
	const ownInputRef = useRef<HTMLDivElement>(null);
	const editorRef = inputRef ?? ownInputRef;
	const formRef = useRef<HTMLFormElement>(null);
	// Enter from elsewhere does what Enter here would, but never presses Stop.
	useEnterSubmits(() => {
		const action = enterAction({ busy, canSend, nextProblem });
		if (starting || action === "stop" || action === "none") return false;
		act();
	}, formRef, { rank: "compose", enabled: mainAction });
	return (
		<form
			ref={formRef}
			data-testid="composer"
			aria-busy={starting || undefined}
			inert={starting || undefined}
			className={edge ? "flex flex-col gap-0.5 p-1.5" : "flex flex-col gap-1.5 p-1.5"}
			onSubmit={(e) => {
				e.preventDefault();
				act();
			}}
		>
			{images && <LearnerImageStrip clipboard={images} />}
			<div className={edge ? "flex flex-col gap-0.5" : "flex items-end gap-1.5"}>
			<PathInput
				ref={editorRef}
				value={value}
				onValueChange={onChange}
				onPasteImages={images?.onPasteImages}
				defaultDropTarget={defaultDropTarget}
				fileInsertion={fileInsertion}
				onKeyDown={(e) => {
					if (!isInteractionScopeEligible(e.currentTarget, controller)) return;
					// Esc ends dictation before anything else Esc might someday mean
					// here (the dictate decisions: click-again or Esc to stop).
					// stopPropagation claims the Esc (keyboard wave A): the
					// window-level chain must not also abort a turn under us.
					if (e.key === "Escape" && onEscape) {
						controller?.claimEscape(e);
						e.preventDefault();
						e.stopPropagation();
						onEscape();
						return;
					}
					// Chat convention: Enter sends, Shift+Enter is a newline.
					// ⌘/Ctrl+Enter also sends — the universal submit shortcut
					// across every input in the app (thinking field, answers).
					if (enterSends(e)) {
						e.preventDefault();
						act();
					}
				}}
				placeholder={placeholder}
				autoFocus={autoFocus}
				className={cn(
					"field-sizing-content lh-input max-h-48 min-h-10 min-w-0 resize-none bg-transparent px-2.5 py-2 outline-none placeholder:text-muted-foreground",
					edge ? "w-full" : "flex-1",
				)}
			/>
			{/* The button follows the text (owner report 2026-10-03): while
				 a turn runs WITH text typed it stays the SEND affordance
				 (click = steer — steering must be clickable, not Enter-only);
				 only an empty composer morphs it to Stop. ESC keeps its
				 confirm-popup abort in every state, so stop is never
				 unreachable. No tooltip — the ↵ glyph is the affordance
				 (owner, subtlety round 2026-09-25).

				 THE NEXT MORPH (owner round 16 refinement, 2026-10-06): an
				 empty composer in the practice pause morphs the button into
				 a wide NEXT PROBLEM — the affordance IS the button
				 (click and Enter share one lane), and typing anything
				 returns the regular send. In the theme's accent (owner,
				 2026-12-22); it was green. */}
				{edge ? <ComposerEdge chatId={edge.chatId} mic={edge.mic} trailing={submit} leading={<AttachFilesButton editorRef={editorRef} onImages={images?.add} edge />} /> : <><AttachFilesButton editorRef={editorRef} onImages={images?.add} />{submit}</>}
			</div>
		</form>
	);
}
