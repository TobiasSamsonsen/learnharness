"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ClipboardEventHandler, type ReactNode } from "react";
import type { ViewReaderRef } from "./session-view-readers";
import { CameraIcon, ChevronRightIcon, CodeIcon, FastForwardIcon, ImageIcon, LightbulbIcon, PenLineIcon, ScissorsIcon, Trash2Icon, XIcon } from "lucide-react";
import { ToolContentResponse } from "@/components/ai-elements/message";
import { appStands, growPage } from "@/components/motion/page-turn";
import { RichLine } from "@/components/rich-text";
import { ClarifyWording } from "@/components/clarify-wording";
import { Button } from "@/components/ui/button";
import { FigureLockContext } from "@/components/figures/figure-stage";
import { AttachmentTray, PageAttachments } from "@/components/workspace/page-attachments";
import { imagesOnPage } from "@/components/fork-switches";
import { ProblemParts, type PartsView } from "@/components/workspace/problem-parts";
import { PhotoError, photoFile, preparePhoto, releasePhoto, type PreparedPhoto } from "@/components/photo-answer";
import { useCamera } from "@/components/use-camera";
import { AnswerMore } from "@/components/answer-more";
import type { ProblemSwap } from "@/components/problem-swap";
import { ConfidenceButtons, DONT_KNOW, SureLabel } from "@/components/confidence-buttons";
import { finishDictation, isDictationActive, joinDictation, useDictationTarget } from "@/components/dictation";
import { enterSends, useEnterSubmits } from "@/components/enter-submits";
import { useOptionalInteractionLayers } from "./interaction-layers";
import { isInteractionScopeEligible } from "./plugin-input-focus";
import { afterPathInputComposition, isPathInputComposing, PathInput } from "@/components/path-input";
import { CodeAnswerField, codeLanguageOf, fencedCodeAnswer } from "@/components/code-answer-field";
import { captureWith, restoreSubmittedText, type CarriedSketch, type PrepareThinkingSubmission } from "./plugin-submission-adapters";
import { adoptRemoteDraft, pagePayload, sendPage, useInk } from "@/components/sketch/ink-memory";
import { localClientId } from "@/components/sketch/ink-drafts";
import { useOptionalServerEvent } from "@/components/server-events";
import { isCompanionTablet } from "@/components/companion-client";
import { useTakeOverCheck } from "@/components/companion-check";
import { tabletModeWay, useTabletPen } from "@/components/companion-mode";
import { useCompanion } from "@/components/companion-provider";
import { useKeptPage } from "@/components/sketch/kept-page";
import { hintLabel, useHints } from "@/components/use-hints";
import { SketchView } from "@/components/sketch/sketch-view";
import { ATTACH_IMAGES_EVENT, LearnerImageStrip, useLearnerImageClipboard } from "./learner-image-clipboard";
import { useDeviceLayout } from "@/components/workspace/use-device-layout";
import { fetchWorkDraft, readWorkDraft, writeWorkDraft } from "@/components/workspace/work-draft";
import type { SureMark, WorkReply } from "@/components/workspace/reply-card";
import { cn } from "@/lib/utils";
import { activePartOf, CONFIDENCE_STOPS, problemPartsOf, repairMathForDisplay, SketchPayloadError, type SketchPayload, type SketchRef } from "@/src/core";

const NO_PARTS: ReadonlySet<string> = new Set();

/**
 * The practice dock (practice sessions, owner design 2026-10-04): an
 * ACTIVE problem replaces the chat composer — the persistent bottom blob
 * morphs into the problem. The agent's statement above; the learner's
 * half below — "Your thinking", a labeled field with ONE Send button
 * (owner round 2, 2026-10-05): Enter sends, Shift+Enter makes a newline.
 * There are no lanes — whether a submission claims an answer is apparent
 * from the thinking itself; the agent reads it. One problem may carry
 * many submissions; each starts a turn.
 *
 * Collapse (scroll-up → slim bar) is owned by the DockOverlay; this
 * component is content only, and the expanded form stays MOUNTED while
 * collapsed (hidden) so a half-written trace survives scrolling.
 *
 * The commitment (modelSolution, decisionPoints, …) rides the tool call's
 * arguments and is NOT rendered here — only the statement is the
 * learner's. Esc dismisses the problem (the layered-Esc chain; the
 * confirm dialog then the silent route) — claimed by the page, not here.
 */

/** What the confidence buttons add to a submission: how sure the learner is (a CONFIDENCE_STOPS value), or that they pressed
 *  "I don't know" and claim no answer (owner, 2026-10-28). */
export type ThinkingMark = { confidence?: number; dontKnow?: true; /** Check the lines so far; no answer yet. */ unfinished?: true; /** The part the check is for. */ part?: string };

export interface PracticeDockProps {
	viewReader?: ViewReaderRef<string>;
	/** The active problem's tool-call id (submissions target it). */
	problemCallId: string;
	/** The native message the problem sits in: with it the statement is markable for "Ask about this" (owner, 2026-11-06). */
	messageId?: string;
	/** A follow-up card about the statement is open: only the statement shows (the learner's half stays mounted, hidden). */
	wordingOnly?: boolean;
	/** The pose's arguments — only the statement is the learner's (the
	 *  mode badge would edge toward announcing the target; dropped). */
	input: { statement: string; code?: string; parts?: unknown };
	/** The labels of the parts the tutor has marked done. */
	partsDone?: ReadonlySet<string>;
	/** Collapse state, owned by the DockOverlay. */
	expanded: boolean;
	onExpand: () => void;
	/** text — POST {type:"thinking"} (one lane; the register is read from
	 *  the text). A sketch submit (Android plan M1) adds the handwriting;
	 *  its text may then be empty. `sketchRef` re-sends the problem's kept
	 *  page by id (no new ink). `mark` is the confidence button pressed with it. */
	onSubmit: (text: string, sketch?: SketchPayload, sketchRef?: string, mark?: ThinkingMark, onAccepted?: () => void) => Promise<boolean> | void;
	/** The host's capture step for a thinking that carries more than text (a plugin adapter's images). It runs inside
	 *  the confidence-first flow: the confidence press (`mark`) rides along, and the field clears once the host accepts. */
	onPrepareSubmission?: PrepareThinkingSubmission;
	/** Host-owned alternative editor (a plugin problem's). The native statement/thinking/controls stay shared; its
	 *  submission goes straight through its own `prepare`, with no confidence step. */
	customInput?: {
		editor: ReactNode;
		thinking: string;
		onThinkingChange(value: string): void;
		ready: boolean;
		prepare: PrepareThinkingSubmission;
	};
	/** Images are waiting to go with the thinking (so an empty text may still be sent). */
	hasPendingInput?: boolean;
	preparing?: boolean;
	/** The chat (the kept page's strokes are fetched from it after a reload). A plugin problem's dock has no kept page. */
	chatId?: string;
	/** The problem's newest sketch — its kept page (M3). */
	keptSketch?: SketchRef | null;
	/** The session's model reads images — "Open in sketch" shows only then
	 *  (a text-only model would silently drop the pages). */
	sketchAvailable?: boolean;
	/** Whether it does is not known yet: the page keeps the room for its drawing buttons. */
	sketchPending?: boolean;
	/** Escape in the thinking field stops dictation (threaded from the page). */
	onEscape?: () => void;
	/** Compaction is running for this chat (owner round 14): the thinking
	 *  POST would block on the server's compaction gate — disable submit
	 *  and say so in the hint row. The server registry is the real gate;
	 *  this is the affordance. */
	compactionRunning?: boolean;
	/** The session's microphone, in the box's bottom row. */
	mic?: ReactNode;
	/** The tutor's answer to the newest submission, for the problem page (2026-12-22). */
	reply?: WorkReply | null;
	/** The page opened or was closed by the learner: the chat shows the solution where the page was. */
	onPage?: (open: boolean) => void;
	/** Ask to discard the problem (the host confirms first): the way out for a finger, where Esc is one for a keyboard. */
	onDiscard?: () => void;
	/** Set this problem aside for a shorter one, or for a quick check that the learner knows it (docs/student-tools.md 2). */
	onSwap?: (to: ProblemSwap) => void;
}

export function PracticeDock({
	viewReader,
	problemCallId,
	messageId,
	wordingOnly = false,
	input,
	expanded,
	onExpand,
	onSubmit,
	onPrepareSubmission,
	customInput,
	hasPendingInput = false,
	preparing = false,
	chatId,
	keptSketch = null,
	onEscape,
	compactionRunning = false,
	sketchAvailable = false,
	sketchPending = false,
	reply = null,
	partsDone = NO_PARTS,
	onPage,
	onDiscard,
	onSwap,
	mic,
}: PracticeDockProps) {
	// THE PARTS (owner, 2026-12-22): the check is for the part being worked on, the learner's choice while it is open
	const partList = customInput ? [] : problemPartsOf(input);
	const [chosenPart, setChosenPart] = useState<{ problem: string; label: string } | null>(null);
	const activePart = activePartOf(partList, partsDone, chosenPart?.problem === problemCallId ? chosenPart.label : null);
	const parts: PartsView | undefined = partList.length > 0 ? { list: partList, done: partsDone, active: activePart, onPick: (label) => setChosenPart({ problem: problemCallId, label }) } : undefined;
	const forPart = <M extends ThinkingMark>(mark: M): M & { part?: string } => (activePart ? { part: activePart, ...mark } : mark);
	const controller = useOptionalInteractionLayers();
	const clipboard = useLearnerImageClipboard(Boolean(expanded && onPrepareSubmission && !customInput), undefined, undefined, true);
	const rootRef = useRef<HTMLElement>(null);
	// typed work is kept per problem, like ink: a reload, a closed tab or a restarted app loses nothing (2026-12-22)
	const [nativeThinking, setNativeThinking] = useState("");
	useEffect(() => {
		// after mount: the page's first render cannot know this device's drafts
		if (custom.current) return;
		const restore = (kept: string) => {
			if (kept !== "" && thinkingRef.current === "") { thinkingRef.current = kept; setNativeThinking(kept); }
		};
		const kept = readWorkDraft(problemCallId);
		if (kept !== "") return restore(kept);
		let current = true;
		const typedSince = editRevision.current;
		void fetchWorkDraft(problemCallId).then((text) => { if (current && editRevision.current === typedSince) restore(text); });
		return () => { current = false; };
	}, [problemCallId]);
	const custom = useRef(customInput); custom.current = customInput;
	const thinking = customInput ? customInput.thinking : nativeThinking;
	const setThinking = (value: string) => { if (custom.current) custom.current.onThinkingChange(value); else { setNativeThinking(value); writeWorkDraft(problemCallId, value); } };
	// Coming from another page, a waiting problem's page is there at once: the card that was pressed grows into it.
	const companion = useCompanion();
	const [sketching, setSketchingState] = useState(() => appStands() && !customInput && expanded && !(companion.tablet && (companion.mode !== "sketch" || sketchPending)));
	const onPageRef = useRef(onPage); onPageRef.current = onPage;
	const setSketching = (open: boolean) => {
		if (open === sketching) return;
		void growPage(open, () => setSketchingState(open));
		onPageRef.current?.(open);
	};
	// THE PROBLEM PAGE opens by itself (owner, 2026-12-22, D12): every problem is worked on a page of its own, whatever its
	// length. Closed by the learner, it stays closed for that problem; the dock's button opens it again.
	const layout = useDeviceLayout();
	const closedFor = useRef<string | null>(null);
	useEffect(() => {
		if (customInput || !expanded || closedFor.current === problemCallId) return;
		// a connected tablet: only in Sketch, and then with the pen (below) once the model is known to read it; typing never shows first
		if (isCompanionTablet() && (companion.mode !== "sketch" || sketchAvailable || sketchPending)) return;
		if (!sketching) void growPage(true, () => setSketchingState(true));
		onPageRef.current?.(true);
	}, [problemCallId, expanded, customInput, companion.mode, sketchPending]);
	const closePage = () => {
		closedFor.current = problemCallId;
		companion.closePen(problemCallId);
		setSketching(false);
	};
	// Submit has been pressed: the confidence buttons stand in for it until one is pressed (owner, 2026-10-28)
	const [asking, setAsking] = useState(false);
	// The kept page (M3): the problem's earlier sketch plus unsent ink. A
	// text submit attaches them (the chip) unless the learner removed it.
	const { kept, status: keptStatus } = useKeptPage(chatId ?? "", problemCallId, keptSketch);
	const ink = useInk(problemCallId);
	const { hasTablet } = companion;
	useOptionalServerEvent("ink-draft-changed", (e) => {
		if (e.key === problemCallId && e.clientId !== localClientId()) void adoptRemoteDraft(problemCallId, e.deleted, e.sent);
	});
	const [detached, setDetached] = useState(false);
	useTabletPen({
		key: problemCallId,
		canDraw: sketchAvailable && !customInput,
		shown: expanded,
		open: () => {
			if (!expanded) onExpand();
			setDetached(false);
			if (sketching) onPageRef.current?.(true);
			else setSketching(true);
		},
		close: () => setSketching(false),
	});
	// Dropping unsent ink from an answer takes two taps: a stray tap must not send the work away (owner, 2026-11-15)
	const [confirmDetach, setConfirmDetach] = useState(false);
	const [sketchError, setSketchError] = useState<string | null>(null);
	// A photo of the work (M17): taken with the camera, sent as its own sketch page; it wins over unsent ink (the ink stays)
	const [photo, setPhoto] = useState<PreparedPhoto | null>(null);
	useEffect(() => () => releasePhoto(photo), [photo]);
	const camera = useCamera((files) => {
		if (files.length === 0) return;
		setSketchError(null);
		Promise.all(files.map(preparePhoto)).then((taken) => {
			// the first photo is the page the tutor reads; every later one goes beside it, never instead of it
			const beside = onPrepareSubmission ? taken.slice(photo ? 0 : 1) : [];
			if (!photo || !onPrepareSubmission) setPhoto(taken[0]!);
			if (beside.length > 0) addImages(beside.map(photoFile));
			beside.forEach(releasePhoto);
		}).catch((err: unknown) => setSketchError(err instanceof PhotoError ? err.message : "The photo could not be used."));
	});
	const attach = sketchAvailable && !detached && (ink.strokes.length > 0 || keptSketch !== null);
	// Ref MIRRORS the field ("nothing gets lost", the question-dock
	// discipline): a submit resuming after `await finishDictation()` reads
	// the tail, never a stale closure.
	const thinkingRef = useRef(thinking); thinkingRef.current = thinking;
	/** The thinking written in the code editor (owner, 2026-12-13, as on recall): on when the tutor's pose sets `code`, or by
	 *  the learner's Code toggle; it replaces the field and goes out as a fenced block. A plugin problem's own editor has none. */
	const codeOffered = !customInput;
	const [codeMode, setCodeMode] = useState(() => codeOffered && !!input.code?.trim());
	// A new problem in the same dock starts from its own pose's choice.
	const [codeFor, setCodeFor] = useState(problemCallId);
	if (codeFor !== problemCallId) {
		setCodeFor(problemCallId);
		setCodeMode(codeOffered && !!input.code?.trim());
	}
	const codeLanguage = codeLanguageOf(typeof input.code === "string" ? input.code : undefined, typeof input.statement === "string" ? input.statement : undefined);
	/** The text a submission carries: in code mode, the editor's content as a fenced block. */
	const outgoing = (raw: string) => (codeMode ? fencedCodeAnswer(raw, codeLanguage) : raw.trim());
	// HINTS (owner, 2026-11-17 — core/hints.ts): up to three from the button, sized by the tutor and written into the chat; a hint
	// reads the learner's current ink. The same controller feeds the sketch view's button. A plugin problem's own editor has none.
	const hintCtl = useHints({ callId: problemCallId, kind: "practice", offered: !customInput, thinking: () => thinkingRef.current, blocked: compactionRunning || preparing });
	const editRevision = useRef(0);
	const inputRef = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (!viewReader) return;
		const read = () => thinkingRef.current;
		viewReader.current = read;
		return () => { if (viewReader.current === read) viewReader.current = null; };
	}, [viewReader]);

	useDictationTarget(
		useCallback(
			(t: string, withdraw?: boolean) => {
				const v = joinDictation(thinkingRef.current, t, withdraw);
				thinkingRef.current = v; editRevision.current++;
				setThinking(v);
			},
			[],
		),
		true,
	);

	useLayoutEffect(() => { viewReader?.changed?.(); }, [viewReader, thinking]);

	/** Hand the thinking to the host's capture step (upstream: a plugin's editor or adapter); `mark` is the confidence pressed. */
	const runPrepare = async (prepare: PrepareThinkingSubmission, mark?: ThinkingMark, carried?: CarriedSketch, extra: readonly File[] = []): Promise<boolean> => {
		let capturedRevision = editRevision.current;
		const read = () => (customInput ? thinkingRef.current : thinkingRef.current.trim());
		return (await prepare(() => { capturedRevision = editRevision.current; return read(); }, captured => {
			if (isPathInputComposing(inputRef.current) || editRevision.current !== capturedRevision || read() !== captured) return;
			const previous = thinkingRef.current;
			thinkingRef.current = "";
			setThinking("");
			return settled => afterPathInputComposition(inputRef.current, () => {
				thinkingRef.current = restoreSubmittedText(previous, thinkingRef.current);
				setThinking(thinkingRef.current);
				settled();
			});
		}, customInput ? undefined : extra.length > 0 ? captureWith(clipboard.capture, extra) : clipboard.capture, mark, carried)) ?? true;
	};

	/** Submit (the button, or Enter). A plugin's own editor goes straight through its prepare; the native field asks for the
	 *  confidence first: the text must exist, then the confidence buttons take its place. */
	const submit = () => {
		if (compactionRunning || preparing) return;
		if (customInput) {
			if (!customInput.ready) return;
			void runPrepare(customInput.prepare);
			return;
		}
		if (thinkingRef.current.trim().length === 0 && !photo && !hasPendingInput && !clipboard.images.length) return;
		setAsking(true);
	};

	/** The send itself, once a confidence button (or "I don't know") has been pressed. */
	const send = (pressed: ThinkingMark) => {
		if (compactionRunning || preparing) return;
		const mark = forPart(pressed);
		const text = outgoing(thinkingRef.current);
		if (text.length === 0 && !photo && !hasPendingInput && !clipboard.images.length) return;
		setAsking(false);
		const hasInk = attach && (ink.strokes.length > 0 || keptSketch !== null);
		const newInk = attach && ink.strokes.length > 0;
		// Pasted clipboard images (upstream) ride the same host capture step as an adapter's images; a sketch, a kept page or a
		// photo goes with them (owner, 2026-12-22). A photo beside new ink is one of the images.
		const hasImages = hasPendingInput || clipboard.images.length > 0 || (photo !== null && newInk);
		if (onPrepareSubmission && !photo && !hasInk) {
			void runPrepare(onPrepareSubmission, mark);
			return;
		}
		if (onPrepareSubmission && hasImages && !newInk) {
			setSketchError(null);
			const taken = photo;
			void runPrepare(onPrepareSubmission, mark, taken ? { sketch: taken.payload } : { sketchRef: keptSketch!.id }).then((sent) => {
				if (sent && taken) setPhoto((now) => (now === taken ? null : now));
			});
			return;
		}
		if (photo && !newInk) {
			// a photo answer: no ink to fold into a kept page, nothing to retry client-side
			setSketchError(null);
			thinkingRef.current = "";
			setThinking("");
			setPhoto(null);
			void onSubmit(text, photo.payload, undefined, mark);
			return;
		}
		let payload: SketchPayload | undefined;
		if (attach && ink.strokes.length > 0) {
			if (keptStatus === "loading") {
				// the earlier page is still on its way: say so, never ignore the press in silence
				setSketchError("Your earlier page is still loading. Try again in a moment.");
				return;
			}
			try {
				payload = pagePayload(kept, ink.strokes, undefined, ink.thawed !== undefined);
			} catch (err) {
				if (!(err instanceof SketchPayloadError)) throw err;
				setSketchError(err.message);
				return;
			}
		}
		setSketchError(null);
		if (payload && hasImages && onPrepareSubmission) {
			const page = payload, taken = photo;
			void sendPage(problemCallId, page, ink.strokes, (onAccepted) => runPrepare(onPrepareSubmission, mark, { sketch: page, onAccepted }, taken ? [photoFile(taken)] : [])).then((sent) => {
				if (sent && taken) setPhoto((now) => (now === taken ? null : now));
			});
			return;
		}
		thinkingRef.current = "";
		setThinking("");
		if (payload) {
			// The ink folds into the kept page once the server accepts it.
			const unsent = ink.strokes;
			void sendPage(problemCallId, payload, unsent, async (accepted) => (await onSubmit(text, payload, undefined, mark, accepted)) ?? true);
		} else if (attach && keptSketch) onSubmit(text, undefined, keptSketch.id, mark);
		else onSubmit(text, undefined, undefined, mark);
	};

	/* The sketch submit: the thinking's dictated tail lands first (the
	 * question dock's finish-dictation discipline), then text + sketch go
	 * out as one submission. */
	/** The problem page's send. The page and the typed lines stay: the next check carries them again, corrected. */
	const sendWork = async (pressed: SureMark, sketch?: SketchPayload, onAccepted?: () => void): Promise<boolean> => {
		if (compactionRunning || preparing) return false;
		const mark = forPart(pressed);
		if (isDictationActive()) await finishDictation();
		setSketchError(null);
		const text = outgoing(thinkingRef.current);
		// One check has one page of handwriting: the ink when there is new ink, else a photo of the work. A photo taken beside
		// ink goes along as an image (owner, 2026-12-22, F13).
		const page = sketch ?? photo?.payload;
		if (onPrepareSubmission && (clipboard.images.length > 0 || (sketch && photo))) {
			const taken = photo;
			const captureImages = sketch && taken ? captureWith(clipboard.capture, [photoFile(taken)]) : clipboard.capture;
			const sent = (await onPrepareSubmission(() => outgoing(thinkingRef.current), () => {}, captureImages, mark, page ? { sketch: page, ...(sketch && onAccepted ? { onAccepted } : {}) } : undefined)) ?? true;
			if (sent && taken) setPhoto((now) => (now === taken ? null : now));
			return sent;
		}
		if (!sketch && photo) {
			setPhoto(null);
			return (await onSubmit(text, photo.payload, undefined, mark)) ?? true;
		}
		return (await onSubmit(text, sketch, undefined, mark, onAccepted)) ?? true;
	};
	// Check on a connected tablet: this window has the typed lines, so it sends them together with the drawing
	useTakeOverCheck(problemCallId, !customInput && sketchAvailable && !compactionRunning && !preparing && !reply?.busy && keptStatus !== "loading", async (mark, sketch, onAccepted) => {
		const sent = await sendWork(mark, sketch, onAccepted);
		if (sent && !sketching) { thinkingRef.current = ""; setThinking(""); } // sent from the box: it empties, as after its own Check
		return sent;
	});
	const imageInput = useRef<HTMLInputElement>(null);
	const addImages = (files: File[]) => window.dispatchEvent(new CustomEvent(ATTACH_IMAGES_EVENT, { detail: files }));
	/* ENTER SUBMITS FROM ANYWHERE (owner round 6, 2026-10-05): dictation
	 * means the field is often never focused — the window-level Enter
	 * (typing surfaces and buttons excluded) submits the trace. Mounted
	 * while the dock is — collapsed bar included (the trace survives). */
	useEnterSubmits(submit, rootRef);

	/* ── the collapsed bar ── */
	const bar = (
			<button
				ref={element => { if (!customInput) rootRef.current = element; }}
				type="button"
				data-testid="practice-dock-bar"
				onClick={onExpand}
				className="flex w-full cursor-pointer items-center gap-2 px-4 py-3 text-left text-sm text-muted-foreground transition-colors hover:text-foreground"
			>
				<ChevronRightIcon className="size-4 shrink-0 rotate-90" />
				<span className="font-medium">Problem</span>
				{/* The statement's first line, math rendered (owner, 2026-11-12); display-only, so nothing interactive nests in this button. */}
				<RichLine className="flex-1 [--lh-prose-size:var(--text-sm)] [--lh-prose-leading:var(--text-sm--line-height)]">{input.statement}</RichLine>
			</button>
		);
	if (!expanded && !customInput) return bar;

	/* ── the expanded form ── */
	return (
		<div ref={element => { rootRef.current = element; }} data-testid="practice-dock" data-problem={problemCallId} className="@container/dock">
			{!expanded && bar}
			<div hidden={!expanded}>
			{/* The agent's half: the 'Problem' eyebrow (mirroring the quiz
			    cards' label row — owner round, 2026-10-05) + the statement,
			    markdown + LaTeX rendered, capped by the measured column
			    (--dock-max-h; the old fixed 40vh cut long problems short). */}
			<div data-dock-scroll-area="" className="max-h-[var(--dock-max-h,40vh)] overflow-y-auto px-4 pt-3 pb-2">
				<div className="mb-1 text-xs font-medium lh-label text-muted-foreground">Problem</div>
				<ClarifyWording messageId={messageId} callId={problemCallId} dock={!sketching} className="lh-prose text-base">
					<FigureLockContext.Provider value={true}><ToolContentResponse>{input.statement}</ToolContentResponse></FigureLockContext.Provider>
				</ClarifyWording>
				{parts && <div className="mx-1 mt-2"><FigureLockContext.Provider value={true}><ProblemParts {...parts} /></FigureLockContext.Provider></div>}
			</div>

			{hintCtl.offered && (hintCtl.lines.length > 0 || hintCtl.error) && (
				<div className={cn("space-y-1.5 border-t border-border/60 px-4 py-2.5 text-sm", wordingOnly && "hidden")} data-testid="hint-list">
					{hintCtl.lines.map((line, i) => (
						<div key={i} className="flex gap-2 text-foreground/80">
							<span className="shrink-0 pt-0.5 text-xs font-medium lh-label text-muted-foreground">Hint {i + 1}</span>
							<div className="min-w-0 flex-1">
								<ToolContentResponse>{line.text}</ToolContentResponse>
							</div>
						</div>
					))}
					{hintCtl.error && (
						<div role="alert" className="text-xs text-destructive">
							{hintCtl.error}
						</div>
					)}
				</div>
			)}

			{customInput?.editor}

			{/* The learner's half: Enter SENDS (owner round 2, 2026-10-05);
			    Shift+Enter makes a newline — less to decide about. */}
			<div
				data-testid="practice-thinking-field"
				data-lh-flash-box=""
				className={cn("m-1.5 rounded-[18px] border border-transparent bg-container transition-colors focus-within:border-primary/50", wordingOnly && "hidden")}
			>
				<div className="flex items-center gap-2 px-2.5 pt-2 text-xs font-medium lh-label text-muted-foreground">
					<span>Your work</span>
					{codeOffered && (
						<button
							type="button"
							data-testid="practice-code-toggle"
							aria-pressed={codeMode}
							title={codeMode ? "Write as text" : "Write as code (Enter = new line, Tab indents, Ctrl+Enter submits)"}
							onClick={() => { setCodeMode(on => !on); setAsking(false); }}
							className={cn("m3-target ml-auto inline-flex items-center gap-1 rounded-full px-2 py-0.5 normal-case tracking-normal transition-colors hover:bg-accent/60 hover:text-foreground", codeMode && "bg-accent text-foreground")}
						>
							<CodeIcon className="size-3.5" />
							{codeMode && codeLanguage ? codeLanguage : "Code"}
						</button>
					)}
				</div>
				<LearnerImageStrip clipboard={clipboard} />
				{codeMode ? (
					<CodeAnswerField
						value={thinking}
						language={codeLanguage}
						autoFocus={!input.code}
						ariaLabel="Code"
						onChange={(value) => {
							thinkingRef.current = value; editRevision.current++;
							setThinking(value);
							setAsking(false);
						}}
						onSubmit={() => submit()}
					/>
				) : (
				<PathInput
					ref={inputRef}
					onPasteImages={clipboard.onPasteImages}
					value={thinking}
					onValueChange={(value) => {
						thinkingRef.current = value; editRevision.current++;
						setThinking(value);
						setAsking(false); // changing the text puts Submit back
					}}
					onKeyDown={(e) => {
						if (!isInteractionScopeEligible(e.currentTarget, controller)) return;
						// Esc ends dictation — stopPropagation claims it (the
						// keyboard machine) so the window chain doesn't also fire.
						if (e.key === "Escape" && onEscape) {
							controller?.claimEscape(e);
							e.preventDefault();
							e.stopPropagation();
							onEscape();
							return;
						}
						// Enter SENDS — the single lane (owner round 2, 2026-10-05);
						// Shift+Enter is the newline, ⌘/Ctrl+Enter the chord too.
						if (enterSends(e)) {
							e.preventDefault();
							submit();
						}
					}}
					placeholder="Work here, think out loud."
					className={cn(
						"field-sizing-content lh-input max-h-64 min-h-16 w-full resize-none bg-transparent px-2.5 pb-2 outline-none placeholder:text-muted-foreground",
					)}
				/>
				)}
				{photo && (
					<div className="px-2.5 pb-1.5">
						<span data-testid="practice-photo-chip" className="inline-flex items-center gap-1.5 rounded-full border bg-muted/50 py-0.5 pr-1 pl-1 text-xs text-muted-foreground">
							{/* eslint-disable-next-line @next/next/no-img-element -- a blob: URL of the photo just taken */}
							<img src={photo.previewUrl} alt="" className="size-5 rounded-full object-cover" />
							Photo attached
							<button
								type="button"
								data-testid="practice-photo-chip-remove"
								aria-label="Don't attach the photo"
								title="Remove the photo"
								onClick={() => setPhoto(null)}
								className="m3-target flex size-7 items-center justify-center rounded-full transition-colors hover:bg-muted hover:text-foreground"
							>
								<XIcon className="size-3" />
							</button>
						</span>
					</div>
				)}
				{attach && (!photo || ink.strokes.length > 0) && (
					<div className="px-2.5 pb-1.5">
						<span
							data-testid="practice-sketch-chip"
							className="inline-flex items-center gap-1 rounded-full border bg-muted/50 py-0.5 pr-1 pl-2 text-xs text-muted-foreground"
						>
							<PenLineIcon className="size-3" />
							Sketch attached
							<button
								type="button"
								data-testid="practice-sketch-chip-remove"
								aria-label="Don't attach the sketch"
								title="Send the text alone"
								onClick={() => {
										if (ink.strokes.length > 0 && !confirmDetach) {
											setConfirmDetach(true);
											setSketchError("Tap ✕ again to send without your sketch (the ink stays on the page).");
											return;
										}
										setConfirmDetach(false);
										setSketchError(null);
										setDetached(true);
									}}
								className="m3-target flex size-7 items-center justify-center rounded-full transition-colors hover:bg-muted hover:text-foreground"
							>
								<XIcon className="size-3" />
							</button>
						</span>
					</div>
				)}
				{/* The submit row (owner round 4, 2026-10-05): IDENTICAL to the
				    question dock's — hint left, the SAME Button (h-9, px-3.5),
				    one p-1 row. Corner radii concentric: shell 16 − m-1.5 (6) =
				    field 10 − p-1 (4) = button 6. */}
				{asking ? (
					<div className="px-2 pt-1 pb-2" data-testid="practice-confidence-row">
						<SureLabel />
						<ConfidenceButtons
							onPick={(index) => send({ confidence: CONFIDENCE_STOPS[index] })}
							disabled={compactionRunning}
							testidPrefix="practice-confidence"
							leading={
								<button
									type="button"
									disabled={compactionRunning}
									onClick={() => send({ dontKnow: true })}
									data-testid="practice-dont-know"
									className={cn(DONT_KNOW, "min-w-0 flex-[1.8] whitespace-nowrap")}
								>
									I don't know
								</button>
							}
						/>
					</div>
				) : (
					<div className="flex min-w-0 items-center gap-2 p-1">
						{!customInput && (
							<AnswerMore
								chatId={chatId}
								ways={[
									...(sketchAvailable && camera.available ? [{ testid: "practice-add-photo", label: "Take a photo", icon: <CameraIcon />, onPick: camera.open }] : []),
									...(onPrepareSubmission && sketchAvailable ? [{ testid: "practice-add-image", label: "Add an image", icon: <ImageIcon />, onPick: () => imageInput.current?.click() }] : []),
									...(sketchAvailable && hasTablet ? [tabletModeWay(companion)] : []),
									...(onSwap ? [
										{ testid: "practice-shorter", label: "Make it shorter", icon: <ScissorsIcon />, onPick: () => onSwap("shorter") },
										{ testid: "practice-known", label: "I know this", icon: <FastForwardIcon />, onPick: () => onSwap("known") },
									] : []),
									...(onDiscard ? [{ testid: "practice-discard", label: "Discard this problem", icon: <Trash2Icon />, onPick: onDiscard }] : []),
								]}
							/>
						)}
						{!customInput && (
							<Button
								type="button"
								variant="secondary"
								data-testid="practice-open-sketch"
								aria-label="Open the problem page"
								onClick={() => {
									setDetached(false);
									setSketching(true);
								}}
								className="lh-press h-9 shrink-0 gap-1.5 rounded-pill px-2.5 text-sm active:rounded-lg @xl/dock:px-4"
							>
								<PenLineIcon className="size-4" />
								<span className="hidden @md/dock:inline">Open the page</span>
							</Button>
						)}
						{hintCtl.offered && (
							<Button
								type="button"
								variant="secondary"
								data-testid="practice-hint"
								aria-label={hintLabel(hintCtl)}
								data-nudge={hintCtl.nudge && hintCtl.lines.length === 0 ? "true" : undefined}
								disabled={hintCtl.disabled}
								onClick={hintCtl.ask}
								className={cn("lh-press h-9 shrink-0 gap-1.5 rounded-pill px-2.5 text-sm active:rounded-lg @xl/dock:px-4", hintCtl.nudge && hintCtl.lines.length === 0 && "ring-2 ring-primary/50")}
							>
								<LightbulbIcon className="size-4" />
								<span className="hidden @xl/dock:inline">{hintLabel(hintCtl)}</span>
							</Button>
						)}
						<span aria-hidden className="min-w-0 truncate pl-1.5 text-xs text-muted-foreground">
							{compactionRunning ? "Making room in the session…" : (sketchError ?? <span className="lh-enter-hint hidden @xl/dock:inline [@media(pointer:coarse)]:hidden">{codeMode ? "Ctrl+↵ submits · ↵ newline" : "↵ submits · ⇧↵ newline"}</span>)}
						</span>
						<div className="flex min-w-0 flex-1 items-center justify-end">{mic}</div>
						<Button
							type="button"
							data-testid="practice-send"
							disabled={(customInput ? !customInput.ready : (!thinking.trim() && !photo && !hasPendingInput && !clipboard.images.length)) || compactionRunning || preparing}
							onClick={() => submit()}
							className="shrink-0"
						>
							{customInput ? "Submit" : activePart ? `Check part ${activePart}` : "Check my work"}
						</Button>
					</div>
				)}
			</div>
			{camera.node}
			<input ref={imageInput} type="file" accept="image/*" multiple hidden data-testid="problem-image-input" onChange={(e) => { addImages(Array.from(e.currentTarget.files ?? [])); e.currentTarget.value = ""; }} />
			{sketching && !customInput && (
				<SketchView
					key={problemCallId}
					label="Problem"
					statement={typeof input.statement === "string" ? input.statement : ""}
					inkKey={problemCallId}
					hint={hintCtl.offered ? hintCtl : undefined}
					passage={messageId ? { messageId, callId: problemCallId } : undefined}
					onClose={closePage}
					onCancelDictation={onEscape}
					onDiscard={onDiscard}
					onSwap={onSwap}
					disabled={compactionRunning}
					keptStatus={keptStatus}
					work={{
						text: thinking,
						onText: (value) => { thinkingRef.current = value; editRevision.current++; setThinking(value); },
						onSend: sendWork,
						reply,
						parts,
						canDraw: sketchAvailable,
						drawPending: sketchPending,
						code: { on: codeMode, language: codeLanguage, toggle: () => setCodeMode((on) => !on) },
						askSure: true,
						sendLabel: activePart ? `Check part ${activePart}` : "Check my work",
						onImage: onPrepareSubmission && sketchAvailable ? () => imageInput.current?.click() : undefined,
						onPhoto: sketchAvailable && camera.available ? camera.open : undefined,
						onPasteImages: clipboard.onPasteImages as unknown as ClipboardEventHandler<HTMLElement>,
						onDropImages: onPrepareSubmission && sketchAvailable && layout !== "phone" ? addImages : undefined,
						hasAttachments: clipboard.images.length > 0 || photo !== null,
						attachments: imagesOnPage.current ? <PageAttachments clipboard={clipboard} photo={photo} onRemovePhoto={() => setPhoto(null)} /> : undefined,
						tray: imagesOnPage.current ? undefined : <AttachmentTray clipboard={clipboard} photo={photo} onRemovePhoto={() => setPhoto(null)} />,
						note: sketchError,
					}}
				/>
			)}
			</div>
		</div>
	);
}
