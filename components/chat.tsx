"use client";

import { waitForMaterialsRead } from "@/components/materials-client";
import { createContext, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ContextType, type CSSProperties, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";
import { usePathname } from "next/navigation";
import { useChatSession } from "@/components/session";
import { usePlugins } from "./plugins";
import { HANDOFF_WAIT_MS, isWritingText, pendingLabel, probeHandoffOwed } from "./pending-label.ts";
import { EMPTY_KEY_STATE, nextKeyState } from "./stable-keys.ts";
import { LandedText, SettledContext } from "./landed-text.tsx";
import { PluginSubmissionRunner, SubmissionModelEpoch, type SubmissionAttempt } from "./plugin-submission-runner";
import { assertClipboardSubmissionFits, builtinClipboardSubmission, encodeClipboardImages, restoreSubmittedText, submissionImages, type BuiltinSubmissionCapture, type CaptureClipboardSubmission, type PrepareBuiltinSubmission, type PrepareThinkingSubmission, type PreparePluginQuestionSubmission, type PreparePluginProblemSubmission, type RestoreClearedThinking } from "./plugin-submission-adapters";
import { ClipboardImageDraft } from "./clipboard-images";
import { afterPathInputComposition, isPathInputComposing } from "./path-input";
import { useLearnerImageClipboard } from "./learner-image-clipboard";
import { SubmittedImages } from "./submitted-images";
import { usePageSurfaceBoundary, SurfaceRegion } from "./plugin-surfaces";
import { findSurfaceBoundary } from "./plugin-surface-targets";
import { RightPanelRegion, RightPanelRevealButton } from "./right-panel";
import { NATIVE_SIDE_PANEL, NATIVE_SIDE_PANEL_IDENTITY, rightPanelOrigin } from "./right-panel-state";
import { scheduleOpeningSubmission } from "./plugin-submission-opening";
import { activeProblemOccurrenceOf, nativeSubmissionDraftKey, buildAnswer, toClientQuestion, type PluginSubmission, type PluginSubmissionTarget, type QuestionData } from "@/src/core";
import { validatePluginBuiltinSubmissionAnswer } from "@/src/core";
import { derivePlanStatuses, resolveLessonLanguage, sessionProgress, type LessonLanguage } from "@/src/core";
import { parseSessionSeed } from "@/components/session-seed";
import { visibleQueuedSteers } from "@/components/session-core";
import { SetupDialog } from "@/components/setup-dialog";
import { useSettingsDialog } from "@/components/settings/settings-host.tsx";
import { useSidebar } from "@/components/sidebar";
import { Hint } from "@/components/ui/hint";
import { cn } from "@/lib/utils";
import { useModelSetup, selectedModelUnavailable, openModelPicker, ZeroKeysPill } from "@/components/setup-cta";
import { useStickToBottomContext, type StickToBottomContext } from "use-stick-to-bottom";
import {
	Conversation,
	ConversationContent,
	ConversationEmptyState,
	ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import { Message, MessageContent } from "@/components/ai-elements/message";
import { PathText } from "@/components/file-path-chip";
import { isSubagentSteer, newestLearnerTurnFrom, partKeys } from "./transcript-rows.ts";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { BrailleSpinner } from "@/components/braille-spinner";
import { ToolPartRenderer, transcriptToolPresentation } from "@/components/plugin-renderers";
import { AnsweredCard } from "@/components/answered-card";
import { MalformedQuestion } from "@/components/malformed-question";
import { SubagentSteerCard } from "@/components/artifacts/steer-card";
import { ChatSessionComposer } from "@/components/composer";
import { useEnterSubmits } from "@/components/enter-submits";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import { retryPlan } from "@/components/retry-steps";
import { dockStateKey } from "@/components/dock-state-key";
import { clearOpeningPrompt, readOpeningPromptEntry, stashOpeningPrompt, updateOpeningPromptAfterImageRemoval, OPENING_IMAGES_LOST, OPENING_PROMPT_FAILURE } from "@/components/opening-prompt";
import { forwardDockWheel, useDockHeight } from "@/components/dock-height";
import { createDockMorph, createDockWidthMorph } from "@/components/dock-morph";
import { useAppearance } from "@/components/settings/appearance";
import { dockContainerMax, layoutFontKey, questionCardGeometry, rootRem, type QuestionLayout } from "@/components/question-layout";
import { QueuedSteersBody, type QueuedSteerLine } from "@/components/queued-steers";
import { DictationBar, finishDictation, joinDictation, useDictation, type Dictation } from "@/components/dictation";
import { TopBarRecordingSign } from "@/components/recording-sign";
import { useFieldCycle } from "@/components/field-cycle";
import { useOptionalInteractionLayers } from "./interaction-layers";
import { isInteractionScopeEligible, isShownOnPage } from "./plugin-input-focus";
import { JobsContext, SavedDispatchReturnsContext, savedDispatchReturns } from "@/components/jobs-context";
import { StatsBar } from "@/components/stats-bar";
import { TabletModeSwitch, useCannotDraw } from "@/components/companion-mode";
import { useServerEvent, useServerResync } from "@/components/server-events";
import {
	isProviderKeyRefusal,
	firstSourceTextParts,
	firstTeachingStepByNode,
	cliContextWindowOf,
	messageAnchorId,
	sideEntryPoints,
	sideSegmentId,
	sourceTextJumpId,
	textPartMessageId,
	kbdEventForAction as kbdEventForChat,
	DISCLOSURE_KINDS,
	DISCLOSURES,
	type ChatInput,
	type ChatSettings,
	type LhMessage,
	type LhViewMessage,
	type LhViewPart,
	type ModelSlotName,
	type PluginTranscriptEntry,
} from "@/src/core";
import { PlanBlock, PlanPopup, SessionPlanPopup, latestTree } from "@/components/plan-block";
import { PlanMarginalia, planExists } from "@/components/plan-window";
import { useSessionPlanOpening } from "./session-plan-opening";
import { lazyPart } from "@/components/lazy-part";
import { SessionMermaidContext, type SessionImage } from "@/components/session-mermaid";
import { DemoOverlay } from "@/components/demo-overlay";
import { AbortTurnDialog, type AbortMode } from "@/components/abort-turn-dialog";
import { upstreamSelectionTools } from "@/components/fork-switches";
import { ArrowRightIcon, CheckIcon, ClipboardCheckIcon, DumbbellIcon, EllipsisIcon, FlagIcon, GaugeIcon, ListTreeIcon, MessageCircleQuestionIcon, MessagesSquareIcon, SettingsIcon, WaypointsIcon } from "lucide-react";
import type { PlanBlockData } from "@/src/core";
import { QuestionDock } from "@/components/question-dock";
import { PluginQuestionDockContent } from "./plugin-question-dock";
import { PluginQuestionPart, pluginQuestionTranscript } from "./plugin-question-part";
import { pluginQuestionKeySuppressed, composingQuestionKey } from "./plugin-question-keys";
import { capturePluginQuestionDismissal, confirmPluginQuestionDismissal, type PluginQuestionDismissalTarget } from "./plugin-question-dismissal";
import { pendingPluginQuestionOf, pluginQuestionCallsOf } from "@/src/core";
import { pluginQuestionOccurrenceKey, type PluginQuestionSnapshot } from "@/src/core";
import type { PluginQuestionDraft } from "./session-core";
import { AskSelection, createAskAction, type AskMark } from "@/components/ask-selection";
import { ClarifyLayer } from "@/components/clarify-layer";
import { ClarifyDockContext } from "@/components/clarify-wording";
import { useClarifyThreads } from "@/components/use-clarify-threads";
import { SessionFind } from "@/components/session-find";
import { jumpToSessionTarget, resolveOverviewTarget, SessionMessageNavigation } from "@/components/session-navigation";
import type { OverviewDestination } from "./session-overview-model";
import { SessionStructureTab, useSessionStructureFilters, useSessionStructurePanel } from "./session-structure-panel";
import { SelectionToolbar } from "@/components/selection-toolbar";
import { selectionActionsFor } from "@/components/selection-action-registry";
import { createCiteAction, type CitationEditTarget } from "@/components/citation-actions";
import { CitationActionsContext, type CitationActions } from "@/components/citation-chip";
import { SourceViewerProvider } from "@/components/source-viewer";
import { GradeAppeal } from "@/components/grade-appeal";
import { CitationCommentPopover } from "@/components/citation-comment-popover";
import { revealCitationSource } from "@/components/citation-source";
import { createSideQuestionActions, SideThreadBody, SideThreadPanel, SideThreadPopover } from "@/components/side-thread";
import { useSideThread, type SideThreadOpenArgs } from "@/components/use-side-thread";
import { useNativeFloatingSideThread } from "./native-floating-side-thread";
import { useRouter } from "next/navigation";
import { PracticeDock, type ThinkingMark } from "@/components/practice-dock";
import { SWAP_TEXT, type ProblemSwap } from "@/components/problem-swap";
import { BoxTurn } from "@/components/motion/box-turn";
import { heldAt, holdsResult, QuestionResult, type HeldResult } from "@/components/question-result";
import { SolutionScreen } from "@/components/workspace/solution-screen";
import { shownWithReply, solvedProblemOf, workReplyOf } from "@/components/workspace/work-reply";
import type { WorkReply } from "@/components/workspace/reply-card";
import { DockHandle } from "@/components/dock-handle";
import { PluginProblemDockContent, type PluginProblemDockProps } from "./plugin-problem-dock";
import { initialPromptOwed, practiceProblemForCall } from "@/src/core";
import { PluginProblemSubmitted } from "./plugin-problem-submitted";
import { readPluginProblemSubmission, pluginProblemById } from "@/src/core";
import { OpenProblemContext, ThinkingCard, ProblemCard, type PracticeThinkingData } from "@/components/practice-cards";
import { GraphContextCard, type GraphContextData } from "@/components/graph-context-card";
import { TopBar } from "@/components/top-bar";
import { PluginSessionTopBarActions } from "@/components/plugin-chrome";
import { usePluginShortcutPage } from "@/components/plugin-shortcuts";
import { createPluginSessionActionContext, type PluginPageActionContext, type PluginSessionViewInput } from "@/src/core";
import type { SessionInputViewReader, SessionViewTargets, NativeQuestionViewState, ViewReaderRef } from "./session-view-readers";
import type { DispatchJobStatus, Phase3, QuestionAnswerData, QuestionFormDraft, SketchPayload, SketchRef, TurnUsage, SessionPricing } from "@/src/core";
import { keptSketchOf, partsDoneOf, READ_SKETCH_TOOL, readSketchCall, sketchRefOf, sketchStatesOf } from "@/src/core";
import { SketchDisputeLine } from "@/components/artifacts/read-sketch-card";
import { ChatActionsContext } from "@/components/chat-actions";
import { buildSketchReadings, type BuiltSketchReadings } from "@/components/sketch-readings";
import { carryInkToReask } from "@/components/sketch/reask-carry";
import { ComposerModelDisplay, useModelCatalog } from "@/components/model-picker";
import { Leave } from "@/components/motion/leave";
import { lessMotion } from "@/components/motion/less-motion";
import { CHIP_LABEL, PhaseChip, PhaseDivider } from "@/components/phase-divider";
import { MenuShell } from "@/components/menu-shell";
import { Reasoning, ReasoningContent, ReasoningTrigger } from "@/components/ai-elements/reasoning";
import { Separator } from "@/components/ui/separator";
import { renderTranscriptFlow, type TranscriptEntry, type TranscriptEntryKind, type TranscriptGroup } from "./transcript-flow";
import { rowsOnShow, transcriptTeachingCut } from "./transcript-rows";
import { TranscriptNote } from "./transcript-entry";
import { TRANSCRIPT_QUIET_ACTION_INK, TranscriptEntryActions, transcriptActionAnchor } from "./transcript-entry-actions";
import { transcriptEntryIdentity } from "./transcript-entry-identity";
import type { TranscriptEntryDescriptor, TranscriptPluginActionScope } from "./transcript-plugin-entry-actions";
import { readingThinkingEntry } from "./thinking-block";
import {
	CompactionCutDivider,
	CompactionMomentDivider,
	type CompactionDividerData,
} from "@/components/compaction-divider";
import { CoverageRing } from "@/components/extraction-coverage";
import { Button } from "@/components/ui/button";
import {
	activeProblemOf,
	pendingQuestionOf,
	malformedQuestionsOf,
	dismissedAnswer,
	endsInFailedTurn,
	findPendingToolCall,
	sessionFinishOf,
	phaseAt3,
	phaseTimeline,
	toolQuestionKind,
	questionNeedsReveal,
	retryFallbackModel,
} from "@/src/core";
import { ReadingThinkingField } from "@/components/reading-thinking";
import { FinishLessonButton, LessonFinishedLine, courseOfView } from "@/components/lesson-finish";
import { EndingPage, SessionResultCard } from "@/components/session-ending";
import { RetryOnFallback, TurnFailure } from "@/components/turn-error";
import { ComposerEdge } from "@/components/composer-edge";
import { AttachImagesButton } from "@/components/attach-files-button";
import { toggleAllDisclosures } from "@/components/disclosure-store";

/**
 * Width tokens (wave-5 reskin, owner decision): the teaching PROSE spans the
 * full session width with a thin px-6 margin; the composer/question DOCK is
 * deliberately narrower (~46rem centered) per the reference. Same ELEMENT,
 * same place — width polish only.
 *
 * Transcript width (Appearance, session-appearance-layout): an optional cap
 * on the whole transcript, centered (globals.css .lh-transcript-column).
 * Full (unset) is exactly the full-bleed column above.
 */
/** The transcript's column. Its insets live in globals.css (.lh-transcript-column): 16px on a phone, and on wider
 *  panes a right side wider (48px) for the margin bubbles of the learner's questions (clarify-layer.tsx). */
const TRANSCRIPT_COLUMN = "lh-transcript-column mx-auto w-full";
// A landscape touch screen (the tablet) gets a WIDE dock, 60rem, so a question and its options can sit side by side
// (question-dock.tsx, owner 2026-11-10). The query is repeated in the DOCK class (Tailwind needs it spelled out) and in isWideDock().
const WIDE_DOCK_QUERY = "(pointer: coarse) and (orientation: landscape) and (min-width: 1100px)";
const DOCK = "lh-chat-dock mx-auto w-full max-w-[46rem] px-4 [@media(pointer:coarse)_and_(orientation:landscape)_and_(min-width:1100px)]:max-w-[60rem]";
// The DOCK container's fixed width (46rem, questionCardGeometry at the
// root font size — with its horizontal chrome, px-4 + the shell's 1px
// borders: an adapted card's content width plus that chrome is the
// container's max width; 60rem on a landscape touch screen) and the plan marginalia's
// geometry (owner, plan-placement round): the bare diagram sits in the
// dock band's RIGHT flank — MARGIN_GAP from the DOCK container's edge and
// the same from the column's right edge. The box width is pure CSS, so
// the diagram shrinks CONTINUOUSLY with the flank; MARGIN_MIN_W is only
// the fade floor (owner, resize round) — below it the marginalia fades
// out over the normal transition instead of popping away, and it stays
// mounted while the question owns the band so widening fades it back.
/** True on a landscape touch screen, where the dock container is 60rem wide instead of 46rem. */
function isWideDock(): boolean {
	try {
		return typeof window !== "undefined" && window.matchMedia(WIDE_DOCK_QUERY).matches;
	} catch {
		return false;
	}
}
const MARGIN_GAP = 16;
const MARGIN_MIN_W = 220;
// The dock overlay's gradient band (h-24) — part of the reserved tail.
const GRADIENT_H = 96;
// Fold thresholds (owner, scroll round 1, tuned round 3): pixel distance
// from the bottom — position, not velocity. Leave the bottom → the box
// folds (visual only); reach it again → it re-opens. 96 (was 64, owner
// round 3) tolerates a small peek upward without folding; the dead band
// vs EXPAND_DIST absorbs trackpad drift.
const COLLAPSE_DIST = 96;
const EXPAND_DIST = 16;

export { ChatActionsContext };
const MermaidOverlay = lazyPart(() => import("@/components/session-overlay").then((m) => m.MermaidOverlay));

/** The BYOK refusal envelope from the transport's error text: the
 *  DefaultChatTransport throws the 503 body VERBATIM as the error message,
 *  so the machine-readable {code, missing} shape survives to here. Real
 *  errors (any other text) read as null and keep the honest banner.
 *  Exported pure for tests. */
export function parseModelsRefusal(message: string | undefined): ModelSlotName[] | null {
	if (!message) return null;
	try {
		const body = JSON.parse(message) as { code?: unknown; missing?: unknown };
		if (body.code === "models_not_configured" && Array.isArray(body.missing)
			&& body.missing.every((s) => typeof s === "string")) {
			return body.missing as ModelSlotName[];
		}
		return null;
	} catch {
		return null;
	}
}

/** The provider-key refusal's transport seam (zero-keys wave, Platform's
 *  66dbea9): same discipline as parseModelsRefusal — the 503 body rides
 *  the thrown error message verbatim, so the envelope's own matcher
 *  (core, invariant-tail) decides; the wording can never drift client-
 *  side. Exported pure for tests. */
export function parseProviderKeyRefusal(message: string | undefined): boolean {
	if (!message) return false;
	try {
		const body = JSON.parse(message) as { code?: unknown; error?: unknown };
		return body.code === "provider_key_missing" && typeof body.error === "string" && isProviderKeyRefusal(body.error);
	} catch {
		return false;
	}
}

/** Retry sends no composer text. Its refusal must not resurrect the draft
 * from an earlier, already-durable text send over today's unsent composer.
 * Retire that fallback synchronously, never when the async Retry settles:
 * a later ordinary send may own a new recovery draft by then. */
export function retryFailedResponse(
	send: (input: ChatInput) => void,
	submittedDraft: { current: string | null },
): void {
	submittedDraft.current = null;
	void send({ type: "retry" });
}

/** useLayoutEffect that is silent during SSR (client components still render on the server in Next). */
const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** One immediate optimistic placeholder; only its wording changes during
 * host-managed submission evaluation. The spinner keeps its identity. */
export function PendingTurnIndicator({ evaluating, label = "Thinking", quiet = false }: { evaluating: boolean; label?: string; quiet?: boolean }) {
	const text = evaluating ? "Evaluating" : label;
	return (
		<span
			aria-hidden={quiet || undefined}
			className={cn("flex items-center gap-2 font-ui text-xs font-medium lh-label text-muted-foreground", quiet && "invisible")}
		>
			<BrailleSpinner label={text} />
			<Shimmer duration={1}>{`${text}…`}</Shimmer>
		</span>
	);
}

/** The Server Component handoff. Decode once per seed, before mounting the session. */
export function ChatFromSeed({ seedJson, ...props }: Omit<ComponentProps<typeof Chat>, "initialMessages" | "initialJobs"> & { seedJson: string }) {
	const { messages, jobs, modelDisplay } = useMemo(() => parseSessionSeed(seedJson), [seedJson]);
	return <ComposerModelDisplay seed={modelDisplay}>
		<Chat {...props} initialMessages={messages} initialJobs={jobs} />
	</ComposerModelDisplay>;
}

/**
 * The teaching session. All chat state lives in useChat; the server persists
 * the canonical transcript after every turn.
 *
 * The bottom blob is ONE persistent shell whose contents swap (chat composer ↔
 * question dock ↔ collapsed bar). The shell is sticky INSIDE the scroller —
 * never overlapping the transcript at rest, never covering the scrollbar —
 * and DockOverlay animates its height on variant changes.
 */
export function Chat({
	chatId,
	title,
	initialMessages,
	initialJobs,
	initialError,
	initialPrompt,
	initiallyInFlight,
	initiallyCompacting = false,
	initialConfigured = false,
	kind = "teach",
	courseId,
}: {
	chatId: string;
	/** The course the session belongs to: its X goes back there. */
	courseId?: string;
	title: string;
	initialMessages: LhMessage[];
	/** Dispatch status from disk for the first paint, before the live feed. */
	initialJobs?: DispatchJobStatus[];
	/** Memory-only settlement notice supplied on reopening. */
	initialError?: string;
	/** The session kind (practice sessions, owner 2026-10-04): practice
	 *  renders no phase chip (no probe→teach arc applies) and a Practice
	 *  tag rides the header instead. */
	kind?: "teach" | "practice";
	initialPrompt?: string;
	/** A teacher turn is running server-side but attached to no client
	 * (navigated away mid-turn, returned while in flight). */
	initiallyInFlight?: boolean;
	/** A compaction holds the chat's model gate at mount (navigated away
	 * mid-compaction — the registry is live server state, the
	 * compaction-changed event already fired). The transcript spinner
	 * and send gates key on it. */
	initiallyCompacting?: boolean;
	/** slotsConfigured(server record) — the persistent setup CTA keys on
	 *  it (BYOK, owner 2026-09-22). The server gate stays the truth; this
	 *  only decides whether the pill rides the composer. */
	initialConfigured?: boolean;
}) {
	// Reattach plumbing (background-turn runner wave): the hook holds the
	// settled terminal's callback — a stable ref assigned below, once
	// syncFromServer exists (refs, not closures: no stale capture).
	const reattachSettledRef = useRef<() => void>(() => {});
	const [selectedModel, setSelectedModel] = useState<string | undefined>();

	// THE SESSION HOOK (Wave D, owner-approved 2026-09-26): the app-owned
	// replacement for useChat + the AI-SDK transport. The record is native
	// history; the VIEW (grouped, golden-master) is derived client-side
	// (core/view.ts projectView); sends are ONE explicit input event each
	// ({chatId, input} — the stash indirection died with the SDK), and the
	// turn stream is the VERBATIM AgentEvent passthrough the server emits.
	const { canonicalMessages, reconciliation, reconcile, pluginQuestionAvailability, pluginQuestionDraft, pluginProblemAvailability, pluginProblemDraft, dismissPluginQuestion, readRecord, readStats, messages, activeMarkdownPartId, nativeMessages, hasConfirmedConversation, contextTokens, send, continueIfOwed, steer, steerQueue, submitAnswer, dismissQuestion, dismissProblem, questionDraft, questionImageDraft, saveQuestionDraft, status, evaluating, error, stop, clearError, resumeStream, setReattachSettled } =
		useChatSession({ chatId, initialMessages, initialError, initiallyInFlight, selectedModel });

	const controller = useOptionalInteractionLayers();
	const sessionFindScopeRef = useRef<HTMLDivElement | null>(null);
	const pageFrameRef = useRef<HTMLDivElement>(null);
	const rightPanelRef = useRef<HTMLElement>(null);
	const pathname = usePathname();
	const panelContextReader = useRef<(() => Extract<PluginPageActionContext, { surface: "session" }> | undefined) | undefined>(undefined);
	const surfaceTarget = usePageSurfaceBoundary({ active: pathname === `/chat/${encodeURIComponent(chatId)}`, viewKey: chatId, bodyRef: sessionFindScopeRef, frameRef: pageFrameRef, panelRef: rightPanelRef,
		panelView: ["session", chatId], readSessionPanel: () => panelContextReader.current?.() });
	const { manager: pluginManager, snapshot: pluginSnapshot } = usePlugins();
	const [, submissionChanged] = useState(0);
	const [preparationError, setPreparationError] = useState<string>();
	const [submissionRunner] = useState(() => new PluginSubmissionRunner(() => submissionChanged(n => n + 1)));
	const [submissionModel] = useState(() => new SubmissionModelEpoch());
	const submissionMounted = useRef(true);
	useEffect(() => { submissionMounted.current = true; return () => { submissionMounted.current = false; submissionRunner.dispose(); }; }, [submissionRunner]);
	useEffect(() => () => submissionRunner.dispose(), [surfaceTarget, submissionRunner]);
	const refreshPluginActions = useRef<(() => void) | null>(null);
	// One stable object with `changed` from the start: React's development
	// server renderer seals useRef objects, so adding `changed` to a ref later
	// threw "object is not extensible" and every chat page 500ed under next dev.
	const [inputViewReader] = useState<SessionInputViewReader>(() => ({
		current: null,
		changed: () => { if (submissionMounted.current) refreshPluginActions.current?.(); },
	}));
	const submissionLive = useRef({ nativeMessages, surfaceTarget, ready: true });
	submissionLive.current = { nativeMessages, surfaceTarget, ready: true };
	const runSubmission = async (target: PluginSubmissionTarget, capture: (signal: AbortSignal) => PluginSubmission | Promise<PluginSubmission>, current: () => boolean, deliver: (prepared: PluginSubmission, attempt: SubmissionAttempt) => Promise<boolean>): Promise<boolean> => {
		const modelRevision = submissionModel.capture();
		const attempt = submissionRunner.begin(target, pluginManager?.captureSubmissionInterceptors() ?? [], () => submissionMounted.current && submissionModel.isCurrent(modelRevision) && submissionLive.current.surfaceTarget === target.surfaceTarget && !!findSurfaceBoundary(target.surfaceTarget) && current());
		if (!attempt) return false;
		setPreparationError(undefined);
		try {
			try { await attempt.finalize(finishDictation); }
			catch {
				// Dictation owns its error UI. Release the reservation without
				// capturing, preparing or clearing any draft on failed speech.
				attempt.cancel(); attempt.refused();
				return false;
			}
			const input = await attempt.finalize(() => capture(attempt.signal));
			const prepared = await attempt.prepare(input, submissionLive.current.nativeMessages);
			if (!prepared) return false;
			attempt.check();
			return await deliver(prepared, attempt);
		} catch (error) {
			attempt.cancel(); attempt.refused();
			if (!(error instanceof DOMException && error.name === "AbortError")) setPreparationError(attempt.preparationFailure(error).message);
			return false;
		}
	};
	const textTarget = (): Extract<PluginSubmissionTarget, { type: "text" }> | undefined => surfaceTarget ? { type: "text", sessionId: chatId, sessionKind: kind === "practice" ? "practice" : "teaching", surfaceTarget, channels: ["content"] } : undefined;
	const scrollContextRef = useRef<StickToBottomContext | null>(null);
	const sourceTextParts = useMemo(() => firstSourceTextParts(messages), [messages]);
	const newestTurnFrom = newestLearnerTurnFrom(messages);
	const sideEntries = useMemo(() => sideEntryPoints(nativeMessages, messages), [nativeMessages, messages]);

	// The reattach settled terminal → the sync-and-continue seam (below).
	setReattachSettled(() => reattachSettledRef.current());

	// A turn running server-side, attached to no live view of ours (navigate
	// away mid-turn, or a wake turn discovered mid-session): the reattach
	// stream is the primary channel (resumeStream — the same rendering path
	// as a live turn); this flag is the FALLBACK liveness source — it gates
	// the composer, shows the pre-first-chunk shimmer, and drives the 1500ms
	// record poll that adopts at settle if the stream can't attach.
	const [turnInFlight, setTurnInFlight] = useState(initiallyInFlight ?? false);

	// Session title: click-to-rename (owner, 2026-09-17). Clicking the header
	// title opens edit mode with everything selected — typing replaces, arrows
	// move inside. Enter or a click away commits (PUT /api/chats/:id); Escape
	// discards. The server never bumps updatedAt on a rename (sidebar order
	// must not churn), and the sidebar patch is instant via the window event —
	// its 2.5s poll is only a backstop.
	const [titleText, setTitleText] = useState(title);
	const [renaming, setRenaming] = useState(false);
	const [titleDraft, setTitleDraft] = useState("");
	const titleInputRef = useRef<HTMLInputElement | null>(null);

	const commitRename = useCallback(
		async (next: string) => {
			setRenaming(false);
			const t = next.trim();
			if (t === "" || t === titleText) return; // empty commit = discard
			try {
				const res = await fetch(`/api/chats/${chatId}`, {
					method: "PUT",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ title: t }),
				});
				if (!res.ok) throw new Error(`rename failed: ${res.status}`);
				setTitleText(t);
				window.dispatchEvent(
					new CustomEvent("lh:chat-renamed", { detail: { id: chatId, title: t } }),
				);
			} catch (err) {
				console.error("rename failed:", err); // keep the old title
			}
		},
		[chatId, titleText],
	);

	// Select-all when edit mode opens: the click means "replace", so the
	// whole title highlights on entry (owner ask, 2026-09-17).
	useEffect(() => {
		if (renaming) {
			const el = titleInputRef.current;
			if (el) {
					el.focus();
					el.select();
			}
		}
	}, [renaming]);

	// ── Keyboard seams (shortcut wave A, 2026-09-17) ──
	// F2 opens the title rename (the chat header owns the editing state).
	useEffect(() => {
		const onRename = () => {
			if (!isShownOnPage(sessionFindScopeRef.current, controller)) return;
			setTitleDraft(titleText);
			setRenaming(true);
		};
		window.addEventListener("lh:kbd-rename-session", onRename);
		return () => window.removeEventListener("lh:kbd-rename-session", onRename);
	}, [titleText, controller]);

	// The OTHER rename surface (wave 6: the sidebar's inline rename): its
	// commit dispatches the same lh:chat-renamed event this header's rename
	// does — if it renamed THIS chat, patch the header title in place (the
	// event is the single source of truth; the header is one more listener).
	useEffect(() => {
		const onRenamed = (e: Event) => {
			const { id, title } = (e as CustomEvent<{ id: string; title: string }>).detail;
			if (id === chatId) setTitleText((prev) => (title !== prev ? title : prev));
		};
		window.addEventListener("lh:chat-renamed", onRenamed);
		return () => window.removeEventListener("lh:chat-renamed", onRenamed);
	}, [chatId]);

	// The Esc chain's last link: abort the turn. The background runner
	// decoupled turns from views, so the abort is ALWAYS the remote kill
	// (POST /api/activity/abort — any in-flight turn dies server-side, our
	// view renders the aborted-partial close when the finish arrives). A
	// LOCAL view also detaches first — stop() settles the client instantly
	// and keeps the partial; the server-side partial persists via the
	// abort's own onFinish. Inert when nothing runs (busyRef gate).
	const abortInFlightTurn = useCallback(() => {
		if (localStreamRef.current) stop();
		void fetch("/api/activity/abort", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ kind: "turn", id: chatId }),
		}).catch(() => {
			/* transient — the turn settles on its own; the record poll adopts */
		});
		// 409 not_running is the benign raced-settle: the stream's finish
			// already settled the view (or the poll fallback adopts) — nothing owed.
	}, [chatId, stop]);
	// ESC-abort guard (owner, 2026-10-02): the abort chain opens a confirm
	// popup EVERYWHERE (streams and pending questions alike). Both window
	// listeners fire per Esc, so the state gate here — not stopPropagation
	// ordering — is what keeps the popup's own Esc from chaining.
	// LAYERED ESC (owner, 2026-10-04): an open overlay CLAIMS Esc — closing
	// itself — before the abort chain may open its confirm. A mermaid focus,
	// the plan popup, or the setup dialog over a pending question must not
	// dismiss the question underneath.
	const [abortAsk, setAbortAsk] = useState<AbortMode | null>(null);
	const abortAskRef = useRef<AbortMode | null>(null);
	abortAskRef.current = abortAsk;
	const pluginAbortTarget = useRef<PluginQuestionDismissalTarget | null>(null);
	const pluginDismissal = useRef({ canonicalMessages, reconciliation, stop, dismissPluginQuestion });
	pluginDismissal.current = { canonicalMessages, reconciliation, stop, dismissPluginQuestion };
	const closeAbortAsk = useCallback(() => { pluginAbortTarget.current = null; setAbortAsk(null); }, []);
	/** The problem's own Discard button (its menus): the same question Esc asks. */
	const askDiscardProblem = useCallback(() => setAbortAsk("problem"), []);
	// "Make it shorter" and "I know this" (docs/student-tools.md 2): the problem is set aside, which counts for nothing, and once
	// it is gone the wish goes out as the learner's own message.
	const [swap, setSwap] = useState<{ callId: string; to: ProblemSwap } | null>(null);
	const swapProblem = useCallback((to: ProblemSwap) => {
		const problem = activeProblemRef.current;
		if (!problem) return;
		// sent only once the record has let the problem go: before that the tutor would still see it open
		void dismissProblem(problem.toolCallId).then(() => setSwap({ callId: problem.toolCallId, to }));
		if (busyRef.current) abortInFlightTurn();
	}, [abortInFlightTurn, dismissProblem]);
	useEffect(() => {
		const onAbort = () => {
			if (!isShownOnPage(sessionFindScopeRef.current, controller)) return;
			const pluginQuestion = capturePluginQuestionDismissal(pluginDismissal.current.canonicalMessages);
			const side = sideThreadStateRef.current;
			const sideRoot = (side?.mode === "panel" ? rightPanelRef.current : sessionFindScopeRef.current)?.querySelector<HTMLElement>('[data-testid="side-thread"]') ?? null;
			const target = escAbortTarget({
				abortAsk: abortAskRef.current !== null,
				sideThread: !!side && isShownOnPage(sideRoot, controller) &&
					(side.mode !== "popover" || !side.restored || !!sideRoot?.contains(document.activeElement)),
				mermaidFocus: mermaidFocusRef.current !== null || figureFocusRef.current !== null,
				planOpen: planOpenRef.current && !planDocked.current,
				setupOpen: setupOpenRef.current,
				held: heldRef.current,
				pending: pendingRef.current !== null || pluginQuestion !== null,
				problem: activeProblemRef.current !== null,
				busy: busyRef.current,
			});
			if (target === "side-thread") closeSideThreadRef.current();
			else if (target === "result") setHeldFor(null);
			else if (target === "question") { pluginAbortTarget.current = pluginQuestion; setAbortAsk("question"); }
			else if (target === "problem") setAbortAsk("problem");
			else if (target === "turn") setAbortAsk("turn");
			else if (target === "mermaid") setMermaidFocus(null);
			else if (target === "plan") closePlanRef.current();
			// setup closes itself; null = nothing to do — both claimed.
		};
		window.addEventListener("lh:kbd-abort-turn", onAbort);
		return () => window.removeEventListener("lh:kbd-abort-turn", onAbort);
	}, [controller]);
	// The quiet "Stopped" line (owner, 2026-12-18): the learner's confirmed stop
	// marks the transcript's end until their next message. View state only.
	const [stoppedAtUserCount, setStoppedAtUserCount] = useState<number | null>(null);
	const messagesRef = useRef(messages);
	messagesRef.current = messages;
	const confirmAbort = useCallback(
		(mode: AbortMode) => {
			const pluginQuestion = pluginAbortTarget.current;
			closeAbortAsk();
			if (mode === "question" && pluginQuestion) {
				confirmPluginQuestionDismissal(pluginQuestion, pluginDismissal.current);
				return;
			}
			if (mode === "turn") {
				abortInFlightTurn();
				setStoppedAtUserCount(messagesRef.current.filter((m) => m.role === "user").length);
				return;
			}
			// From a pending question the dismiss is silent (A2, 2026-10-03):
			// the skipped toolResult lands via the SILENT route, no turn, no
			// wake — the next plain send is the wake. MID-TURN (owner,
			// 2026-10-04 — the GLM loop): the question can only dangle because a
			// turn is STILL RUNNING, so the discard ALSO kills that turn; the
			// route parks the dismissal (202) and the settle applies it.
			const p = pendingRef.current;
			if (p) {
				const question = (p.input as { question?: string } | null)?.question ?? "";
				const reading = readingThinkingRef.current.trim() || undefined;
				clearReadingThinking();
				void closeSideThreadRef.current(); // its note lands after the skip
				const answer = dismissedAnswer(toolQuestionKind(p.tool), question);
				void dismissQuestion(
					p.toolCallId,
					reading ? { ...answer, readingThinking: reading } : answer,
					p.key,
				);
				if (busyRef.current) abortInFlightTurn();
				return;
			}
			// The practice discard (owner, 2026-10-04): ask-style — the
			// silent marker route; the conclude synthesis rides the user's
			// next input. The composer returns immediately. Mid-turn the
			// discard also kills the running turn (same park + settle law).
			const problem = activeProblemRef.current;
			if (problem) {
				void dismissProblem(problem.toolCallId);
				if (busyRef.current) abortInFlightTurn();
			}
		},
		[abortInFlightTurn, dismissQuestion, dismissProblem, closeAbortAsk],
	);
	// Mount continuation: if the stored transcript ends with a fulfilled tool
	// (a job result landed while no client was open), resume the lesson — the
	// SDK's sendAutomaticallyWhen only fires inside addToolOutput, so reloads
	// need this nudge. Once per mount; the turn that follows ends in text (or
	// a pending question), so no loop. NEVER while a turn is already running
	// server-side — that would double-run the teacher (the server would 409
	// it; the poll below resumes instead).
	const mountContinuation = useRef(false);
	useEffect(() => {
		if (mountContinuation.current) return;
		mountContinuation.current = true;
		if (!turnInFlight) continueIfOwed(initialMessages);
		// mount-only by design (turnInFlight read at initial value)
	}, []);

	const pendingPlugin = pendingPluginQuestionOf(canonicalMessages);
	const unreadablePlugin = pluginQuestionCallsOf(canonicalMessages).find(call => call.status === "unreadable");
	const pluginOwnsDock = !!pendingPlugin || !!unreadablePlugin;
	const [pluginMicAvailable, setPluginMicAvailable] = useState(false);
	const pluginProblemIdentity = activeProblemOf(canonicalMessages)?.pluginProblem?.problemId;
	const pluginCanonicalIdentity = pendingPlugin?.questionId ?? (unreadablePlugin ? pluginQuestionOccurrenceKey(unreadablePlugin.occurrence) : pluginProblemIdentity ?? null);
	useEffect(() => {
		// Effect reconnection (including StrictMode replay) must renew the
		// canonical read; a retained identity ref cannot certify a connection.
		if (pluginCanonicalIdentity) void reconcile();
	}, [pluginCanonicalIdentity, reconcile]);
	useServerEvent("plugins-changed", () => {
		if ((pluginOwnsDock || pluginProblemIdentity) && status !== "submitted" && status !== "streaming") void reconcile();
	});
	const pending = findPendingToolCall(messages, pendingQuestionOf(nativeMessages));
	/* THE RESULT IN PLACE (owner, 2026-12-22, E1): an answered multiple-choice question stays where it was, with right and
	 * wrong, the explanation and Continue. The answer is saved and the tutor is already at work; everything after the question
	 * stays out of sight until Continue. Only this view holds it: a reload shows the whole conversation (F3), and a send
	 * that was refused leaves no answer in the messages, so the question itself comes back. */
	const [heldFor, setHeldFor] = useState<{ key: string; toolCallId: string; messageId: string } | null>(null);
	const heldSpot = useMemo(() => (heldFor ? heldAt(messages, heldFor.toolCallId, heldFor.messageId) : null), [messages, heldFor]);
	const heldPart = heldSpot ? messages[heldSpot.m]!.parts[heldSpot.p]! : null;
	const held: HeldResult | null = heldFor && heldPart ? { ...heldFor, input: heldPart.input, answer: heldPart.output as QuestionAnswerData } : null;
	const heldRef = useRef(false);
	heldRef.current = held !== null;
	const continueFromResult = useCallback(() => setHeldFor(null), []);
	const holdResult = (question: NonNullable<typeof pending>, answer: QuestionAnswerData) => {
		if (holdsResult(answer)) setHeldFor({ key: question.key, toolCallId: question.toolCallId, messageId: question.messageId });
	};
	const malformedQuestions = malformedQuestionsOf(nativeMessages);
	// The abort handler reads the pending question from a ref (the window
	// listener is mount-scoped; the value it needs is render-scoped).
	const pendingRef = useRef(pending);
	pendingRef.current = pending;
	// A re-ask on the same node keeps the learner's unsent page (a new call id would otherwise open a blank one)
	const pendingCallId = pending?.toolCallId;
	useEffect(() => {
		const p = pendingRef.current;
		if (p) carryInkToReask(messages, p.toolCallId, p.input);
	}, [pendingCallId]);

	// THE ACTIVE PRACTICE PROBLEM (practice sessions, 2026-10-04): the
	// same dock-ownership rule as a pending question — an active problem
	// replaces the composer. Computed from the NATIVE record (the fold is
	// the gate the tools themselves read), not the projected view.
	const activeProblem = useMemo(() => activeProblemOf(nativeMessages), [nativeMessages]);
	const activeProblemOccurrence = useMemo(() => activeProblemOccurrenceOf(nativeMessages), [nativeMessages]);
	const activeProblemRef = useRef(activeProblem);
	activeProblemRef.current = activeProblem;
	// The problem's newest sketch — its kept page (Android plan M3).
	const keptSketch = useMemo(
		() => (activeProblem ? keptSketchOf(nativeMessages as unknown as Parameters<typeof keptSketchOf>[0], activeProblem.toolCallId) : null),
		[activeProblem, nativeMessages],
	);

	const localStream = status === "submitted" || status === "streaming";
	const busy = localStream || turnInFlight || reconciliation !== "ready";
	const busyRef = useRef(busy);
	busyRef.current = busy;
	// The session's course link (fork addition — docs/courses.md): every
	// course session carries Finish (Finish lesson in Learn); the placement
	// test its own tag.
	const course = useMemo(() => courseOfView(messages), [messages]);
	const isLesson = course?.mode === "learn";
	const lessonSkill = isLesson ? course.skills[0]?.name : undefined;
	const sessionFinished = course !== undefined && sessionFinishOf(nativeMessages) !== null;

	// The attach handoff (stream-reattach wave): the moment a resumed
	// stream takes over the rendering — the SDK left "ready", so
	// submitted/streaming means chunks are flowing — localStream covers
	// busy/shimmer/gates on its own. Keeping turnInFlight set would only
	// double-render the shimmer and keep the 1500ms fallback poll fighting
	// the live stream it was a fallback FOR.
	useEffect(() => {
		if (turnInFlight && (status === "submitted" || status === "streaming")) setTurnInFlight(false);
	}, [status, turnInFlight]);

	// THE ONE LIVE LINE (owner, 2026-11-17): the probe turn settles, and the
	// server wakes the planning turn about a second later. Bridge that gap
	// with the line so the lesson reads as one continuous piece of thinking.
	// Only after this client watched a turn run (a reload on an old probed
	// chat never spins), and it gives up after HANDOFF_WAIT_MS so a failed
	// wake cannot spin forever. Separate from turnInFlight on purpose:
	// holding that flag blocks the attach that starts the planning turn.
	const handoffOwed = useMemo(() => probeHandoffOwed(messages), [messages]);
	const sawLiveTurnRef = useRef(false);
	const [handoffWait, setHandoffWait] = useState(false);
	useEffect(() => {
		if (status === "submitted" || status === "streaming") sawLiveTurnRef.current = true;
		if (!handoffOwed || status !== "ready" || turnInFlight || !sawLiveTurnRef.current) {
			setHandoffWait(false);
			return;
		}
		setHandoffWait(true);
		const timer = setTimeout(() => setHandoffWait(false), HANDOFF_WAIT_MS);
		return () => clearTimeout(timer);
	}, [handoffOwed, status, turnInFlight]);
	const turnRunning = status === "submitted" || status === "streaming" || turnInFlight || handoffWait;
	const liveLabel = useMemo(() => pendingLabel(messages), [messages]);
	// The line goes quiet (it keeps its height, so nothing shifts) once the tutor
	// is writing visible text in a live stream; it returns with the next tool or thinking.
	const liveLineQuiet = status === "streaming" && !handoffWait && isWritingText(messages);
	// Stable keys: a live message keeps its component when the saved id replaces its temporary one.
	const keyState = useRef(EMPTY_KEY_STATE);
	const messageKeys = useMemo(() => {
		keyState.current = nextKeyState(keyState.current, messages);
		return keyState.current.keys;
	}, [messages]);
	// Text that mounts after the first render and is already long landed all at once (landed-text.tsx).
	const settledRef = useRef(false);
	useEffect(() => {
		settledRef.current = true;
	}, []);

	// Mid-session discovery (jobs poll, handoff watch): a server-side turn
	// exists that none of our views holds — attach to it through the same
	// resume path as mount reattach (live rendering, instant catch-up). The
	// flag stays as the fallback until the stream attaches (watcher above);
	// concurrent resume calls are SDK-guarded (a newer one aborts the older
	// request), so discovery ticks re-firing this are harmless.
	const turnInFlightRef = useRef(turnInFlight);
	turnInFlightRef.current = turnInFlight;
	const attachToRunningTurn = useCallback(() => {
		setTurnInFlight(true);
		void resumeStream();
	}, [resumeStream]);

	// The practice dock's send (ONE lane, owner 2026-10-05): POSTs the
	// thinking against the ACTIVE problem — whether it claims an answer is
	// read from the text by the agent, not declared here. Starts a turn;
	// the dock stays mounted (the problem is still active until the agent
	// concludes).
	const submitThinking = useCallback(
		(text: string, sketch?: SketchPayload, sketchRef?: string, mark?: ThinkingMark, onAccepted?: () => void): Promise<boolean> => {
			const problem = activeProblemRef.current;
			if (!problem) return Promise.resolve(false);
			return send(
				sketch
					? { type: "thinking", problemCallId: problem.toolCallId, text, sketch, ...mark }
					: sketchRef
						? { type: "thinking", problemCallId: problem.toolCallId, text, sketchRef, ...mark }
						: { type: "thinking", problemCallId: problem.toolCallId, text, ...mark },
					onAccepted,
			);
		},
		[send],
	);

	// Sketch answers (Android plan M1): offered only when the session's
	// model reads images — the stats bar's model control reports the
	// effective model; unknown (still loading) counts as no.
	const [sessionModel, setSessionModel] = useState<string | undefined>();
	const { catalog: modelCatalog } = useModelCatalog();
	const sketchAvailable = useMemo(
		() =>
			!!sessionModel &&
			!!modelCatalog?.models.some((m) => `${m.provider}:${m.id}` === sessionModel && m.input.includes("image")),
		[sessionModel, modelCatalog],
	);

	/** Not known yet: the problem page keeps the room for its drawing buttons, so its bar does not jump. */
	const sketchPending = !sessionModel || !modelCatalog;
	useCannotDraw(!sketchPending && !sketchAvailable);

	// Teach-phase check (W5, vision §2): a pending QUIZ that lands once a
	// plan node is OCCUPIED (phaseAt3 "teach") starts collapsed behind a
	// "Check your understanding" reveal button; probe- and plan-phase
	// questions auto-open as today. Both teach quizzing tools obey the
	// law (owner, 2026-10-09: explain checks join quiz checks behind the
	// reveal); predictions of either mechanic and ask always arrive open.
	// A pending question can never precede its phase's seam in the transcript (the teacher's turn
	// ends at the question call), so the session's current phase IS the
	// question's phase.
	const requiresReveal = pendingPlugin ? pendingPlugin.variant === "teach" && pendingPlugin.input.type === "check" : pending !== null && questionNeedsReveal(pending.tool, pending.input, phaseAt3(messages));

	/* The READING-THINKING channel (owner 2026-10-03): a draft field for
	 * thinking while reading the teaching prose, mounted while a check waits
	 * behind its reveal, riding the check answer (or its dismissal) as the
	 * separate `readingThinking` field. Reset per pending question. */
	const [readingThinkingSeed, setReadingThinkingSeed] = useState({ questionId: null as string | null, value: "", revision: 0 });
	const readingThinkingRef = useRef("");

	const { expandByDefault } = useAppearance().appearance;
	useEffect(() => {
		const unsubscribes = DISCLOSURE_KINDS.map((kind) => {
			const event = kbdEventForChat(DISCLOSURES[kind].action);
			const onToggle = (request: Event) => {
				if (!isShownOnPage(sessionFindScopeRef.current, controller)) return;
				request.preventDefault();
				toggleAllDisclosures(kind, expandByDefault[kind]);
			};
			window.addEventListener(event, onToggle);
			return () => window.removeEventListener(event, onToggle);
		});
		return () => {
			for (const unsubscribe of unsubscribes) unsubscribe();
		};
	}, [controller, expandByDefault]);
	const applyReadingThinking = useCallback((v: string) => {
		readingThinkingRef.current = v;
	}, []);
	const clearReadingThinking = useCallback(() => {
		readingThinkingRef.current = "";
		setReadingThinkingSeed((previous) => ({ ...previous, value: "", revision: previous.revision + 1 }));
	}, []);
	const pendingQuestionId = pendingPlugin ? pluginQuestionOccurrenceKey(pendingPlugin.occurrence) : pending?.key ?? null;
	/* The ASK channel (owner design 2026-11-02): text marked in the learning text gets a
	 * bubble in the margin beside its line, with a floating card for the questions and
	 * follow-ups; the threads ride the record (clarifyThreads) and stay for good. The
	 * marked text waits here, unsent, as a draft until its first question is asked. */
	const clarifyThreads = useClarifyThreads(chatId);
	const [askDraft, setAskDraft] = useState<AskMark | null>(null);
	// The same threads, handed to the margin layer the dock renders beside a pending question's wording (ClarifyWording).
	// A card about the question's wording is open: the dock shows only that wording, so the card has the room (owner, 2026-11-06).
	const [dockAsking, setDockAsking] = useState(false);
	const dockClarify = useMemo(
		() => ({
			threads: clarifyThreads.threads,
			busyKey: clarifyThreads.busyKey,
			error: clarifyThreads.error,
			ask: clarifyThreads.ask,
			draft: askDraft,
			onDraftDone: () => setAskDraft(null),
			onCardOpenChange: setDockAsking,
		}),
		[clarifyThreads.threads, clarifyThreads.busyKey, clarifyThreads.error, clarifyThreads.ask, askDraft],
	);
	useEffect(() => setAskDraft(null), [chatId]);
	useLayoutEffect(() => {
		// Different calls never share a draft; a failed submission of THIS
		// call restores the reading channel alongside the form's snapshot.
		const value = pendingPlugin ? pluginQuestionDraft(pendingPlugin).readingThinking : pendingQuestionId ? questionDraft(pendingQuestionId)?.readingThinking ?? "" : "";
		readingThinkingRef.current = value;
		setReadingThinkingSeed((previous) =>
			previous.questionId === pendingQuestionId && previous.value === value
				? previous
				: { questionId: pendingQuestionId, value, revision: previous.revision + 1 },
		);
	}, [pendingQuestionId, questionDraft, pluginQuestionDraft]);

	// The phase at every message (one linear fold): the transcript draws a
	// color-coded dotted divider at each boundary; the header chip reads the
	// session's current phase.
	const phases = useMemo(() => phaseTimeline(messages), [messages]);
	const retryPlans = useMemo(() => messages.map((m) => retryPlan(m.parts)), [messages]);
	const partKeyLists = useMemo(() => messages.map((m) => partKeys(m.parts)), [messages]);

	const [composerDraftRevision, setComposerDraftRevision] = useState(0);
	const refreshComposer = useCallback(() => setComposerDraftRevision((revision) => revision + 1), []);
	/* The composer draft ref is synchronous, so sends and dictation flushes
	 * read the latest text without a parent render per input event. Explicit
	 * resets still bump a revision so the local field can sync. */
	const textRef = useRef("");
	const composerInputRef = useRef<HTMLDivElement>(null);
	const composerEditRevision = useRef(0);
	const applyText = useCallback((v: string) => {
		textRef.current = v; composerEditRevision.current++;
		refreshComposer();
	}, [refreshComposer]);
	const recordComposerText = useCallback((v: string) => {
		textRef.current = v; composerEditRevision.current++;
	}, []);
	// Saved slot completeness is live, but the session's selected route
	// comes from its own ordinary model control, never today's Strong pin.
	const { catalog, configured, zeroKeys } = useModelSetup(initialConfigured);
	const catalogRef = useRef(catalog);
	catalogRef.current = catalog;
	const recordSelectedModel = useCallback((model: string | undefined) => { submissionModel.observe(model); setSelectedModel(model); }, [submissionModel]);
	const [setupOpen, setSetupOpen] = useState(false);
	const sessionsPanel = useSidebar();
	const { open: openSettings } = useSettingsDialog();
	/* Model, tokens and cost stand behind the ⋮ menu (owner, D10): the row under the box shows when asked for, and when a
	 * model has to be picked (its picker hangs there). */
	const [statsShown, setStatsShownState] = useState(false);
	const setStatsShown = (shown: boolean) => {
		setStatsShownState(shown);
		try { window.localStorage.setItem("lh:session-stats", shown ? "1" : "0"); } catch { /* remembering is a convenience */ }
	};
	useEffect(() => {
		try { setStatsShownState(window.localStorage.getItem("lh:session-stats") === "1"); } catch { /* hidden */ }
		const show = () => setStatsShownState(true);
		window.addEventListener("lh:kbd-open-model-picker", show);
		return () => window.removeEventListener("lh:kbd-open-model-picker", show);
	}, []);
	/** The last explicitly-sent draft (composer send): the
	 *  refusal flow restores it into the composer, where it waits for the
	 *  learner to re-send (Save never auto-sends, owner 2026-10-09).
	 *  Auto-continuations (probe answers) never set it — their refusal
	 *  opens recovery with no replay. */
	const draftRef = useRef<string | null>(null);
	const openingDraftRef = useRef<string | null>(null);
	// Stay above the morphing dock, and adopt a handed-off draft only after
	// mounting. Neither the server render nor hydration reads browser state.
	const [composerImageDraft, setComposerImageDraft] = useState(() => new ClipboardImageDraft());
	const composerClipboard = useLearnerImageClipboard(true, composerImageDraft, () => {
		// Removing a newer attachment while the opening is in flight must
		// not rewrite the recoverable opening with its visually cleared text.
		const opening = submissionRunner.occupied ? openingDraftRef.current : null;
		updateOpeningPromptAfterImageRemoval(chatId, opening ?? textRef.current.trim(), composerImageDraft);
	});
	const [openingError, setOpeningError] = useState<string>();
	const openingMountedRef = useRef(false);
	useEffect(() => {
		openingMountedRef.current = true;
		return () => { openingMountedRef.current = false; };
	}, []);

	const builtinTarget = (question: QuestionData): Extract<PluginSubmissionTarget, { type: "answer" }> | undefined => {
		if (!surfaceTarget || !pending) return;
		return { type: "answer", sessionId: chatId, sessionKind: kind === "practice" ? "practice" : "teaching", surfaceTarget,
			channels: ["answer", "thinking", ...(requiresReveal ? ["readingThinking" as const] : [])],
			question: { ...toClientQuestion(question), occurrence: { messageId: pending.messageId, contentIndex: pending.contentIndex, toolCallId: pending.toolCallId, toolName: pending.tool }, ...(question.questionType ? { questionType: question.questionType } : {}) },
		};
	};
	const prepareBuiltin: PrepareBuiltinSubmission = ({ question, capture, isCurrent, captureImages, carried }: BuiltinSubmissionCapture) => {
		const target = builtinTarget(question), original = pending;
		if (!target || !original || busyRef.current || compacting) return Promise.resolve(false);
		let clipboard: ReturnType<CaptureClipboardSubmission> | undefined;
		return runSubmission(target, signal => {
			const raw = capture();
			const reading = readingThinkingRef.current;
			clipboard = captureImages?.();
			saveQuestionDraft(original.key, { readingThinking: reading });
			return builtinClipboardSubmission(question, raw, requiresReveal ? reading : "", clipboard?.files ?? [], signal);
		}, () => {
			const now = pendingQuestionOf(submissionLive.current.nativeMessages);
			return isCurrent() && !busyRef.current && now?.messageId === original.messageId && now.contentIndex === original.contentIndex && now.toolCallId === original.toolCallId && now.tool === original.tool;
		}, async (prepared, attempt) => {
			if (prepared.type !== "answer") return false;
			const raw = validatePluginBuiltinSubmissionAnswer(question, prepared.answer);
			const answer = buildAnswer(question, { ...raw, ...(carried?.sketch ? { sketch: sketchRefOf(carried.sketch) } : {}), ...(prepared.thinking.text ? { thinking: prepared.thinking.text } : {}), ...(requiresReveal && prepared.readingThinking.text ? { readingThinking: prepared.readingThinking.text } : {}) }, original.tool);
			const images = submissionImages(prepared, target.channels);
			// Save newer native edits without changing the prepared payload.
			capture(); saveQuestionDraft(original.key, { readingThinking: readingThinkingRef.current });
			const input = { type: "answer" as const, toolCallId: original.toolCallId, occurrence: target.question.occurrence, answer: { ...answer, ...(images ? { images } : {}) }, ...(carried?.sketch ? { sketch: carried.sketch } : {}) };
			if (clipboard?.files.length && images) assertClipboardSubmissionFits(chatId, input);
			attempt.deliver();
			holdResult(original, input.answer);
			return send(input, () => { carried?.onAccepted?.(); clipboard?.accepted(); attempt.accepted(); }, original.key, attempt.refused);
		});
	};
	const thinkingTarget = (): Extract<PluginSubmissionTarget, { type: "thinking" }> | undefined => {
		const occurrence = activeProblemOccurrence;
		if (!surfaceTarget || !activeProblem || activeProblem.pluginProblem || !occurrence) return;
		return { type: "thinking", sessionId: chatId, sessionKind: kind === "practice" ? "practice" : "teaching", surfaceTarget, channels: ["content"], problem: { occurrence, statement: (activeProblem.input as { statement: string }).statement } };
	};
	const prepareThinking: PrepareThinkingSubmission = (capture, clear, captureImages, mark, carried) => {
		const target = thinkingTarget();
		if (!target || busyRef.current || compacting) return Promise.resolve(false);
		let captured = "";
		let clipboard: ReturnType<CaptureClipboardSubmission> | undefined;
		return runSubmission(target, async signal => {
			captured = capture();
			clipboard = captureImages?.();
			return { type: "thinking", content: { text: captured, images: await encodeClipboardImages(clipboard?.files ?? [], signal) } };
		}, () => !busyRef.current && JSON.stringify(activeProblemOccurrenceOf(submissionLive.current.nativeMessages)) === JSON.stringify(target.problem.occurrence), async (prepared, attempt) => {
			if (prepared.type !== "thinking") return false;
			if (!prepared.content.text.trim() && !prepared.content.images.length && !carried?.sketch) throw new Error("Thinking text or images are required. Your input has been kept.");
			const input = { type: "thinking" as const, problemCallId: target.problem.occurrence.toolCallId, occurrence: target.problem.occurrence, text: prepared.content.text, ...(prepared.content.images.length ? { images: prepared.content.images.map(image => ({ ...image })) } : {}),
				...(carried?.sketch ? { sketch: carried.sketch } : carried?.sketchRef ? { sketchRef: carried.sketchRef } : {}) };
			if (clipboard?.files.length && input.images) assertClipboardSubmissionFits(chatId, input);
			attempt.deliver();
			let accepted = false;
			let restoreText: RestoreClearedThinking | void;
			return send({ ...input,
				// The confidence button pressed with it (fork): the practice dock asks for it before the capture step runs.
				...(mark?.confidence !== undefined ? { confidence: mark.confidence } : {}), ...(mark?.dontKnow ? { dontKnow: true as const } : {}), ...(mark?.unfinished ? { unfinished: true as const } : {}), ...(mark?.part ? { part: mark.part } : {}) }, () => {
				accepted = true;
				carried?.onAccepted?.();
				clipboard?.accepted();
				attempt.accepted();
			}, undefined, () => {
				if (!accepted) {
					clipboard?.restore();
					if (restoreText) { restoreText(attempt.refused); return; }
				}
				attempt.refused();
			}, () => { restoreText = clear(captured); clipboard?.hide(); });
		});
	};
	const pluginProblemTarget = (): Extract<PluginSubmissionTarget, { type: "plugin-problem-submission" }> | undefined => {
		const original = activeProblem?.pluginProblem, occurrence = activeProblemOccurrence;
		if (!surfaceTarget || !original || !occurrence) return;
		return { type: "plugin-problem-submission", sessionId: chatId, sessionKind: "practice", surfaceTarget,
			channels: ["submission", "thinking"], problem: { problemId: original.problemId, occurrence, pluginId: original.pluginId, typeId: original.typeId, contractVersion: original.contractVersion, label: original.label, statement: original.input.statement } };
	};
	const preparePluginProblem: PreparePluginProblemSubmission = (capture, isCurrent, onAccepted) => {
		const original = activeProblem?.pluginProblem, occurrence = activeProblemOccurrence, target = pluginProblemTarget();
		if (!target || !original || !occurrence || busyRef.current || compacting) return Promise.resolve(false);
		return runSubmission(target, () => {
			const raw = capture();
			return { type: "plugin-problem-submission", submission: raw.submission, submissionImages: [], thinking: { text: raw.thinking ?? "", images: [] } };
		}, () => isCurrent() && !busyRef.current && activeProblemOf(submissionLive.current.nativeMessages)?.pluginProblem?.problemId === original.problemId, async (prepared, attempt) => {
			if (prepared.type !== "plugin-problem-submission") return false;
			const images = { ...(prepared.submissionImages.length ? { submission: prepared.submissionImages } : {}), ...(prepared.thinking.images.length ? { thinking: prepared.thinking.images } : {}) };
			attempt.deliver();
			return send({ type: "plugin-problem-submission", problemId: original.problemId, occurrence, submission: prepared.submission as Extract<ChatInput, { type: "plugin-problem-submission" }>["submission"],
				thinking: prepared.thinking.text, ...(Object.keys(images).length ? { images } : {}),
			}, () => { onAccepted(); attempt.accepted(); }, undefined, attempt.refused);
		});
	};
	const pluginQuestionTarget = (): Extract<PluginSubmissionTarget, { type: "plugin-question-answer" }> | undefined => {
		if (!surfaceTarget || !pendingPlugin) return;
		const original = pendingPlugin;
		return { type: "plugin-question-answer", sessionId: chatId, sessionKind: kind === "practice" ? "practice" : "teaching", surfaceTarget,
			channels: ["answer", ...(original.showThinking ? ["thinking" as const] : []), ...(requiresReveal ? ["readingThinking" as const] : [])],
			question: { questionId: original.questionId, occurrence: original.occurrence, pluginId: original.pluginId, typeId: original.typeId, contractVersion: original.contractVersion, label: original.label, variant: original.variant, showThinking: original.showThinking },
		};
	};
	const preparePluginQuestion: PreparePluginQuestionSubmission = (capture, isCurrent) => {
		const target = pluginQuestionTarget();
		if (!target || !pendingPlugin || busyRef.current || compacting) return Promise.resolve(false);
		const original = pendingPlugin;
		return runSubmission(target, () => {
			const raw = capture();
			return { type: "plugin-question-answer", answer: raw.answer, answerImages: [], thinking: { text: raw.thinking ?? "", images: [] }, readingThinking: { text: raw.readingThinking ?? "", images: [] } };
		}, () => isCurrent() && !busyRef.current && pendingPluginQuestionOf(submissionLive.current.nativeMessages)?.questionId === original.questionId, async (prepared, attempt) => {
			if (prepared.type !== "plugin-question-answer") return false;
			const images = submissionImages(prepared, target.channels);
			attempt.deliver();
			return send({ type: "plugin-question-answer", questionId: original.questionId, occurrence: original.occurrence, answer: prepared.answer as Extract<ChatInput, { type: "plugin-question-answer" }>["answer"],
				...(original.showThinking ? { thinking: prepared.thinking.text } : {}), ...(requiresReveal ? { readingThinking: prepared.readingThinking.text } : {}), ...(images ? { images } : {}),
			}, attempt.accepted, undefined, attempt.refused);
		});
	};
	const prepareText = (supplied?: string, openingAccepted?: () => void, beforePost?: (captured: string) => boolean, captureImages?: CaptureClipboardSubmission) => {
		const target = textTarget();
		if (!target || pendingRef.current || pluginOwnsDock || activeProblemRef.current || compacting) return Promise.resolve(false);
		if (!busyRef.current && zeroKeys) { setSetupOpen(true); return Promise.resolve(false); }
		if (!busyRef.current && selectedModelUnavailable(catalog, selectedModel)) { openModelPicker(); return Promise.resolve(false); }
		let captured = "", capturedRevision = 0;
		let clipboard: ReturnType<CaptureClipboardSubmission> | undefined;
		return runSubmission(target, async signal => {
			capturedRevision = composerEditRevision.current;
			captured = supplied ?? textRef.current.trim();
			clipboard = captureImages?.();
			return { type: "text", content: { text: captured, images: await encodeClipboardImages(clipboard?.files ?? [], signal) } };
		}, () => submissionLive.current.ready && !pendingQuestionOf(submissionLive.current.nativeMessages) && !pendingPluginQuestionOf(submissionLive.current.nativeMessages) && !activeProblemOf(submissionLive.current.nativeMessages), async (prepared, attempt) => {
			if (prepared.type !== "text") return false;
			if (!prepared.content.text.trim() && !prepared.content.images.length) throw new Error("Message text or images are required. Your input has been kept.");
			if (beforePost && !beforePost(captured)) { attempt.cancel(); return false; }
			const input = { type: "text" as const, text: prepared.content.text, ...(prepared.content.images.length ? { images: prepared.content.images.map(image => ({ ...image })) } : {}) };
			if (clipboard?.files.length && input.images) assertClipboardSubmissionFits(chatId, input);
			draftRef.current = captured;
			const clearText = () => {
				if (isPathInputComposing(composerInputRef.current) || composerEditRevision.current !== capturedRevision || textRef.current.trim() !== captured) return;
				const previous = textRef.current;
				applyText("");
				return previous;
			};
			let previewed = false, delivered = false;
			let clearedText: string | undefined;
			const preview = () => {
				previewed = true;
				clearedText = clearText();
				clipboard?.hide();
			};
			const accepted = () => {
				delivered = true;
				// A queued steer has no optimistic transcript row. Its existing
				// ACK clears the draft unless it fell back to an ordinary send.
				if (!previewed) clearText();
				clipboard?.accepted();
				openingAccepted?.();
				attempt.accepted();
			};
			const settled = () => {
				if (previewed && !delivered && submissionMounted.current) {
					clipboard?.restore();
					const previous = clearedText;
					if (previous) {
						// This restore owns the failed text, including for BYOK refusal.
						// Do not queue a stale external reset over the learner's IME.
						if (draftRef.current === captured) draftRef.current = null;
						afterPathInputComposition(composerInputRef.current, () => {
							if (submissionMounted.current) applyText(restoreSubmittedText(previous, textRef.current));
							attempt.refused();
						});
						return;
					}
				}
				attempt.refused();
			};
			attempt.deliver();
			if (busyRef.current) return steer(prepared.content.text, prepared.content.images, accepted, settled, preview);
			return send(input, accepted, undefined, settled, preview);
		});
	};

	const deliverOpeningPrompt = (prompt: string, options: { captureNative?: boolean; imageDraft?: ClipboardImageDraft; captureImages?: CaptureClipboardSubmission } = {}) => {
		let submitted = prompt;
		openingDraftRef.current = prompt;
		// Mark attempted BEFORE the POST: a remount restores the draft but
		// must not race or replay the still-arriving request.
		const stashAttempt = (text: string) => stashOpeningPrompt(chatId, text, true, options.imageDraft);
		if (!stashAttempt(prompt)) {
			setOpeningError(OPENING_PROMPT_FAILURE);
			return;
		}
		setOpeningError(undefined);
		draftRef.current = prompt; // The existing 503 flow must restore it too.
		void waitForMaterialsRead(chatId).then(() => prepareText(options.captureNative ? undefined : prompt, () => {
			clearOpeningPrompt(chatId);
			openingDraftRef.current = null;
			if (draftRef.current === submitted) draftRef.current = null;
		}, captured => {
			submitted = captured; openingDraftRef.current = captured;
			const saved = stashAttempt(captured);
			if (!saved) setOpeningError(OPENING_PROMPT_FAILURE);
			return saved;
		}, options.captureImages)).then(accepted => {
			if (!accepted && openingMountedRef.current && openingDraftRef.current === prompt && !textRef.current) {
				applyText(prompt);
			}
		});
	};

	const sentInitial = useRef(false);
	useEffect(() => {
		if (sentInitial.current || !surfaceTarget) return;
		return scheduleOpeningSubmission(
			() => !sentInitial.current && submissionMounted.current && submissionLive.current.surfaceTarget === surfaceTarget && !!findSurfaceBoundary(surfaceTarget),
			() => {
				sentInitial.current = true;
				const entry = readOpeningPromptEntry(chatId);
				const imageDraft = entry?.imageDraft;
				const missingImages = !imageDraft && !!entry?.imageCount;
				const prompt = entry && (imageDraft || missingImages) ? entry.text : initialPrompt || entry?.text || "";
				if (!initialPromptOwed(initialMessages, prompt, missingImages || !!imageDraft?.images.length)) {
					if (initialMessages.some(m => m.role === "user" || m.role === "assistant")) clearOpeningPrompt(chatId);
					return;
				}
				openingDraftRef.current = prompt;
				applyText(prompt);
				if (imageDraft) setComposerImageDraft(imageDraft);
				if (missingImages) {
					setOpeningError(OPENING_IMAGES_LOST);
					return; // A document fallback must not send an incomplete draft.
				}
				if (entry?.attempted || initiallyInFlight) return; // Explicit resend only.
				// Automatic opening sends only the source snapshot. It must not
				// pick up the learner's subsequent edits on the destination page.
				const openingImages = imageDraft && composerClipboard.captureFrom(imageDraft);
				deliverOpeningPrompt(prompt, { imageDraft, captureImages: openingImages ? () => openingImages : undefined });
			},
		);
	}, [chatId, initialPrompt, initialMessages, initiallyInFlight, surfaceTarget, deliverOpeningPrompt, applyText, composerClipboard]);

	useEffect(() => {
		if (!hasConfirmedConversation) return;
		clearOpeningPrompt(chatId);
		// A later canonical read may confirm a lost acknowledgment. Clear
		// only the unchanged recovered draft, never the learner's newer work.
		const opening = openingDraftRef.current;
		if (opening !== null && textRef.current === opening) {
			afterPathInputComposition(composerInputRef.current, () => {
				if (submissionMounted.current && textRef.current === opening) applyText("");
			});
		}
		if (draftRef.current === opening) draftRef.current = null;
		openingDraftRef.current = null;
		setOpeningError(undefined);
	}, [chatId, hasConfirmedConversation, applyText]);

	// THE BYOK REFUSAL (owner, 2026-09-22): a send that lands the server's
	// 503 models_not_configured envelope renders as the SETUP FLOW, never
	// the error banner. The gate refuses BEFORE the write-ahead persist,
	// so the server record is the truth minus the refused send — the
	// optimistic message is an orphan that goes HOME: refetch the record,
	// drop the orphan, put the draft back in the composer, open the
	// dialog (the prefilled tiers carry their picks, the unpinned ones the
	// "needed" marks). The draft stays in the composer until the learner
	// re-sends it (owner ruling 2026-10-09).
	useEffect(() => {
		if (!error) return;
		const missing = parseModelsRefusal(error.message);
		// The key-refusal twin (zero-keys wave): a pinned model whose
		// provider key is gone also restores the draft. With another provider
		// connected, repair belongs to the ordinary current-session picker;
		// otherwise setup derives its exclusive provider/loading stage.
		const keyRefused = parseProviderKeyRefusal(error.message);
		if (!missing && !keyRefused) return; // a real error keeps the honest banner
		// ORDER MATTERS: clearError() flips this effect's own dep (`error`)
		// and would cancel the in-flight work below — so the banner dismiss,
		// the draft restore, and the dialog open all land TOGETHER after the
		// record refetch (the honest truth minus the refused send).
		let cancelled = false;
		void (async () => {
			try { await readRecord({ isCurrent: () => !cancelled }); }
			catch { /* refusal handling still restores the draft on a failed read */ }
			if (cancelled) return;
			// Setup and the picker take focus; let the active IME finish before
			// either one can interrupt the draft recovery queued by the send.
			afterPathInputComposition(composerInputRef.current, () => {
				if (cancelled) return;
				if (draftRef.current !== null) {
					if (!textRef.current) applyText(draftRef.current);
					draftRef.current = null;
				}
				clearError();
				if (keyRefused && catalogRef.current?.providers.some((p) => p.keyPresent)) openModelPicker();
				else setSetupOpen(true);
			});
		})();
		return () => {
			cancelled = true;
		};
		// (readRecord/clearError are stable per useChat instance — the
		//  dep pair [error, chatId] is what the flow actually keys on.)
	}, [error, chatId, readRecord]);
	// Voice dictation (STT wave, 2026-09-17): finals append at the end of
	// the current text (the page owns the separator, dictate-flush style);
	// interims ghost in the stats bar's middle slot next to the meter.
	// TAB CYCLES THE CHAT'S FIELDS (owner, keyboard round 2026-10-06):
	// reading-thinking → the active dock's field → the composer, in
	// visual order, forward-only with wrap; Tab from anywhere else
	// focuses the first live field (navigate IN). Gathered from live
	// DOM at event time — the docks mount and unmount, refs would go
	// stale. The quiz dock's rows↔thinking claim never reaches here.
	const cycleChatFields = useCallback((): readonly HTMLElement[] => {
		const pick = (sel: string) => Array.from(document.querySelectorAll<HTMLElement>(sel));
		return [
			...pick('[data-testid="reading-thinking-field"] [data-file-path-input]'),
			...pick('[data-testid="question-dock"] [data-file-path-input]'),
			...pick('[data-testid="practice-dock"] [data-file-path-input]'),
			...pick('[data-testid="composer"] [data-file-path-input]'),
		];
	}, []);
	useFieldCycle(cycleChatFields);
	const recording = useDictation({
		// Ref-first (see textRef): the join is computed from the mirror so a
		// send resuming after `await finish()` reads the dictated tail.
		append: (t, withdraw) => { if (!pluginOwnsDock) applyText(joinDictation(textRef.current, t, withdraw)); },
		disabled: pluginOwnsDock && !pluginMicAvailable,
		// the lesson's language picks the dictation language
		chatId,
	});
	const dictation: Dictation = { ...recording,
		phase: recording.destinationId === "main" ? recording.phase : "idle",
		active: recording.destinationId === "main" && recording.active,
		error: recording.destinationId === "main" ? recording.error : null,
		blocked: recording.destinationId !== "main" && recording.active,
	};
	/* When a dictation run ends, the bare composer takes focus (owner
	 * 2026-10-01) — the hands are already on the keyboard from the stop.
	 * Falling edge of `active` only (idle→idle never focuses), and ONLY the
	 * composer: with a question pending the Composer is unmounted, the ref
	 * is null, and the thinking field is left alone by design. */
	const dictationWasActiveRef = useRef(false);
	const sideComposer = useCallback(() => composerInputRef.current, []);
	// The shell stays mounted through composer, quiz and practice variants.
	const sideDockAnchor = useCallback(() => sessionFindScopeRef.current?.querySelector<HTMLElement>("[data-attachment-composer]") ?? null, []);

	// CITE (2026-10-31): selected tutor text → a citation chip in the
	// composer, then its comment popover. The transcript's scroll element
	// arrives late (StickToBottom attaches it), so it is reported up.
	const [transcriptElement, setTranscriptElement] = useState<HTMLElement | null>(null);
	const [citationEdit, setCitationEdit] = useState<CitationEditTarget | null>(null);
	const lastCiteInputRef = useRef<HTMLElement | null>(null);
	const citeInput = useCallback(() => {
		const fields = cycleChatFields();
		return fields.find((field) => field === lastCiteInputRef.current) ?? fields[0] ?? composerInputRef.current;
	}, [cycleChatFields]);
	useEffect(() => {
		const remember = (event: FocusEvent) => {
			const input = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-file-path-input]") : null;
			if (input && cycleChatFields().includes(input)) lastCiteInputRef.current = input;
		};
		document.addEventListener("focusin", remember);
		return () => document.removeEventListener("focusin", remember);
	}, [cycleChatFields]);
	const citeAction = useMemo(
		() => createCiteAction({ chatId, composer: citeInput, openEditor: setCitationEdit }),
		[chatId, citeInput],
	);
	// FORK (owner, 2026-11-12): upstream's selection toolbar, side questions and companion are switched off
	// (fork-switches.ts). The hook stays mounted; every way in and every read of its open state is gated on this.
	const sideTools = upstreamSelectionTools.current;
	// One durable companion per explanation/check, in teaching AND practice.
	// Main requests append new raw exchanges from every thread; closing only hides the UI.
	const workingRef = useRef("");
	const sideThread = useSideThread(chatId, nativeMessages, () => {
		// Plugin editors own opaque answer/submission values. Only host Thinking
		// is safe helper context; read its live draft without introspecting the renderer.
		if (pendingPlugin) return pendingPlugin.showThinking ? pluginQuestionDraft(pendingPlugin).thinking : "";
		if (activeProblem?.pluginProblem) return pluginProblemDraft(activeProblem.pluginProblem).thinking;
		return workingRef.current;
	}, { canonicalMessages, historyReady: !busy && (status === "ready" || status === "error") });
	const sideNavigation = useRef(0);
	const { restorePanel: restoreSidePanel, leave: leaveSideView } = sideThread;
	const { cancelFloatingRestore, openSideThreadView, floatSideThreadView, closeSideThreadView, popoverProps } = useNativeFloatingSideThread(surfaceTarget, sideThread);
	useLayoutEffect(() => {
		const boundary = findSurfaceBoundary(surfaceTarget);
		const panel = boundary?.rightPanel;
		if (!boundary || !panel) return;
		const generation = {};
		const sync = () => {
			if (boundary.signal.aborted || !panel.isLayoutReady()) return;
			const intent = panel.getLayout().entries.find(entry => entry.id[0] === NATIVE_SIDE_PANEL);
			if (!intent?.nativeThread) return;
			panel.requestRemembered(intent, generation, opening => {
				void restoreSidePanel(intent.nativeThread!, opening.signal).then(result => {
					if (result === "missing") opening.dispose();
					else if (result === "failed" || result === "expired") opening.fail();
				});
			}, boundary.signal);
		};
		const unsubscribe = panel.subscribe(sync);
		const expire = () => { sideNavigation.current++; leaveSideView(); };
		boundary.signal.addEventListener("abort", expire, { once: true });
		sync();
		return () => { unsubscribe(); boundary.signal.removeEventListener("abort", expire); if (!boundary.signal.aborted) expire(); };
	}, [surfaceTarget, restoreSidePanel, leaveSideView]);
	const closeSideThread = useCallback(() => {
		const id = sideThread.state?.threadId;
		if (!id) return;
		const navigation = ++sideNavigation.current;
		const docked = sideThread.state?.mode === "panel";
		void recording.finishFor(`side:${id}`).then(() => {
			if (navigation !== sideNavigation.current) return;
			if (docked) findSurfaceBoundary(surfaceTarget)?.rightPanel?.forgetIntent(NATIVE_SIDE_PANEL_IDENTITY);
			closeSideThreadView(id);
		}, () => {}); // Keep the companion and its dictation error visible.
	}, [recording.finishFor, sideThread.state?.threadId, sideThread.state?.mode, closeSideThreadView, surfaceTarget]);
	const expandSideThread = () => { sideNavigation.current++; sideThread.expand(); };
	const floatSideThread = () => { sideNavigation.current++; floatSideThreadView(); };
	const revealDockedSideThread = useCallback(() => {
		const panel = findSurfaceBoundary(surfaceTarget)?.rightPanel;
		if (!panel || (panel.getSnapshot().active === NATIVE_SIDE_PANEL && panel.getSnapshot().visible) || !panel.getSnapshot().entries.some(entry => entry.id === NATIVE_SIDE_PANEL)) return false;
		panel.select(NATIVE_SIDE_PANEL);
		const input = panel.region.querySelector<HTMLElement>('[data-testid="side-thread-input"]');
		if (isInteractionScopeEligible(input, controller)) input?.focus({ preventScroll: true });
		return true;
	}, [surfaceTarget, controller]);
	const openSideThread = useCallback((args: SideThreadOpenArgs) => {
		revealDockedSideThread();
		const navigation = ++sideNavigation.current;
		cancelFloatingRestore();
		const current = sideThread.state;
		// An explicit floating opening supersedes a still-pending restored dock.
		// Never let its delayed read retarget the newly chosen conversation.
		if (current?.mode !== "panel") findSurfaceBoundary(surfaceTarget)?.rightPanel?.forgetIntent(NATIVE_SIDE_PANEL_IDENTITY);
		const source = args.sourceMessageId ?? args.passage?.sourceMessageId ?? (args.questionCallId ? nativeMessages.find((message) => message.role === "assistant" &&
			message.content.some((block) => block.type === "toolCall" && block.id === args.questionCallId))?.id : undefined);
		if (current && current.segmentId !== sideSegmentId(nativeMessages, source) && recording.active && recording.destinationId === `side:${current.threadId}`) {
			void recording.finishFor(`side:${current.threadId}`).then(() => {
				if (navigation === sideNavigation.current) openSideThreadView(args);
			}, () => {});
		} else openSideThreadView(args);
	}, [nativeMessages, recording.active, recording.destinationId, recording.finishFor, openSideThreadView, sideThread.state, revealDockedSideThread, cancelFloatingRestore, surfaceTarget]);
	const goToCurrentSideStep = sideThread.state && sideThread.currentSegmentId && sideThread.state.segmentId !== sideThread.currentSegmentId
		? () => openSideThread({ sourceMessageId: sideThread.currentSegmentId!, anchor: sideThread.state!.anchor }) : undefined;
	const sideDictationFor = (id: string) => {
		const destinationId = `side:${id}`;
		const owns = recording.destinationId === destinationId;
		return { phase: owns ? recording.phase : "idle" as const, active: owns && recording.active,
			blocked: !owns && recording.active, error: owns ? recording.error : null, levelRef: recording.levelRef,
			toggle: () => recording.toggleFor({ id: destinationId, append: (text) => sideThread.saveDraft(id, joinDictation(sideThread.draftFor(id), text), true) }),
			finish: () => recording.finishFor(destinationId), controlRef: owns ? recording.controlRef : undefined };
	};
	const dockActionPrefix = useId();
	// Only reached with sideTools on: the transcript drops the side segments when it is off.
	const renderSideAction = (sourceMessageId: string, id?: string) => {
		const hasHistory = sideThread.threads.some((thread) => thread.anchor.messageId === sourceMessageId && thread.messages.length > 0);
		return <Button id={id} type="button" variant="ghost" size="icon-xs" data-testid="side-conversation-button" data-side-segment-id={sourceMessageId}
			data-has-history={hasHistory} aria-label={hasHistory ? "Open side conversation" : "Ask a side question"}
			title={hasHistory ? "Open side conversation" : "Ask a side question"}
			className={hasHistory ? "border border-border/60 text-muted-foreground focus-visible:text-foreground" : TRANSCRIPT_QUIET_ACTION_INK}
			onClick={(event) => openSideThread({ sourceMessageId, anchor: { kind: "element", element: transcriptActionAnchor(event.currentTarget) } })}>
			<MessageCircleQuestionIcon aria-hidden className="size-3.5" fill="currentColor" fillOpacity={hasHistory ? 0.12 : 0} />
		</Button>;
	};
	const sideThreadStateRef = useRef(sideTools ? sideThread.state : null);
	sideThreadStateRef.current = sideTools ? sideThread.state : null;
	const closeSideThreadRef = useRef(closeSideThread);
	closeSideThreadRef.current = closeSideThread;
	const toggleQuestionThread = useCallback(() => {
		if (!upstreamSelectionTools.current || !isShownOnPage(sessionFindScopeRef.current, controller)) return;
		if (revealDockedSideThread()) return;
		if (sideThreadStateRef.current) closeSideThreadRef.current();
		else openSideThread({ anchor: { kind: "composer" }, questionCallId: pendingRef.current?.toolCallId });
	}, [controller, openSideThread, revealDockedSideThread]);
	useEffect(() => {
		window.addEventListener(kbdEventForChat("toggle-question-thread"), toggleQuestionThread);
		return () => window.removeEventListener(kbdEventForChat("toggle-question-thread"), toggleQuestionThread);
	}, [toggleQuestionThread]);
	// Advancing the lesson does not close or disable an old conversation.
	const sideActions = useMemo(() => createSideQuestionActions({ open: openSideThread }), [openSideThread]);
	// One toolbar for tutor text: Cite and the side questions (upstream), plugin selection actions (upstream) and the fork's Ask (a margin thread on that line).
	const askAction = useMemo(() => createAskAction({ onAsk: setAskDraft }), []);
	const selectionActions = useMemo(() => selectionActionsFor([citeAction, ...sideActions, askAction], pluginSnapshot.plugins, pluginManager, {
		sessionId: chatId, kind: kind === "practice" ? "practice" : "teaching", surfaceTarget,
	}), [citeAction, sideActions, askAction, pluginSnapshot.plugins, pluginManager, chatId, kind, surfaceTarget]);
	const router = useRouter();
	const transcriptElementRef = useRef<HTMLElement | null>(null);
	transcriptElementRef.current = transcriptElement;
	const citationActions = useMemo<CitationActions>(() => ({
		editComment: (citation, source) => setCitationEdit({ citation, link: source.link, start: source.start, host: source.host, input: source.host.closest<HTMLElement>("[data-file-path-input]") ?? undefined }),
		openSource: (citation) => {
			const context = scrollContextRef.current;
			revealCitationSource({
				transcript: transcriptElementRef.current,
				scroll: context ? { scrollRef: context.scrollRef, stopScroll: context.stopScroll } : null,
				citation,
				currentChatId: chatId,
				navigate: (href) => router.push(href),
			});
		},
	}), [chatId, router]);
	useEffect(() => {
		if (dictation.active) {
			dictationWasActiveRef.current = true;
		} else if (dictationWasActiveRef.current) {
			dictationWasActiveRef.current = false;
			// Do not steal focus from a helper or a newer interaction owner.
			if (!document.activeElement?.closest('[data-testid="side-thread"]') && !rightPanelOrigin(document.activeElement) && isInteractionScopeEligible(composerInputRef.current, controller)) composerInputRef.current!.focus();
		}
	}, [dictation.active, controller]);

	// Jobs never gate the composer (contracts.ts "THE ASYNC PROTOCOL" §4): job
	// tools resolve with an ack mid-turn, so the learner can interject while
	// sub-agents run — a feature, not a race: the wake pipeline queues steers
	// until the current turn ends. Only a QUESTION pending or a turn in
	// flight (client or server-side wake turn) gates sending.
	// A LIVE dictation also makes the composer sendable (owner 2026-10-01):
	// the spoken text is deferred in the run's buffer — Enter must be able
	// to trigger the finish-first send (see onSend), not be gated out by an
	// empty textarea. If nothing was said, the send is a harmless no-op.
	// Steering (2026-10-03): a turn in flight no longer gates the composer —
	// Enter while a turn runs STEERS it (the quiet queue above the composer);
	// a pending question still owns the interaction (the dock replaces the
	// composer, and there is no live turn to steer anyway — questions end
	// turns).
	// Compaction (owner round 14): the RUNNING state — compaction-changed
	// flips it; the send paths, canSend, and the docks gate on it (the
	// server's registry mutex is the structural gate; this is the
	// affordance).
	const [compacting, setCompacting] = useState(initiallyCompacting);
	// the wish that follows a swapped problem (swapProblem): sent once the problem is gone and nothing runs
	useEffect(() => {
		if (!swap || busy || compacting) return;
		if (activeProblem?.toolCallId === swap.callId) return;
		setSwap(null);
		if (!activeProblem) void prepareText(SWAP_TEXT[swap.to]);
	}, [swap, busy, compacting, activeProblem]);
	submissionLive.current.ready = !compacting && reconciliation === "ready";
	// A failed model response (issue #110): Retry keeps the saved input
	// and completed work, without another learner message. Offered from
	// "error" too: a dropped stream leaves the model there, and send()
	// recovers from it. Later compaction requires new input instead.
	const retryable = !pluginOwnsDock && (status === "ready" || status === "error") && !busy && !compacting && endsInFailedTurn(nativeMessages);
	const retryFailedTurn = () => retryFailedResponse(send, draftRef);
	// "Retry on <model>" (owner, 2026-11-13): offered, never automatic, between API-key models only.
	const fallbackTarget = useMemo(() => retryFallbackModel({ error: error?.message, session: sessionModel, catalog: modelCatalog }), [error?.message, sessionModel, modelCatalog]);
	const sendAllowed = !pluginOwnsDock && reconciliation === "ready" && !pending && !activeProblem && !compacting && !submissionRunner.occupied;
	const pendingTextTarget = textTarget();
	const pendingTextInput = !!pendingTextTarget && !!pluginManager?.hasPendingSubmissionInput(pendingTextTarget);
	const pendingThinkingTarget = thinkingTarget();
	const pendingThinkingInput = !!pendingThinkingTarget && !!pluginManager?.hasPendingSubmissionInput(pendingThinkingTarget);

	/* THE PRACTICE PAUSE (owner round 16): between problems — practice
	 * kind, nothing active, nothing in flight, and at least one problem
	 * has ever been posed (the fresh session's opening turn is owed, not
	 * the move-on). Enter-on-empty and the Next chip both key on it. */
	const nextReady =
		kind === "practice" &&
		!sessionFinished &&
		!pending &&
		!pluginOwnsDock &&
		!activeProblem &&
		!compacting &&
		!busy &&
		nativeMessages.some(
			(m) => m.role === "assistant" && m.content.some(
					(b, contentIndex) => b.type === "toolCall" && !!practiceProblemForCall(nativeMessages, { messageId: m.id, contentIndex, toolCallId: b.id, toolName: b.name }),
				),
		);
	/* THE PROBLEM PAGE (2026-12-22): what the tutor has answered since the newest check, and, once the problem is concluded,
	 * the solution where the page was. `pageProblem` is the problem whose page is (or was last) open. */
	const [pageProblem, setPageProblem] = useState<string | null>(null);
	const partsDone = useMemo(() => (activeProblem ? partsDoneOf(nativeMessages, activeProblem.toolCallId) : undefined), [nativeMessages, activeProblem?.toolCallId]);
	const answeredWork = useMemo(() => (activeProblem ? workReplyOf(messages, activeProblem.toolCallId, busy) : null), [messages, activeProblem, busy]);
	/** Why the last turn failed, with the way to try again: in the conversation, and on the problem page, which covers it. */
	const turnFailure = error ? (
		<TurnFailure message={error.message} onRetry={retryable ? retryFailedTurn : undefined}>
			{retryable && fallbackTarget && (
				<RetryOnFallback
					chatId={chatId}
					target={fallbackTarget}
					onSwitched={(model) => {
						setSessionModel(model);
						recordSelectedModel(model);
						retryFailedTurn();
					}}
				/>
			)}
		</TurnFailure>
	) : null;
	const solved = useMemo(() => (pageProblem !== null && activeProblem === null ? solvedProblemOf(messages, pageProblem) : null), [messages, activeProblem, pageProblem]);
	/* THE ENDING (owner, 2026-12-22, E4): a session that finishes while it is open here ends on a page of its own, once the
	 * tutor's last turn is done and nothing else is still on show. A session that was already finished opens on its
	 * conversation (F5); the card at the end holds the same. */
	const [ending, setEnding] = useState<"no" | "owed" | "seen">("no");
	const wasFinished = useRef(sessionFinished);
	useEffect(() => {
		if (sessionFinished && !wasFinished.current) setEnding("owed");
		wasFinished.current = sessionFinished;
	}, [sessionFinished]);
	const endingOpen = ending === "owed" && !turnRunning && !held && !solved && !pending;
	// The read-back card's dispute (Android plan M2): the newest reading of
	// each sketch, and whether a dispute can go out now — idle, no question
	// waiting (the dock owns that moment), no compaction running.
	const sketchReads = useMemo(() => {
		const states = sketchStatesOf(nativeMessages as unknown as Parameters<typeof sketchStatesOf>[0]);
		const newestRead = new Map<string, string>();
		for (const m of nativeMessages) {
			if ((m as { role?: string }).role !== "assistant") continue;
			for (const b of (m as { content: Array<{ type: string; id?: string; name?: string; arguments?: unknown }> }).content) {
				if (b.type !== "toolCall" || b.name !== READ_SKETCH_TOOL || !b.id) continue;
				const id = readSketchCall(b.arguments)?.sketchId;
				if (id) newestRead.set(id, b.id);
			}
		}
		return JSON.stringify([...newestRead].map(([id, callId]) => [id, callId, states.get(id)?.disputed === true]));
	}, [nativeMessages]);
	// From the text, not from the messages: a streamed word changes the messages, and this value redraws every card that reads it.
	const sketchDispute = useMemo(() => {
		const reads = JSON.parse(sketchReads) as [string, string, boolean][];
		const newestRead = new Map(reads.map(([id, callId]) => [id, callId]));
		const disputed = new Set(reads.filter(([, , is]) => is).map(([id]) => id));
		const idle = !busy && !compacting;
		// A waiting question does not hide it (owner, 2026-11-29): the dispute withdraws that question.
		const newestState = (sketchId: string): "available" | "disputed" | "none" =>
			!newestRead.has(sketchId) ? "none" : disputed.has(sketchId) ? "disputed" : idle ? "available" : "none";
		return {
			isNewest: (sketchId: string, toolCallId: string): boolean => newestRead.get(sketchId) === toolCallId,
			newestState,
			state: (sketchId: string, toolCallId: string): "available" | "disputed" | "none" =>
				newestRead.get(sketchId) !== toolCallId ? "none" : newestState(sketchId),
			send: (sketchId: string, text?: string) => {
				void send(text ? { type: "dispute", sketchId, text } : { type: "dispute", sketchId });
			},
		};
	}, [sketchReads, busy, compacting, send]);

	const shownParts = activeProblem ? shownWithReply(messages, activeProblem.toolCallId) : [];
	const readSketchId = answeredWork?.sketchId;
	const workReply: WorkReply | null = answeredWork && {
		...answeredWork,
		...(turnFailure && !busy ? { failed: turnFailure } : {}),
		...(shownParts.length > 0 ? { shown: shownParts.map((part, i) => <ToolPartRenderer key={part.toolCallId ?? i} part={part} />) } : {}),
		...(readSketchId && sketchDispute.newestState(readSketchId) === "available" ? { onDispute: (text?: string) => sketchDispute.send(readSketchId, text) } : {}),
	};

	// One box per sketch (owner, 2026-10-29): see sketch-readings.ts.
	const lastSketchReadings = useRef<BuiltSketchReadings>(undefined);
	const sketchReadings = useMemo(() => buildSketchReadings(messages, lastSketchReadings.current), [messages]);
	useEffect(() => { lastSketchReadings.current = sketchReadings; }, [sketchReadings]);

	const sendNext = useCallback(() => {
		if (!nextReady || submissionRunner.occupied) return;
		if (openingDraftRef.current === null && composerClipboard.images.length) { void prepareText(undefined, undefined, undefined, composerClipboard.capture); return; }
		if (pendingTextInput) { void prepareText(); return; }
		void send({ type: "next" });
	}, [nextReady, send, submissionRunner, pendingTextInput, composerClipboard]);


	const syncFromServer = useCallback(async () => {
		const record = await readRecord().catch(() => undefined);
		if (!record) return;
		if (Array.isArray(record.turns)) setTurns(record.turns);
		setPricing(record.pricing);
		// The continuation seam (contracts.ts protocol §4): a job result
		// landing in the record leaves the agent owing a continuation — the
		// record ENDS on un-consumed results, the dock owns no question, and
		// nothing runs. The native fold (needsContinuation) is the old SDK
		// lastAssistantMessageIsCompleteWithToolCalls check.
		// Current model truth also guards retained/live failures: canonical
		// sync must never automatically replace a reply that failed to save.
		continueIfOwed(record.messages);
	}, [readRecord, continueIfOwed]);

	// The settled terminal's other half (stream-reattach wave): the
	// transport resolved turn-settled — no turn running, the record is
	// current. Drop the fallback busy state and adopt the record (its
	// continuation check fires the owed next turn, exactly as the poll's
	// settle branch always did).
	reattachSettledRef.current = () => {
		setTurnInFlight(false);
		void syncFromServer();
	};

	// ── Append-only record adoption (owner ground rules, 2026-09-15) ──
	// Content delivered into the record server-side — sub-agent
	// artifacts, abort notes — must become visible the
	// moment it persists, mid-turn included: it sits between messages, and
	// nothing about a running turn should hide it. The full snapshot sync
	// mid-stream is forbidden (it breaks the SDK's in-place continuation
	// merge — the stale-snapshot lesson), so adoption here is APPEND-ONLY
	// (the session hook's adoptRecord): insert the record's new ids in their canonical
	// order, never rewrite a local one, keep the in-flight tail last. The
	// full syncFromServer stays the net at idle (reorder, plan blocks, turns).
	const adoptAppendOnly = useCallback(async () => {
		try {
			await readRecord({ adoption: "append" });
		} catch {
			/* transient — the idle full sync is the net */
		}
	}, [readRecord]);

	// Turn-start window: the server inserts claimed steers right after our
	// outgoing message, BEFORE the stream produces anything — so a bounded,
	// self-terminating window of three record fetches (400ms/1s/2s) catches
	// the insert and shows the marker during the turn, then stops. No
	// standing poll — the window exists only for these seconds. (The dock
	// nudges that lived here died at S5: dispatch writes announce jobs-changed
	// from the store, extraction announces activity-changed at setPhase.)
	const turnStartStatusRef = useRef(status);
	// The window must survive the submitted→streaming flip (the stream starts
	// in well under 400ms), so the timers are guarded by this ref — dropped at
	// unmount, left alone otherwise: the window self-terminates after 2s.
	const adoptionWindowOpenRef = useRef(false);
	const turnStartTimerRefs = useRef<ReturnType<typeof setTimeout>[]>([]);
	useEffect(() => {
		const was = turnStartStatusRef.current;
		turnStartStatusRef.current = status;
		if (was === "submitted" || status !== "submitted") return;
		// A turn just started (status flipped ready → submitted): open the
		// bounded adoption window.
		adoptionWindowOpenRef.current = true;
		const timers = [400, 1000, 2000].map((ms) =>
			setTimeout(() => {
				if (adoptionWindowOpenRef.current) {
					void adoptAppendOnly();
				}
			}, ms),
		);
		// Deliberately no cleanup here: this effect re-runs on every status
		// flip, which would cancel the window at submitted→streaming.
		timers.forEach((t) => {
			turnStartTimerRefs.current.push(t);
		});
	}, [status, adoptAppendOnly]);
	useEffect(() => {
		const timers = turnStartTimerRefs;
		return () => {
			adoptionWindowOpenRef.current = false;
			timers.current.forEach(clearTimeout);
			timers.current = [];
		};
	}, []);

	// Mobile (<sm) overflow menu for secondary session header controls so the
	// session title keeps room on a single compact header row.
	const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
	const headerMenuTriggerRef = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		if (!headerMenuOpen) return;
		const dismiss = (event: PointerEvent) => {
			const target = event.target as Node | null;
			if (!target) return;
			if (headerMenuTriggerRef.current?.contains(target)) return;
			if (target instanceof Element && target.closest('[data-testid="session-header-menu"]')) return;
			setHeaderMenuOpen(false);
		};
		document.addEventListener("pointerdown", dismiss);
		return () => document.removeEventListener("pointerdown", dismiss);
	}, [headerMenuOpen]);
	const hasPlan = useMemo(() => planExists(messages), [messages]);
	const { isOpen: planOpen, isRestored: planRestored, open: openPlan, close: closePlan, docked: planDocked, onDockChange: onPlanDockChange } =
		useSessionPlanOpening(surfaceTarget, hasPlan, !busy && reconciliation === "ready");
	// The coverage ring's refresh chain (extraction-UX redesign): bumped at
	// turn settle — the moment this session's uncovered mass changes.
	const [coverageTick, setCoverageTick] = useState(0);
	// The mermaid focus (chrome-melt wave, 2026-09-19): md-blocks' expand
	// button registers the chart source here; the overlay (and the plan
	// popup) mount INSIDE the session-area div — both are session-scoped, so
	// the drag bar stays sharp and draggable while a focus owns the area.
	const [mermaidFocus, setMermaidFocus] = useState<string | null>(null);
	// Figure focus (2026-10-07): the figure card's fullscreen button — same
	// overlay shell as mermaid, but carrying the raw svg + the card's invert
	// state so the fullscreen view stays faithful to the toggled card.
	const [figureFocus, setFigureFocus] = useState<{ svg: string; inverted: boolean } | { image: SessionImage } | { demo: { html: string; title: string }; inverted: boolean } | null>(null);

	// Overlay mirrors for the layered-Esc gate (owner 2026-10-04): the
	// lh:kbd-abort-turn handler reads these at EVENT time — declared here
	// beside their states, consumed below wherever the states live.
	const mermaidFocusRef = useRef(mermaidFocus);
	mermaidFocusRef.current = mermaidFocus;
	// The figure focus rides the mermaid layer in the Esc gate — the same
	// overlay class (session-scoped diagram focus, Esc claimed at the
	// document level by the overlay itself); the window chain must stay out.
	const figureFocusRef = useRef(figureFocus);
	figureFocusRef.current = figureFocus;
	const planOpenRef = useRef(planOpen);
	planOpenRef.current = planOpen;
	const closePlanRef = useRef(closePlan);
	closePlanRef.current = closePlan;
	const setupOpenRef = useRef(setupOpen);
	setupOpenRef.current = setupOpen;
	// The session's live plan (drives the top-bar chip; the marginalia
	// derives its own from the same transcript).
	const planTree = useMemo(() => latestTree(messages), [messages]);
	const sessionBar = useMemo(() => {
		if (!course) return 0;
		const statuses = planTree ? derivePlanStatuses(planTree, messages as Parameters<typeof derivePlanStatuses>[1]) : null;
		return sessionProgress(course.mode, { messages: nativeMessages, skillCount: course.skills.length, tree: planTree, statuses, finished: sessionFinished });
	}, [course, planTree, messages, nativeMessages, sessionFinished]);
	// The Continue chip under the plan: probing is done and a plan stands, but
	// teaching has not begun (phase "plan"), and nothing is in flight. It sends
	// the learner's go-ahead as an ordinary text message.
	const planContinueReady =
		kind !== "practice" &&
		!sessionFinished &&
		planTree !== null &&
		!pending &&
		!compacting &&
		!busy &&
		phaseAt3(messages) === "plan";
	const [sessionLanguage, setSessionLanguage] = useState<LessonLanguage>("en");
	const sendPlanContinue = useCallback(() => {
		if (!planContinueReady) return;
		void send({ type: "text", text: sessionLanguage === "nb" ? "Ser bra ut, la oss starte." : "Looks good, let's start." });
	}, [planContinueReady, send, sessionLanguage]);
	const planTeachingSteps = useMemo(() => planOpen ? firstTeachingStepByNode(messages) : null, [planOpen, messages]);
	const planNodeLink = (nodeId: string) => {
		const step = planTeachingSteps?.get(nodeId);
		if (step) return { href: `#${encodeURIComponent(messageAnchorId(step))}`, label: "Go to teaching step" };
	};
	const followPlanNode = (href: string, docked: boolean) => {
		if (!docked) closePlan();
		if (window.location.hash === href) window.dispatchEvent(new HashChangeEvent("hashchange"));
		else window.location.hash = href;
	};

	// ── Session usage (wave-4 stats bar) ──
	// The money channel: the record's turns log and read-time server Pi
	// pricing projection. Seeded once on mount (the page doesn't carry turns),
	// refreshed when the local stream settles (each turn appends to the log
	// server-side), and kept fresh by syncFromServer whenever it already
	// fetches the record. No turns yet → the bar renders "—" everywhere.
	const [turns, setTurns] = useState<TurnUsage[]>([]);
	const [pricing, setPricing] = useState<SessionPricing | undefined>();
	// The per-chat model control state (model-picker writes via PUT; the
	// record is the source of truth, lifted here so the stats bar re-renders).
	// The dock's reserved tail height (DockOverlay reports it; the spacer at
	// the end of the transcript renders it). Lives here because the spacer is
	// inside the scroller while the dock overlays OUTSIDE it — two parents.
	// 208 ≈ gradient(96) + composer block(~112): the SSR/pre-hydration
	// guess so the static paint has a sane tail. The first layout effect
	// replaces it with the measured truth before paint.
	const [dockReserve, setDockReserve] = useState(208);
	const [dockExitFloor, setDockExitFloor] = useState(0);
	const transcriptColumnRef = useRef<HTMLDivElement>(null);
	const reportDockReserve = useCallback((height: number, exitFloor?: number) => {
		setDockReserve(height);
		if (exitFloor !== undefined) setDockExitFloor(floor => Math.max(floor, exitFloor));
	}, []);
	const reclaimDockExit = (!localStream && !turnInFlight) || status === "error";
	// Release without moving the viewport as soon as growth, scrolling, or
	// a resize makes it safe. At settle, only a learner actually at the
	// bottom should move with the remainder of an undersized reply's floor.
	useIsoLayoutEffect(() => {
		const column = transcriptColumnRef.current;
		const content = column?.parentElement;
		if (!dockExitFloor || !transcriptElement || !column || !content) return;
		const clearFloor = () => setDockExitFloor(0);
		let animation: Animation | undefined;
		const cancelReclaim = () => {
			if (!animation) return;
			animation.onfinish = null;
			animation.cancel();
			animation = undefined;
		};
		const bottomTolerance = 2; // The library targets scrollHeight - clientHeight - 1.
		const updateFloor = () => {
			const { scrollTop, scrollHeight, clientHeight } = transcriptElement;
			const viewportEnd = Math.ceil(scrollTop + clientHeight);
			const naturalHeight = column.getBoundingClientRect().height + dockReserve;
			// Use physical distance, not stick-to-bottom's near-bottom zone.
			const reading = reclaimDockExit && scrollHeight - viewportEnd > bottomTolerance;
			if (reading) {
				cancelReclaim();
				// The library can reattach on a shrink near the bottom. Keep it
				// from following our own floor adjustment over the reader's input.
				scrollContextRef.current?.stopScroll();
			}
			if (scrollTop <= 0 || naturalHeight >= viewportEnd) { clearFloor(); return; }
			if (!reclaimDockExit) return;
			if (reading) {
				// Leave a few pixels beyond the reader so trimming the floor
				// can't masquerade as the learner returning to the bottom.
				const retainedFloor = viewportEnd + bottomTolerance + 1;
				if (retainedFloor < dockExitFloor) setDockExitFloor(retainedFloor);
				return;
			}
			if (animation) return;
			if (lessMotion()) { clearFloor(); return; }
			animation = content.animate([
				{ minHeight: `${dockExitFloor}px` },
				{ minHeight: `${Math.max(clientHeight, naturalHeight)}px` },
			], { duration: 120, easing: "cubic-bezier(0.2, 0, 0, 1)", fill: "forwards" });
			animation.onfinish = clearFloor;
		};
		const observer = new ResizeObserver(updateFloor);
		observer.observe(column);
		observer.observe(transcriptElement);
		if (reclaimDockExit) observer.observe(content);
		transcriptElement.addEventListener("scroll", updateFloor, { passive: true });
		updateFloor();
		return () => {
			observer.disconnect();
			transcriptElement.removeEventListener("scroll", updateFloor);
			cancelReclaim();
		};
	}, [dockExitFloor, dockReserve, reclaimDockExit, transcriptElement]);
	const statsRequest = useRef<AbortController | null>(null);
	const syncTurns = useCallback(async () => {
		statsRequest.current?.abort();
		const request = new AbortController();
		statsRequest.current = request;
		try {
			const stats = await readStats(request.signal);
			if (!stats || request.signal.aborted) return;
			if (Array.isArray(stats.turns)) setTurns(stats.turns);
			setPricing(stats.pricing);
		} catch {
			// transient blip: stats stay on the last known figures
		} finally {
			if (statsRequest.current === request) statsRequest.current = null;
		}
	}, [readStats]);
	useEffect(() => {
		let cancelled = false;
		fetch(`/api/chats/${encodeURIComponent(chatId)}`)
			.then((r) => (r.ok ? (r.json() as Promise<{ settings?: ChatSettings }>) : null))
			.then((b) => { if (!cancelled && b) setSessionLanguage(resolveLessonLanguage(b.settings)); })
			.catch(() => {});
		return () => { cancelled = true; };
	}, [chatId]);
	useEffect(() => {
		void syncTurns();
		return () => statsRequest.current?.abort();
	}, [syncTurns]);
	// After the learner's own turn ends the log has a fresh entry — and the
	// Post-turn settle (the SLIMMED watch — push-architecture S3,
	// 2026-10-02): our own stream just ended. Two instant LOCAL actions
	// only — the turns-only refetch lands the log entry while the server's
	// persist/endTurn lags by milliseconds, and the coverage ring re-reads
	// (this turn's messages just joined the uncovered mass). The ADOPTION
	// LOOP and the HANDOFF WATCH that lived here are RETIRED: a
	// server-initiated turn (the probe→teach handoff, a job wake, another
	// tab) is now ANNOUNCED on the events channel — the turn-started
	// subscription (below the jobs poll) attaches to it live. No polling
	// window can expire; the freeze class is gone.
	const prevStatusRef = useRef(status);
	useEffect(() => {
		const transitioned = prevStatusRef.current !== "ready" && status === "ready";
		// Every path (the old early-return skipped this on the transition
		// branch — the re-fire-on-dep-churn wart, fixed S3).
		prevStatusRef.current = status;
		if (!transitioned) return;
		// immediate: turns-only refetch — the stats bar updates even while
		// the server's persist/endTurn lags the client by milliseconds
		void syncTurns();
		// The coverage ring re-reads at turn settle too (extraction-UX
		// redesign, 2026-09-24); the ring's own running-poll handles runs.
		setCoverageTick((t) => t + 1);
		// CANONIZATION (fix B, the duplicate-previous-message bug, 2026-10-02):
		// turn-settled for OUR OWN turn arrives while the stream is still open
		// (endTurn emits from onFinish before the response terminates, so the
		// SSE frame reliably beats [DONE]) — the handler below cannot sync
		// there, it flags instead, and THIS flip consumes the flag: the record
		// reflects durable truth (a failed settlement retains its notice,
		// not its unsaved reply), so replacing the view absorbs the tail's
		// streamed c_-id copies into base under their server ids. Without
		// this the tail kept those copies forever and the next send's
		// steer-adoption window rendered them a second time. The wake handoff
		// cannot be missed by this sync: the wake fires only after the idle
		// gates + grace (≥750ms past this flip), so its turn-started event
		// lands at an idle, already-canonical view and attaches normally.
		if (settleAnnouncedRef.current) {
			settleAnnouncedRef.current = false;
			void syncFromServer();
		}
		// (The extraction-discovery nudges that lived here died at S5: the
		// pipeline announces every phase on the events channel.)
	}, [status, syncTurns, syncFromServer]);

	// A stream that died MID-FLIGHT (network): the runner decoupled the turn
	// from its view, so the server turn runs ON behind the error banner —
	// re-enter the in-flight watch (the 1500ms fallback poll adopts at
	// settle) instead of leaving the session blind until the next send's
	// 409 merge-retry heals it. One record check per error transition.
	const prevErrorStatusRef = useRef(status);
	useEffect(() => {
		const was = prevErrorStatusRef.current;
		prevErrorStatusRef.current = status;
		if (was === "error" || status !== "error") return;
		let cancelled = false;
		void (async () => {
			try {
				const record = await readRecord({ adoption: "none", isCurrent: () => !cancelled });
				if (!record) return;
				if (record.turnInFlight === true) setTurnInFlight(true);
				else void syncFromServer();
			} catch {
				/* transient — the banner stands; the next send's merge-retry heals */
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [status, readRecord, syncFromServer]);

	// ── Central job observability (contracts.ts "THE ASYNC PROTOCOL" §4) ──
	// ONE fetch of /api/jobs drives every job surface (transcript dispatch
	// cards, the sub-agents panel) and re-syncs the transcript exactly once
	// when a job settles. PUSH (architecture S4, 2026-10-02): the store
	// announces every job write on the events channel; the interval poll and
	// its pollMs/jobPartCount gating are RETIRED. The view fetches once on
	// mount, once per jobs-changed announcement (trailing-debounced — a
	// sub-agent run writes activity-line bursts; 250ms coalesces them at or
	// below the old 1s poll cadence), and once on channel resync.
	//
	// A settle no longer implies the record is complete: CONTINUATION
	// COALESCING flips the job done at claim time — while the learner's own
	// answer turn is still streaming (and a settle can race a second job's
	// wake turn). Syncing mid-turn would swap in a stale snapshot
	// mid-stream, which breaks the SDK's in-place continuation merge
	// (duplicate message ids). So: a settle during a busy turn defers the
	// sync; the next idle fetch adopts the finished record.
	const [jobs, setJobs] = useState<DispatchJobStatus[]>(() => initialJobs ?? []);
	const dispatchReturns = useMemo(() => savedDispatchReturns(canonicalMessages), [canonicalMessages]);
	const localStreamRef = useRef(false);
	localStreamRef.current = localStream;
	const jobStatusRef = useRef<Map<string, string>>(new Map());
	// A settle seen during a busy turn — the sync is owed, not dropped.
	const pendingSyncRef = useRef(false);
	// (The dispatch nudge effect that lived here — refreshActivity per new
	// dispatch tool part — died at S5: the store announces jobs-changed at
	// the dispatch write; the dock subscribes.)
	// First-fetch guard (the old first-tick guard): the initial read adopts
	// existing history (jobs recorded before mount) without nudging — a
	// nudge is only owed for a running job the feed hasn't seen THIS session.
	const firstFetchRef = useRef(true);
	// The trailing debounce for jobs-changed announcements (one timer), and
	// the ref the timer fires through (a stale closure must never fetch an
	// old chatId).
	const fetchDebounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const fetchJobsRef = useRef<() => void>(() => {});
	const fetchJobs = useCallback(async () => {
		try {
			const res = await fetch(`/api/jobs?chatId=${encodeURIComponent(chatId)}`);
			if (!res.ok) return;
			const data = (await res.json()) as { jobs?: DispatchJobStatus[]; turnInFlight?: boolean };
			const list = data.jobs ?? [];
			for (const j of list) {
				const prev = jobStatusRef.current.get(j.id);
				if (prev === "running" && j.status !== "running") {
					// A settle — the blob leaves the dock via the store's jobs-changed
					// announce at this very write (S5); this handler owns the RECORD.
					// The record is only guaranteed complete when no turn is in
					// flight — locally or server-side (a coalesced settle fires
					// mid-turn by design), so the FULL sync waits for idle.
					// Ground rule (2026-09-15): delivered content shows
					// immediately anyway — adopt append-only NOW; the idle
					// sync still settles the record properly.
					if (localStreamRef.current || data.turnInFlight === true) {
						pendingSyncRef.current = true;
						void adoptAppendOnly();
					} else {
						void syncFromServer();
					}
				}
				jobStatusRef.current.set(j.id, j.status);
			}
			firstFetchRef.current = false;
			if (
				pendingSyncRef.current &&
				!localStreamRef.current &&
				data.turnInFlight !== true
			) {
				pendingSyncRef.current = false;
				void syncFromServer();
			}
			setJobs(list);
			// (Wake-turn adoption that lived here — the turnInFlight attach
			// line — died at S3: turn-started on the events channel owns
			// discovery now. turnInFlight is STILL READ above: the settle
			// logic's idle check needs it.)
		} catch {
			/* transient fetch failure — the next jobs-changed announcement re-fetches */
		}
	}, [chatId, syncFromServer, adoptAppendOnly]);
	fetchJobsRef.current = () => void fetchJobs();
	// Mount + chat switch: the IMMEDIATE (non-debounced) initial read. The
	// firstFetch guard resets with the old rule — true only when this
	// session has never seen a job (a chat switch keeps the map: job ids
	// are unique per chat, and a newly-seen running job may still nudge).
	useEffect(() => {
		firstFetchRef.current = jobStatusRef.current.size === 0;
		void fetchJobs();
	}, [fetchJobs]); // identity changes exactly on chatId
	useServerEvent("jobs-changed", (p) => {
		if (p.chatId != null && p.chatId !== chatId) return; // ours or unattributed
		if (fetchDebounceRef.current) clearTimeout(fetchDebounceRef.current);
		fetchDebounceRef.current = setTimeout(() => {
			fetchDebounceRef.current = undefined;
			fetchJobsRef.current();
		}, 250);
	});
	// Reconnect catch-up: events missed while the channel was down. The jobs
	// fetch alone cannot find a turn that started or settled meanwhile (a probe
	// handoff, a wake), so the transcript catches up too (catchUpRef, below).
	const catchUpRef = useRef<() => void>(() => {});
	useServerResync(() => {
		fetchJobsRef.current();
		catchUpRef.current();
	});
	useEffect(
		() => () => {
			if (fetchDebounceRef.current) clearTimeout(fetchDebounceRef.current);
		},
		[],
	);

	// ── Server-initiated turn discovery (push-architecture S3, 2026-10-02) ──
	// Every turn THIS chat runs is announced on the events channel — the
	// probe→teach handoff, a job wake, another tab's send, the
	// missed-on-mount case. This replaces the retired watch loop and the
	// 1500ms fallback record poll: discovery is no longer a polling window
	// that can expire. Handlers read REFS, not closure state — events fire
	// between renders, and a ref holds the live value at event time.
	const statusRef = useRef(status);
	statusRef.current = status;
	/** Fix B (2026-10-02): turn-settled arrived for OUR OWN turn — the
	 * record is durable (endTurn fires only after persistTurn); the ready
	 * flip consumes this flag to canonize the view onto the record. See the
	 * settle effect and the turn-settled handler below. */
	const settleAnnouncedRef = useRef(false);
	useServerEvent("turn-started", (p) => {
		// Known non-issue: beginTurn emits before registerTurn in the same
		// synchronous request flow; a GET /stream inside that sub-ms window
		// gets a settled response — unwinnable by a network round-trip,
		// self-healing via the eventual turn-settled. Do not engineer around.
		if (p.chatId !== chatId) return;
		if (localStreamRef.current) return; // our OWN turn — the 409-race guard
		if (turnInFlightRef.current) return; // already attached
		attachToRunningTurn();
	});
	useServerEvent("turn-settled", (p) => {
		if (p.chatId !== chatId) return;
		if (localStreamRef.current) {
			// Our own [DONE] path owns the BUSY settle — but not a no-op (fix B,
			// 2026-10-02): the event is the record-durable guarantee (endTurn
			// fires only after persistTurn), and it reliably beats [DONE] here
			// (endTurn emits from onFinish before the response terminates). Flag
			// it; the ready flip consumes the flag and canonizes the view onto
			// the record. (If [DONE] somehow won this race instead, this branch
			// didn't run and the fully-idle branch below already synced.)
			settleAnnouncedRef.current = true;
			return;
		}
		if (turnInFlightRef.current) {
			// The attached stream's terminal frame owns the normal settle —
			// syncing HERE would swap a stale snapshot mid-stream (the
			// continuation-coalescing law, see the jobs poll above). Only
			// the error case heals: the attached stream died, and the settle
			// says persistTurn has made the record durable truth.
			if (statusRef.current === "error") {
				setTurnInFlight(false);
				clearError();
				void syncFromServer();
			}
			return;
		}
		// Fully idle — a turn we never saw (every window missed): adopt now.
		void syncFromServer();
	});
	useServerEvent("compaction-changed", (p) => {
		// The settle-kick's background summary: while it runs, sends gate
		// (the next turn's server-side ensureCompacted awaits it anyway —
		// this only keeps the affordance honest). On finish, record-changed
		// (emitted by the compaction write itself) carries the marker in.
		if (p.chatId !== chatId) return;
		setCompacting(p.running);
	});
	useServerEvent("record-changed", (p) => {
		// The silent dismissal write (A2, 2026-10-03): no turn ever ran, so
		// only the record moved. Other tabs and post-error windows adopt;
		// our OWN dismissal already rendered its optimistic append — syncing
		// here too is harmless (the adoption law swaps local ids for the
		// server's). Busy states ignore it: a running turn owns the view,
		// and the write is 409-guarded against exactly that anyway.
		if (p.chatId !== chatId) return;
		if (localStreamRef.current || turnInFlightRef.current) return;
		void syncFromServer();
	});

	// WAKE / RECONNECT CATCH-UP (owner, 2026-11-15): a lesson turn the server
	// started or settled while this page was paused (Android app switch, screen
	// off) or its events channel was down is announced once and never replayed,
	// so the transcript stayed behind until the next send or a reload (seen on
	// the Tab after a probe: the plan existed in the record but never showed).
	// Idle only (a running turn owns the view): if the record says a turn is
	// running, attach to it; otherwise adopt the record, as turn-settled's idle
	// branch does.
	const catchUpBusyRef = useRef(false);
	const catchUpAtRef = useRef(0);
	catchUpRef.current = () => {
		if (localStreamRef.current || turnInFlightRef.current || catchUpBusyRef.current) return;
		if (Date.now() - catchUpAtRef.current < 2000) return; // focus + visibility + reconnect often fire together
		catchUpBusyRef.current = true;
		catchUpAtRef.current = Date.now();
		void (async () => {
			try {
				const record = await readRecord({ adoption: "none" });
				if (!record || localStreamRef.current || turnInFlightRef.current) return;
				if (record.turnInFlight === true) attachToRunningTurn();
				else await syncFromServer();
			} catch {
				/* transient — the next wake, reconnect or event catches up */
			} finally {
				catchUpBusyRef.current = false;
			}
		})();
	};
	useEffect(() => {
		const wake = () => {
			if (document.visibilityState === "visible") catchUpRef.current();
		};
		document.addEventListener("visibilitychange", wake);
		window.addEventListener("focus", wake);
		window.addEventListener("pageshow", wake);
		return () => {
			document.removeEventListener("visibilitychange", wake);
			window.removeEventListener("focus", wake);
			window.removeEventListener("pageshow", wake);
		};
	}, []);

	const onSend = () => {
		if (!isShownOnPage(sessionFindScopeRef.current, controller) || submissionRunner.occupied) return;
		if (openingDraftRef.current !== null) {
			deliverOpeningPrompt(textRef.current.trim(), { captureNative: true, imageDraft: composerImageDraft, captureImages: composerClipboard.capture });
			return;
		}
		void prepareText(undefined, undefined, undefined, composerClipboard.capture);
	};

	/* STEER VS SEND (owner arc 2026-10-03): a send while a turn runs steers
	 * it — the quiet queue + the live agent's steering rail; the turn's own
	 * stream lands the card when pi drains it. The branch is BUSY, not
	 * turnInFlight: the own-stream case CLEARS turnInFlight (the local
	 * dedup, chat.tsx ~370), so branching there swallowed Enter entirely
	 * during our own turn (owner live report, fixed same day). busy covers
	 * own stream AND foreign/wake turns — both have a live agent by the
	 * time the send's POST resolved, so the steer lands. Idle takes the
	 * plain send; a raced settle 409s and falls back to exactly that. */

	const readViewInput = (): PluginSessionViewInput => {
		const expected = pendingPlugin?.occurrence ?? unreadablePlugin?.occurrence
			?? (pending ? { messageId: pending.messageId, contentIndex: pending.contentIndex, toolCallId: pending.toolCallId, toolName: pending.tool } : undefined) ?? activeProblemOccurrence;
		if (!expected && !unreadablePlugin) return textTarget()!;
		const current = inputViewReader.current?.();
		const occurrence = current?.type === "answer" || current?.type === "plugin-question-answer" ? current.question.occurrence
			: current?.type === "thinking" || current?.type === "plugin-problem-submission" ? current.problem.occurrence : current?.type === "unavailable" ? current.occurrence : undefined;
		if (current && current.type !== "text" && expected && occurrence && pluginQuestionOccurrenceKey(expected) === pluginQuestionOccurrenceKey(occurrence)) return current;
		return { type: "unavailable", ...(expected ? { occurrence: expected } : {}), expanded: false, revealed: false };
	};
	const actionContext = () => surfaceTarget ? createPluginSessionActionContext({ placement: "top-bar", surface: "session", sessionId: chatId, kind: kind === "practice" ? "practice" : "teaching", surfaceTarget }, () => {
		if (!submissionMounted.current || submissionLive.current.surfaceTarget !== surfaceTarget) throw new Error("This session view is no longer active.");
		return {
			sessionId: chatId, kind: kind === "practice" ? "practice" : "teaching", title: titleText,
			messages: nativeMessages, transcript: messages, status, reconciliation, busy, compacting,
			phase: kind === "practice" ? "practice" : phases.at(-1) ?? "probe", contextTokens,
			queuedSteers: visibleQueuedSteers(steerQueue, nativeMessages), composer: { text: textRef.current },
			input: readViewInput(),
		};
	}) : undefined;
	const captureActionContext = () => {
		if (!submissionMounted.current || !surfaceTarget || !findSurfaceBoundary(surfaceTarget)) return;
		const captured = actionContext();
		if (captured) void captured.view; // Detach once at invocation, not after plugin awaits.
		return captured;
	};

	panelContextReader.current = captureActionContext;
	usePluginShortcutPage(`/chat/${encodeURIComponent(chatId)}`, captureActionContext);

	const canonicalSourceIds = useMemo(() => new Set(canonicalMessages.map(message => message.id)), [canonicalMessages]);
	const transcriptIds = useMemo(() => transcriptEntryIdentity(canonicalMessages), [canonicalMessages]);
	const structurePanel = useSessionStructurePanel(kind === "practice" ? undefined : surfaceTarget);
	const structureButtonRef = useRef<HTMLButtonElement>(null);
	const openStructure = structurePanel.open;
	useEffect(() => {
		const shortcut = kbdEventForChat("open-session-structure");
		const onShortcut = (event: Event) => {
			// Below 640 px the button is a row in the session menu; the menu's button stands for it.
			const opener = [structureButtonRef.current, headerMenuTriggerRef.current].find(button => button && !button.disabled && isInteractionScopeEligible(button, controller));
			if (opener && openStructure(opener, true)) event.preventDefault();
		};
		window.addEventListener(shortcut, onShortcut);
		return () => window.removeEventListener(shortcut, onShortcut);
	}, [controller, openStructure]);
	const [structureFilters, setStructureFilters] = useSessionStructureFilters(chatId);
	const structureRows = useMemo(() => rowsOnShow(messages, heldSpot), [messages, heldSpot]);
	const structureOpen = structurePanel.root !== null;
	const overviewId = useCallback((source: LhViewMessage | LhViewPart) => structureOpen ? transcriptIds.entry(source, "overview") : undefined, [structureOpen, transcriptIds]);
	const followStructure = useCallback((destination: OverviewDestination) => {
		const context = scrollContextRef.current;
		const transcript = context?.scrollRef.current;
		if (!context || !transcript) return;
		const target = resolveOverviewTarget(transcript, destination);
		if (!target) return;
		// On a phone the panel covers the whole chat: it gives way to where the row led.
		if (window.matchMedia("(max-width: 767px)").matches) findSurfaceBoundary(surfaceTarget)?.rightPanel?.hide();
		jumpToSessionTarget(target, transcript, context);
	}, [surfaceTarget]);
	const transcriptPluginActions = useMemo((): TranscriptPluginActionScope | undefined => {
		if (!pluginManager || !surfaceTarget) return;
		const actions = pluginSnapshot.plugins.flatMap(plugin => plugin.phase === "active" && plugin.info.enabled
			? (plugin.transcriptEntryActions ?? []).map(registration => ({ registration, fallbackIcon: plugin.info.manifest?.icon })) : []);
		actions.sort((a, b) => a.registration.key < b.registration.key ? -1 : a.registration.key > b.registration.key ? 1 : 0);
		return actions.length ? { manager: pluginManager, surfaceTarget, sessionId: chatId, actions } : undefined;
	}, [pluginManager, surfaceTarget, chatId, pluginSnapshot.plugins]);
	const describeEntry = (source: LhViewMessage | LhViewPart, kind: PluginTranscriptEntry["kind"], facet: string,
		streaming = false, author?: PluginTranscriptEntry["author"]): TranscriptEntryDescriptor | undefined => {
		const id = transcriptPluginActions && transcriptIds.entry(source, facet);
		return id ? { id, kind, streaming, author } : undefined;
	};

	const renderAssistantPart = (part: LhViewPart, key: TranscriptEntry["key"], mi: number, pi: number): TranscriptEntry[] => {
		const streaming = part.state === "input-streaming" || (part.id !== undefined && part.id === activeMarkdownPartId);
		const entry = (node: ReactNode, kind: TranscriptEntryKind, actionKind?: PluginTranscriptEntry["kind"], before?: TranscriptEntry | null): TranscriptEntry[] => {
			const item = { key, kind, node, rail: actionKind !== undefined, descriptor: actionKind
				? describeEntry(part, actionKind, "part", streaming, actionKind === "message" ? "tutor" : undefined) : undefined,
				overviewId: kind === "prose" || actionKind === "question" || part.type === "tool-show_figure" ? overviewId(part) : undefined };
			return before ? [{ ...before, rail: true, descriptor: describeEntry(part, "thinking", "reading", false, "learner") }, item] : [item];
		};
		const questionAnchor = (): TranscriptEntry[] => {
			const id = part.state === "input-available" ? overviewId(part) : undefined;
			// Pending questions live in the dock; their original place in the
			// transcript is still a destination, without adding spacing or UI.
			return id ? [{ key: `question-anchor:${key}`, kind: "anchor", node: <span data-session-overview-entry={id} data-transcript-anchor="" /> }] : [];
		};
		if (part.pluginProblem) return entry(<ProblemCard part={{ ...part, state: part.state ?? "input-available", toolCallId: part.toolCallId ?? "" }} />, "block", "problem");
		if (part.pluginQuestion) {
			const shownInDock = part.pluginQuestion.status === "posed" && part.pluginQuestion.snapshot.questionId === pendingPlugin?.questionId;
			const presentation = pluginQuestionTranscript(part, shownInDock);
			if (presentation.kind === "hidden") return questionAnchor();
			const kind = presentation.kind === "status" && !presentation.unavailable ? "transient" : "block";
			const reading = presentation.kind === "answered"
				? readingThinkingEntry(key, presentation.answer.readingThinking, presentation.answer.images?.readingThinking) : null;
			const rendered = entry(<PluginQuestionPart part={part} chatId={chatId} shownInDock={shownInDock} />, kind, kind === "transient" ? undefined : "question", reading);
			return kind === "transient" ? [...questionAnchor(), ...rendered] : rendered;
		}
		// FORK: retries follow the fork's retry plan (components/retry-steps.ts, owner 2026-10-27), applied in
		// renderAssistantEntries. An errored call outside a retry step renders as its tool row, labeled Error.
		switch (part.type) {
			case "text": {
				const sourceId = textPartMessageId(part.id);
				const jumpId = sourceTextJumpId(part, sourceTextParts);
				const blank = !part.text?.trim();
				return entry(
					<div id={jumpId ? messageAnchorId(jumpId) : undefined} data-source-message-id={sourceId ?? undefined} className="lh-source-passage" data-transcript-anchor={blank ? "" : undefined}
						data-transcript-entry-text={blank ? undefined : ""}>
						{!blank && <LandedText streaming={streaming}>{part.text ?? ""}</LandedText>}
					</div>, blank ? "anchor" : "prose", blank ? undefined : "message",
				);
			}
			case "data-plan-block":
				// A frozen snapshot — rendered as carried, never re-derived.
				return entry(<PlanBlock data={part.data as PlanBlockData} onOpen={openPlan} />, "block", "plan");
			case "tool-finish_lesson":
			case "tool-finish_session":
				// The agent's finish (owner, 2026-10-25): the same divider as the learner's button, once it went through.
				if (part.state !== "output-available") return [];
				return entry(<div>
					<LessonFinishedLine skill={lessonSkill} lesson={isLesson} />
					{course && <SessionResultCard chatId={chatId} />}
					{course && Array.isArray((part.output as { grades?: unknown } | null)?.grades) && (part.output as { grades: unknown[] }).grades.length > 0 && part.toolCallId && <GradeAppeal chatId={chatId} toolCallId={part.toolCallId} details={part.output} />}
				</div>, "block", "notice");
			case "tool-quiz":
			case "tool-probe":
			case "tool-ask_user_question":
			case "tool-explain":
			case "tool-recall": {
				const malformed = !busy && malformedQuestions.find(call => call.messageId === part.sourceMessageId && call.contentIndex === part.sourceContentIndex && call.toolCallId === part.toolCallId);
				if (malformed) return entry(<MalformedQuestion disabled={!!pending || compacting}
					reason={pending ? "Answer or discard the remaining question first." : undefined}
					onRetry={() => {
						draftRef.current = null;
						void send({ type: "retry-question", messageId: malformed.messageId, contentIndex: malformed.contentIndex, toolCallId: malformed.toolCallId });
					}} />, "block", "question");
				// Pending/streaming questions live in the dock.
				if (part.state !== "output-available") return questionAnchor();
				const answer = part.output as QuestionAnswerData;
				// Native records omit a blank channel; plugin records distinguish
				// a defined empty channel from an absent one.
				const reading = answer.dismissed ? null : readingThinkingEntry(key, answer.readingThinking || undefined, answer.images?.readingThinking);
				return entry(<AnsweredCard answer={answer} input={part.input} toolCallId={part.toolCallId} toolName={part.type.slice(5)}
					chatId={chatId} messageId={part.sourceMessageId} callId={part.toolCallId} reading={sketchReadings.readingFor(mi, pi, answer.sketch?.id)} />, "block", "question", reading);
			}
			default: {
				const tool = part.type.startsWith("tool-") ? transcriptToolPresentation(part) : undefined;
				return tool?.visibility ? entry(<ToolPartRenderer part={part} />, tool.visibility, tool.entryKind) : [];
			}
		}
	};

	const renderAssistantEntries = (m: LhViewMessage, mi: number, teach: number | null, liveTail: boolean, groupKey: string): TranscriptEntry[] => {
		// FORK: side questions are switched off (fork-switches.ts), so no side segment gets an action.
		const side = sideTools ? sideEntries.get(m.id) : undefined;
		const retry = retryPlans[mi]!;
		const entries: TranscriptEntry[] = [];
		const teachingCut = (source: LhViewMessage | LhViewPart): TranscriptEntry => ({ key: "teach", kind: "cut", node: <PhaseDivider phase="teach" />,
			rail: true, descriptor: describeEntry(source, "notice", "teaching") });
		if (teach === -1) entries.push(teachingCut(m));
		let thoughts: { key: TranscriptEntry["key"]; stepKey?: TranscriptEntry["key"]; text: string; streaming: boolean; part: LhViewPart }[] = [];
		let anchors: TranscriptEntry[] = [];
		let sourceId: string | undefined;
		let sourceStepKey: TranscriptEntry["key"] | undefined;
		let thoughtFromThisTurn = false;
		const flushThinking = (atTail = false) => {
			const first = thoughts[0];
			if (!first) return;
			const segments = thoughts.filter(({ text }) => text.trim());
			// Hold the working cue between adjacent live steps, not over old
			// history. Only the arriving segment uses streaming Markdown.
			const working = thoughts.some(({ streaming }) => streaming) || (atTail && liveTail && thoughtFromThisTurn);
			// FORK (owner 2026-12-19): while a step is thinking, the fork's live
			// "THINKING…" line is the only cue; the disclosure appears once it settles.
			if (segments.length && !working) entries.push({
				// The empty live cue and the first real token share a disclosure
				// for this step, even though only the real part has plugin provenance.
				key: `thought:${first.stepKey ?? first.key}`, kind: segments.length ? "work" : "transient", rail: true,
				descriptor: segments[0] && describeEntry(segments[0].part, "thinking", "reasoning", working, "tutor"),
				node: <Reasoning isStreaming={working}>
					<ReasoningTrigger />
					<ReasoningContent>{segments}</ReasoningContent>
				</Reasoning>,
			});
			entries.push(...anchors);
			thoughts = [];
			anchors = [];
			thoughtFromThisTurn = false;
		};
		const add = (entry: TranscriptEntry) => {
			if (entry.kind === "anchor" && thoughts.length) anchors.push(entry);
			else {
				flushThinking();
				entries.push(entry);
			}
		};

		let segmentStart = 0;
		const attachSide = (segment: string) => {
			const visible = entries.slice(segmentStart);
			const host = visible.findLast(entry => entry.kind === "prose") ?? visible.findLast(entry => entry.kind === "block");
			if (host) host.actions = renderSideAction(segment);
			// A pending question may have no prose or card in the transcript.
			// Keep its action at its own anchor, not on the previous segment.
			else {
				const id = `${dockActionPrefix}-dock-action-${encodeURIComponent(JSON.stringify([groupKey, segment]))}`;
				entries.push({ key: `side:${segment}`, kind: "attached", dockOnlyAction: {
					id, open: (element) => openSideThread({ sourceMessageId: segment, anchor: { kind: "element", element } }),
				}, node: <div className="relative" data-transcript-anchor="">
					<TranscriptEntryActions atAnchor>{renderSideAction(segment, id)}</TranscriptEntryActions>
				</div> });
			}
			segmentStart = entries.length;
		};

		for (const [pi, part] of m.parts.entries()) {
			if (heldSpot && mi === heldSpot.m && pi >= heldSpot.p) { // on show in the dock; the rest waits for Continue
				const id = overviewId(part);
				if (id) add({ key: "held-anchor", kind: "anchor", node: <span data-session-overview-entry={id} data-transcript-anchor="" /> });
				break;
			}
			// Position- and id-swap-proof React key (transcript-rows.ts partKeys, owner 2026-11-17: no plan blink at settle).
			const partKey = partKeyLists[mi]![pi]!;
			// Retries (owner, 2026-10-27; components/retry-steps.ts): a step whose calls all errored back to the agent is
			// invisible work. While it is the newest thing, one quiet line stands where the next step will fill; a
			// running turn's live line stands for it instead (owner, 2026-11-17). Once the lesson moves on, nothing.
			if (retry.lineAt === pi) {
				if (!(turnRunning && mi === messages.length - 1)) {
					add({ key: `retry:${partKey}`, kind: "transient", node: <TranscriptNote align="center" testId="tool-retry">Retrying…</TranscriptNote> });
				}
				continue;
			}
			if (retry.hidden.has(pi)) {
				// A question waiting in the dock keeps its place for Session Structure.
				if (part.state === "input-available") for (const entry of renderAssistantPart(part, partKeyLists[mi]![pi]!, mi, pi)) if (entry.kind === "anchor") add(entry);
				continue;
			}
			if (part.type === "step-start") {
				sourceId = part.sourceMessageId;
				sourceStepKey = partKey;
				// Structural anchors do not split a reasoning run. The side
				// control and Teaching cut keep their native segment positions.
				const segment = side?.get(pi);
				if (segment || teach === pi) flushThinking();
				if (sourceId && !sourceTextParts.has(sourceId)) add({ key: `anchor:${sourceStepKey}`, kind: "anchor", node: <span id={messageAnchorId(sourceId)} data-transcript-anchor="" /> });
				if (segment) attachSide(segment);
				if (teach === pi) add(teachingCut(part));
				continue;
			}
			if (part.type === "reasoning") {
				// A jump to a later step inside a collapsed run lands at its
				// disclosure, not at an invisible target inside the content.
				entries.push(...anchors);
				anchors = [];
				thoughts.push({ key: partKey, stepKey: sourceStepKey, part, text: part.text ?? "", streaming: part.id !== undefined && part.id === activeMarkdownPartId });
				thoughtFromThisTurn ||= sourceId !== undefined && !canonicalSourceIds.has(sourceId);
				continue;
			}
			for (const entry of renderAssistantPart(part, partKey, mi, pi)) add(entry);
		}
		flushThinking(true);
		const tailSegment = side?.get(m.parts.length);
		if (tailSegment) attachSide(tailSegment);
		return entries;
	};

	const renderTranscriptMessage = (m: LhViewMessage, mi: number): TranscriptGroup => {
		// The fork's stable key (stable-keys.ts): the settle's id swap keeps the group mounted (owner, 2026-11-17).
		const key = JSON.stringify(["group", messageKeys[mi]!]);
		const older = mi < newestTurnFrom ? "" : undefined;
		if (m.role !== "user") {
			// Teaching first begins at the node-tagged quiz's provider step,
			// not above the earlier PlanBlock if both are in the same group.
			const teach = transcriptTeachingCut(m, mi, phases);
			return {
				key, actionRail: m.role === "assistant", entries: renderAssistantEntries(m, mi, teach, status === "streaming" && mi === messages.length - 1, key),
				wrap: (nodes, visible) => <Message from="assistant" className="lh-transcript-flow lh-transcript-assistant" data-transcript-row={visible ? "" : undefined}
					data-older-transcript-row={visible ? older : undefined} data-transcript-anchor={visible ? undefined : ""}>
					<MessageContent className={`lh-transcript-flow w-full${visible ? "" : " overflow-visible"}`} data-transcript-anchor={visible ? undefined : ""}>{nodes}</MessageContent>
				</Message>,
			};
		}
		const single = (kind: TranscriptEntryKind, node: ReactNode, actionKind: PluginTranscriptEntry["kind"], author?: PluginTranscriptEntry["author"]): TranscriptGroup => ({
			key, entries: [{ key, kind, node, rail: true, descriptor: describeEntry(m, actionKind, "row", false, author),
				overviewId: kind === "learner" || actionKind === "artifact" ? overviewId(m) : undefined }],
		});
		if (isSubagentSteer(m)) {
			const result = m.parts.find(part => part.type === "data-subagent-artifact")?.data as { kind?: string } | undefined;
			return single(result?.kind === "demo" || result?.kind === "visual" ? "block" : "work", <SubagentSteerCard message={m} />, result ? "artifact" : "notice");
		}
		if (m.parts.some(part => part.type === "data-probe-handoff")) return single("cut", <PhaseDivider phase="plan" />, "notice");
		// User-role system markers are not learner prose or empty bubbles.
		if (m.parts.length && m.parts.every(part => part.type.startsWith("data-"))) {
			return { key, entries: m.parts.flatMap((part, pi): TranscriptEntry[] => {
				let node: ReactNode;
				let flowKind: TranscriptEntryKind = "block";
				let actionKind: PluginTranscriptEntry["kind"];
				let author: PluginTranscriptEntry["author"];
				switch (part.type) {
					case "data-graph-context": node = <GraphContextCard data={part.data as GraphContextData} />; actionKind = "other"; break;
					case "data-compaction":
						node = <CompactionMomentDivider data={part.data as CompactionDividerData} />; flowKind = "work"; actionKind = "notice"; break;
					case "data-compaction-cut":
						node = <CompactionCutDivider data={part.data as CompactionDividerData} />; flowKind = "cut"; actionKind = "notice"; break;
					case "data-plugin-problem-submission": {
						const submitted = readPluginProblemSubmission(part.data);
						node = <PluginProblemSubmitted data={part.data} snapshot={submitted ? pluginProblemById(nativeMessages, submitted.problemId) : null} chatId={chatId} />;
						actionKind = "problem"; author = "learner"; break;
					}
					case "data-practice-thinking":
						node = <ThinkingCard data={part.data as PracticeThinkingData} chatId={chatId} reading={sketchReadings.readingFor(mi, pi, (part.data as PracticeThinkingData).sketch?.id)} />;
						actionKind = "thinking"; author = "learner"; break;
					case "data-practice-next": node = <div data-testid="practice-next-line" className="flex items-center justify-center gap-1.5 font-ui text-xs font-medium lh-label text-muted-foreground">
						<ArrowRightIcon className="size-3" /> Next problem
					</div>; actionKind = "notice"; break;
					case "data-sketch-dispute": node = <SketchDisputeLine data={part.data as { sketchId?: unknown; text?: unknown }} />; flowKind = "work"; actionKind = "notice"; break;
					case "data-lesson-finished":
						node = <div>
							<LessonFinishedLine skill={lessonSkill} lesson={isLesson} request={(part.data as { request?: boolean } | null)?.request === true} />
							{course && (part.data as { request?: boolean } | null)?.request !== true && <SessionResultCard chatId={chatId} />}
						</div>;
						actionKind = "notice"; break;
					default: return [];
				}
				return [{ key: pi, kind: flowKind, node, rail: true, descriptor: describeEntry(m, actionKind, part.id ?? part.type, false, author) }];
			}) };
		}
		// Preserve the learner's rail and literal text, not tutor Markdown.
		const learnerText = m.parts.filter(part => part.type === "text").map(part => part.text).join("\n");
		const learnerImages = m.parts.filter(part => part.type === "image");
		const learner = single("learner", <div data-testid="user-message" data-learner-passage="" data-transcript-row="" data-older-transcript-row={older}
			className="lh-learner-band">
			<div className="font-medium lh-label text-muted-foreground">You</div>
			<div className="lh-prose lh-learner-band-text text-foreground" data-transcript-entry-text="">
				<PathText text={learnerText} />
			</div>
			<SubmittedImages images={learnerImages.map(part => ({ type: "image" as const, data: part.data as string, mimeType: part.mimeType as string }))} />
		</div>, "message", "learner");
		if (!learnerText.trim() && !learnerImages.length) learner.entries[0]!.descriptor = undefined;
		return learner;
	};

	const prepareTextNow = useRef(prepareText);
	prepareTextNow.current = prepareText;
	const chatActions = useMemo(() => ({
		chatId,
		syncFromServer,
		sendText: (t: string) => { void prepareTextNow.current(t); },
		openSetup: () => setSetupOpen(true),
		sketchDispute,
		sketchReadings,
		surfaceTarget,
	}), [chatId, syncFromServer, sketchDispute, sketchReadings, surfaceTarget]);
	const sessionMermaid = useMemo((): ContextType<typeof SessionMermaidContext> => ({
		openMermaid: setMermaidFocus,
		openFigure: (svg, inverted) => setFigureFocus({ svg, inverted }),
		openImage: image => setFigureFocus({ image }),
		openDemo: (demo, inverted) => setFigureFocus({ demo, inverted }),
	}), []);

	const transcriptTail: TranscriptEntry[] = [];
	if (messages.length === 0 && !busy) transcriptTail.push({ key: "empty", kind: "block", node: <ConversationEmptyState
		title="New session" description="The tutor starts by finding out what you already know." /> });
	// The submitted cue bridges the provider-connect gap until the first
	// applied event supplies the streaming Thinking row. Compaction is the
	// same temporary cue, before beginTurn or after settle. Neither commits a rule.
	if (compacting) transcriptTail.push({ key: "compacting", kind: "transient", node: (
		<span className="flex items-center gap-2 font-ui text-xs font-medium lh-label text-muted-foreground">
			<BrailleSpinner label="Compacting context" />
			<Shimmer duration={1}>Compacting context…</Shimmer>
		</span>
	) });
	// FORK: the live line names what the agent is doing for the whole running turn (owner, 2026-11-17).
	if (turnRunning) transcriptTail.push({ key: "working", kind: "transient", node: <PendingTurnIndicator evaluating={evaluating} label={liveLabel} quiet={liveLineQuiet} /> });
	if (!turnRunning && stoppedAtUserCount !== null && stoppedAtUserCount === messages.filter((m) => m.role === "user").length) {
		transcriptTail.push({ key: "stopped", kind: "transient", node: <TranscriptNote align="center" testId="turn-stopped">Stopped</TranscriptNote> });
	}
	if (openingError) transcriptTail.push({ key: "opening-error", kind: "block", node: <p role="alert" className="text-sm text-destructive">{openingError}</p> });
	if (turnFailure) transcriptTail.push({ key: "error", kind: "block", node: (
		<div className="rounded-2xl bg-error-container px-4 py-3 text-base text-on-error-container">{turnFailure}</div>
	) });

	return (
		<ChatActionsContext.Provider value={chatActions}>
		<SessionMermaidContext.Provider value={sessionMermaid}>
		<JobsContext.Provider value={jobs}>
		<SavedDispatchReturnsContext.Provider value={dispatchReturns}>
		<CitationActionsContext.Provider value={citationActions}>
		<SourceViewerProvider chatId={chatId} surfaceTarget={surfaceTarget}>
		{/* The session surface: the transcript column (header + scroller) and
		    the plan-tree panel as full-height SIBLINGS — the panel spans top to
		    bottom exactly like the left sidebar, and the header (name + phase
		    chip) spans from the left sidebar's edge to the panel's edge. The
		    dock overlays the column bottom (outside the scroller); a spacer in
		    the transcript reserves its height. data-session-surface scopes the
		    session's reading rules (keep inline code/math whole when they fit, globals.css). */}
		<div ref={pageFrameRef} data-page-frame="" data-session-surface="" className="relative flex h-full min-w-0">
			<Leave>
				{solved && (
					<div data-motion="up" className="absolute inset-0 z-30">
						<SolutionScreen
							chatId={chatId}
							part={solved.part}
							statement={solved.statement}
							work={solved.work}
							busy={busy}
							continueLabel={nextReady || busy ? "Next problem" : "Continue"}
							onContinue={() => { setPageProblem(null); if (nextReady) void send({ type: "next" }); }}
							onClose={() => setPageProblem(null)}
						/>
					</div>
				)}
			</Leave>
			<EndingPage chatId={chatId} open={endingOpen} onClose={() => setEnding("seen")} />
			<div data-lh-panel="main" className="flex min-w-0 flex-1 flex-col">
				{/* The top bar is its own block (owner, top-fade round 4): in flow
				    above the scroller on the plain page background — no gradient. Its
				    bottom outline (border-b border-border) matches the one that
				    separates the left sidebar — same width, same color (owner, r5).
				    h-15 (60px), not py-2: the toggle (a size-9 icon button) renders
				    only while the sidebar is CLOSED — an auto-height row would
				    collapse when it disappears and slide the title + chip up.
				    60px is an ALIGNMENT, not just a size: it equals the sidebar's
				    LH wordmark band, so the header's border-b continues that
				    band's bottom edge as one line across the app (owner, round 6). */}
				<TopBar
					courseId={courseId}
					companionReveal={<RightPanelRevealButton target={surfaceTarget} />}
					// While renaming the bar is NOT a drag surface: app-region:drag
					// would eat the mousedown, so click-to-escape (below) could
					// never fire. Rename mode is interactive mode (owner ask) —
					// TopBar's one escape hatch.
					drag={!renaming}
					progress={sessionBar}
					onMouseDown={(e) => {
						// Escape hitbox: any mousedown outside the input itself blurs
						// it, running the existing onBlur commit path. The input is
						// shrink-to-fit (field-sizing), so the rest of the bar is
						// this spacer + inert chips — all click-to-exit (owner ask).
						if (renaming && e.target !== titleInputRef.current) titleInputRef.current?.blur();
					}}
				>
					{renaming ? (
						<>
							<input
								ref={titleInputRef}
								value={titleDraft}
								onChange={(e) => setTitleDraft(e.target.value)}
								onKeyDown={(e) => {
									if (!isInteractionScopeEligible(e.currentTarget, controller)) return;
									if (e.key === "Enter") void commitRename(titleDraft);
									// stopPropagation claims the Esc (keyboard wave A):
									// closing rename must not also abort a turn.
									else if (e.key === "Escape") {
										controller?.claimEscape(e);
										e.stopPropagation();
										setRenaming(false);
									}
								}}
								onBlur={() => void commitRename(titleDraft)}
								spellCheck={false}
								data-plugin-chrome-title
								aria-label="Session title"
								title="Rename this session"
								className="lh-no-drag min-w-[8ch] max-w-[70%] shrink-0 bg-transparent font-title text-xl tracking-tight sm:text-3xl caret-current outline-none [field-sizing:content]"
							/>
							{/* flex-1 spacer during rename too, so the chips stay at
							    the right edge; clicks here commit via the header
							    mousedown handler. */}
							<div className="min-w-4 flex-1" aria-hidden="true" />
						</>
					) : (
					<>
						<Hint
							// F2 renames (registry) — surfaced on the hover.
							label="Rename session"
							action="rename-session"
							side="bottom"
						>
<button
							type="button"
														onClick={() => {
								setTitleDraft(titleText);
								setRenaming(true);
							}}
							data-plugin-chrome-title
							className="lh-no-drag -mx-1.5 min-h-10 min-w-4 shrink cursor-text truncate rounded-md px-1.5 text-left font-title text-xl tracking-tight sm:text-3xl transition-colors hover:bg-accent"
						>
							{titleText}
							</button>
						</Hint>
							{/* flex-1 spacer: keeps the chips at the right edge AND stays a
							    drag surface (no carve-out) — the freed bar is grippable. */}
							<div className="min-w-2 flex-1 sm:min-w-4" aria-hidden="true" />
					</>
					)}
					{/* Single compact row on all widths: secondary controls sit inline
					    on sm+ and collapse into an overflow menu on <sm so the title fits. */}
					{(() => {
						const finishBlocked = pending
							? "Answer or dismiss the open question first"
							: activeProblem
								? "Finish or dismiss the open problem first"
								: busy
									? "Wait for the tutor to finish"
									: null;
						const currentPhase = phases.at(-1) ?? "probe";
						const phaseLabel = sessionFinished
							? "Finished"
							: course?.mode === "placement"
								? "Placement test"
								: kind === "practice"
									? "Practice"
									: CHIP_LABEL[currentPhase];
						return (
							<div data-testid="session-chips" className="flex shrink-0 items-center gap-1.5 sm:gap-2">
								<TopBarRecordingSign />
								<TabletModeSwitch />
								{planTree && (
									<div className="hidden sm:flex">
										<Hint label={planOpen ? "Close the plan" : "Open the full plan"} side="bottom">
											<button
												type="button"
												data-testid="plan-chip"
												aria-expanded={planOpen}
												onClick={(e) => {
													blurAfterPointerClick(e);
													if (planOpen) closePlan(); else openPlan();
												}}
												className={cn(
													"m3-target lh-no-drag flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium lh-label transition-colors",
													planOpen
														? "border-border bg-accent text-foreground"
														: "border-border/80 text-muted-foreground hover:border-border hover:text-foreground",
												)}
											>
												<WaypointsIcon className="size-3.5 text-primary" aria-hidden />
												Plan
											</button>
										</Hint>
									</div>
								)}
								{kind !== "practice" && (
									<div className="hidden sm:flex">
										<Hint label="Open session structure" side="bottom">
											<button
												ref={structureButtonRef}
												type="button"
												data-testid="session-structure-chip"
												aria-label="Session structure"
												aria-expanded={structurePanel.shown}
												disabled={!surfaceTarget}
												onClick={(event) => openStructure(event.currentTarget)}
												className={cn(
													"m3-target lh-no-drag flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium lh-label transition-colors disabled:cursor-default",
													structurePanel.shown
														? "border-border bg-accent text-foreground"
														: "border-border/80 text-muted-foreground hover:border-border hover:text-foreground",
												)}
											>
												<ListTreeIcon className="size-3.5 text-primary" aria-hidden />
												Structure
											</button>
										</Hint>
									</div>
								)}
								{kind !== "practice" && course?.mode !== "placement" && <CoverageRing chatId={chatId} refreshKey={coverageTick} />}
								{course && (
									<div className="hidden sm:flex">
										<FinishLessonButton
											lesson={isLesson}
											finished={sessionFinished}
											blocked={finishBlocked}
											onFinish={() => void send({ type: "finish" })}
										/>
									</div>
								)}
								{/* a finished session says Finished beside it (FinishLessonButton), not the phase it ended in */}
								{!sessionFinished && <div className="hidden sm:flex">
									{course?.mode === "placement" ? (
										<span
											data-testid="phase-chip"
											data-phase="placement"
											aria-hidden="true"
											className="pointer-events-none flex shrink-0 select-none items-center gap-1 text-xs font-medium lh-label text-muted-foreground"
										>
											<ClipboardCheckIcon className="size-3" />
											Placement test
										</span>
									) : kind === "practice" ? (
										<span
											data-testid="phase-chip"
											data-phase="practice"
											aria-hidden="true"
											className="pointer-events-none flex shrink-0 select-none items-center gap-1 text-xs font-medium lh-label text-muted-foreground"
										>
											<DumbbellIcon className="size-3" />
											Practice
										</span>
									) : (
										<PhaseChip phase={currentPhase} />
									)}
								</div>}
								<button
									ref={headerMenuTriggerRef}
									type="button"
									data-testid="session-header-menu-trigger"
									aria-label="Session menu"
									aria-haspopup="menu"
									aria-expanded={headerMenuOpen}
									onClick={(e) => {
										blurAfterPointerClick(e);
										setHeaderMenuOpen((open) => !open);
									}}
									className="m3-target lh-no-drag flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
								>
									<EllipsisIcon className="size-4" aria-hidden />
								</button>
								{headerMenuOpen && (
									<MenuShell
										anchorRef={headerMenuTriggerRef}
										testid="session-header-menu"
										onClose={(reason) => {
											setHeaderMenuOpen(false);
											if (reason === "escape" || reason === "back") headerMenuTriggerRef.current?.focus();
											return "closed";
										}}
										preferredSide="down"
										align="right"
										menuClass="lh-no-drag w-80 max-w-[calc(100vw-1rem)] rounded-2xl bg-container-high p-2 shadow-xl"
									>
										<div role="menu" aria-label="Session controls" className="flex flex-col gap-0.5">
											{/* On a wide screen the phase, the plan and Finish stand in the bar itself. */}
											<div className="flex flex-col gap-0.5 sm:hidden">
											<div className="flex items-center gap-2 px-2.5 py-2 text-xs font-medium lh-label text-muted-foreground">
												{course?.mode === "placement" && <ClipboardCheckIcon className="size-3.5 shrink-0" aria-hidden />}
												{course?.mode !== "placement" && kind === "practice" && <DumbbellIcon className="size-3.5 shrink-0" aria-hidden />}
												<span>{phaseLabel}</span>
											</div>
											{(planTree || course || kind !== "practice") && <Separator className="my-0.5" />}
											{planTree && (
												<button
													type="button"
													role="menuitem"
													data-testid="session-header-menu-plan"
													onClick={() => {
														setHeaderMenuOpen(false);
														if (planOpen) closePlan(); else openPlan();
													}}
													className="m3-target flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-foreground transition-colors hover:bg-accent"
												>
													<WaypointsIcon className="size-4 shrink-0 text-primary" aria-hidden />
													<span>{planOpen ? "Close plan" : "Plan"}</span>
												</button>
											)}
											{kind !== "practice" && (
												<button
													type="button"
													role="menuitem"
													data-testid="session-header-menu-structure"
													disabled={!surfaceTarget}
													onClick={() => {
														// The panel opens from the menu's own button, which counts only once the menu is gone.
														flushSync(() => setHeaderMenuOpen(false));
														if (headerMenuTriggerRef.current) openStructure(headerMenuTriggerRef.current);
													}}
													className="m3-target flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-foreground transition-colors hover:bg-accent"
												>
													<ListTreeIcon className="size-4 shrink-0 text-primary" aria-hidden />
													<span>Structure</span>
												</button>
											)}
											{course && (
												sessionFinished ? (
													<div className="flex items-center gap-2 px-2.5 py-2 text-sm text-muted-foreground">
														<CheckIcon className="size-4 shrink-0" aria-hidden />
														<span>Finished</span>
													</div>
												) : (
													<button
														type="button"
														role="menuitem"
														data-testid="session-header-menu-finish"
														disabled={finishBlocked !== null}
														onClick={() => {
															setHeaderMenuOpen(false);
															void send({ type: "finish" });
														}}
														className="m3-target flex w-full cursor-pointer flex-col items-start gap-0.5 rounded-lg px-2.5 py-2 text-left text-sm text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
													>
														<span className="flex items-center gap-2">
															<FlagIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
															<span>{isLesson ? "Finish lesson" : "Finish session"}</span>
														</span>
														{finishBlocked && (
															<span className="pl-6 text-xs text-muted-foreground">{finishBlocked}</span>
														)}
													</button>
												)
											)}
											<Separator className="my-0.5" />
											</div>
											<button
												type="button"
												role="menuitem"
												data-testid="session-header-menu-sessions"
												onClick={() => { setHeaderMenuOpen(false); sessionsPanel.toggle(); }}
												className="m3-target flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-foreground transition-colors hover:bg-accent"
											>
												<MessagesSquareIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
												<span>Switch session</span>
											</button>
											<button
												type="button"
												role="menuitemcheckbox"
												aria-checked={statsShown}
												data-testid="session-header-menu-stats"
												onClick={() => { setHeaderMenuOpen(false); setStatsShown(!statsShown); }}
												className="m3-target flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-foreground transition-colors hover:bg-accent"
											>
												<GaugeIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
												<span>{statsShown ? "Hide model, tokens and cost" : "Show model, tokens and cost"}</span>
											</button>
											<button
												type="button"
												role="menuitem"
												data-testid="session-header-menu-settings"
												onClick={() => { setHeaderMenuOpen(false); openSettings(); }}
												className="m3-target flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-foreground transition-colors hover:bg-accent"
											>
												<SettingsIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
												<span>Settings</span>
											</button>
										</div>
									</MenuShell>
								)}
								<PluginSessionTopBarActions readContext={actionContext} captureContext={captureActionContext} refreshRef={refreshPluginActions} />
							</div>
						);
					})()}
				</TopBar>

				<SessionFind scopeRef={sessionFindScopeRef} scrollContextRef={scrollContextRef} />
				<div ref={sessionFindScopeRef} data-page-main-body="" className="lh-chat-session-layout relative flex min-h-0 flex-1">
				<Conversation className="h-full min-w-0 flex-1" initial="instant" contextRef={scrollContextRef}>
					<SessionMessageNavigation />
					<TranscriptElementReporter onElement={setTranscriptElement} />
					<SettledContext.Provider value={settledRef}>
					<OpenProblemContext.Provider value={activeProblem?.toolCallId ?? null}>
					<ConversationContent scrollClassName="relative" className="min-h-full gap-0 p-0" style={dockExitFloor ? { minHeight: `max(100%, ${dockExitFloor}px)` } : undefined}>
						<div ref={transcriptColumnRef} data-session-find-root="" className={`${TRANSCRIPT_COLUMN} lh-transcript-flow relative flex ${dockExitFloor ? "flex-none" : "flex-1"} flex-col pt-4`}>
							{renderTranscriptFlow([...(heldSpot ? messages.slice(0, heldSpot.m + 1) : messages).map(renderTranscriptMessage), { key: "session-tail:", entries: held ? [] : transcriptTail }], transcriptPluginActions)}
							{/* The margin bubbles of the learner's questions about the text (owner design, 2026-11-02). Positioned
							    in the column's right margin, outside the flow's seams. */}
							<ClarifyLayer
								threads={clarifyThreads.threads}
								busyKey={clarifyThreads.busyKey}
								error={clarifyThreads.error}
								ask={clarifyThreads.ask}
								draft={askDraft}
								onDraftDone={() => setAskDraft(null)}
							/>
						</div>

						{/* The dock's reserved tail (DockOverlay reports its height):
						    keeps at-rest transcript content scrolling fully clear of
						    the overlay — the flow-space replacement for the old
						    sticky dock. Zero only pre-measurement (the first layout
						    effect reports before paint). */}
						<div aria-hidden data-testid="dock-spacer" style={{ height: dockReserve }} />
				</ConversationContent>
</OpenProblemContext.Provider>
					</SettledContext.Provider>
				{/* The dock: an overlay sibling of the scroller (the
				    use-stick-to-bottom pattern). The scroll-down button lives
				    INSIDE the overlay now (owner refinement round, 2026-09-24):
				    anchored to the dock block's top edge, so it rides every
				    height morph (typing, a question growing the band, the
				    fold) and NEVER overlaps the composer. */}
				<AskSelection enabled onAsk={setAskDraft} exclude={sideTools ? transcriptElement : null} />
				{/* The dock's wording gets its own margin bubbles (ClarifyWording): the dock is outside the transcript the layer above measures. */}
				<ClarifyDockContext.Provider value={dockClarify}>
				<DockOverlay
					statsPortalHostRef={sessionFindScopeRef}
					viewReader={inputViewReader}
					viewTargets={surfaceTarget ? { text: textTarget()!, answer: builtinTarget, thinking: thinkingTarget(), pluginQuestion: pluginQuestionTarget(), pluginProblem: pluginProblemTarget() } : undefined}
					held={held}
					heldFollowed={held !== null && pending?.messageId === held.messageId}
					onContinue={continueFromResult}
					pending={held ? null : pending}
					wordingOnly={dockAsking && !held}
					onPrepareBuiltin={prepareBuiltin}
					answerImageDraft={pending ? questionImageDraft(pending.key) : undefined}
					practiceDraftKey={activeProblemOccurrence ? nativeSubmissionDraftKey(nativeMessages, activeProblemOccurrence) : undefined}
					onBuiltinPendingInput={question => { const target = builtinTarget(question); return !!target && !!pluginManager?.hasPendingSubmissionInput(target); }}
					onPrepareThinking={prepareThinking}
					pendingThinkingInput={pendingThinkingInput}
					onPreparePluginQuestion={preparePluginQuestion}
					preparing={submissionRunner.occupied}
					preparationStatus={<>
						{preparationError && <p role="alert" className="px-4 py-2 text-sm text-destructive">{preparationError}</p>}
					</>}
					pluginQuestion={held ? undefined : pendingPlugin}
					pluginDraft={pendingPlugin ? pluginQuestionDraft(pendingPlugin) : undefined}
					pluginAvailable={!!pendingPlugin && pluginQuestionAvailability?.questionId === pendingPlugin.questionId && pluginQuestionAvailability.status === "available"}
					pluginReady={!busy && !compacting && reconciliation === "ready"}
					onPluginMicAvailable={setPluginMicAvailable}
					onPluginSend={send}
					onPluginDismiss={() => pendingPlugin ? dismissPluginQuestion(pendingPlugin.occurrence, pendingPlugin.questionId) : unreadablePlugin ? dismissPluginQuestion(unreadablePlugin.occurrence, unreadablePlugin.annotation.status === "unreadable" ? unreadablePlugin.annotation.identity?.questionId : undefined) : Promise.resolve()}
					unreadablePlugin={!held && !!unreadablePlugin}
					unavailableOccurrence={unreadablePlugin?.occurrence}
					reconciliation={reconciliation}
					onRetrySync={() => { void reconcile(); }}
					initialQuestionDraft={pending ? questionDraft(pending.key)?.form : undefined}
					onSaveQuestionDraft={(form) => { if (pending) saveQuestionDraft(pending.key, { form }); }}
					workingRef={workingRef}
					practice={!held && activeProblem && activeProblemOccurrence ? { ...activeProblem, messageId: activeProblemOccurrence.messageId } : null}
					pluginPractice={!held && activeProblem?.pluginProblem && activeProblemOccurrence ? {
						snapshot: activeProblem.pluginProblem, occurrence: activeProblemOccurrence, chatId, draft: pluginProblemDraft(activeProblem.pluginProblem),
						available: pluginProblemAvailability?.problemId === activeProblem.pluginProblem.problemId && pluginProblemAvailability.status === "available",
						ready: !busy && !compacting && reconciliation === "ready", reconciliation: activeProblemOf(canonicalMessages)?.pluginProblem?.problemId === activeProblem.pluginProblem.problemId ? reconciliation : "syncing",
						prepareSubmission: preparePluginProblem, send, preparing: submissionRunner.occupied, compactionRunning: compacting, onEscape: dictation.cancel,
					} : undefined}
					compactionRunning={compacting}
					onSubmitThinking={submitThinking}
					keptSketch={keptSketch}
					workReply={workReply}
					partsDone={partsDone}
					onDiscardProblem={askDiscardProblem}
					onSwapProblem={swapProblem}
					onProblemPage={(open) => setPageProblem(open ? (activeProblemRef.current?.toolCallId ?? null) : null)}
					sketchAvailable={sketchAvailable}
					sketchPending={sketchPending}
					statsShown={statsShown}
					onModelChange={(model) => {
						setSessionModel(model);
						recordSelectedModel(model);
					}}
					chatId={chatId}

					plan={hasPlan ? <PlanMarginalia messages={messages} /> : undefined}
					onOpenPlan={openPlan}
					requiresReveal={!held && requiresReveal}
					readingThinking={readingThinkingSeed.value}
					readingThinkingRevision={readingThinkingSeed.revision}
					onReadingThinking={(value) => { applyReadingThinking(value); if (pendingPlugin) pluginQuestionDraft(pendingPlugin).readingThinking = value; }}
					phase={phases.at(-1) ?? "probe"}
					turns={turns}
					contextTokens={contextTokens}
					cliContextWindow={cliContextWindowOf(nativeMessages)}
					pricing={pricing}
					onReserve={reportDockReserve}
					dictationSlot={<DictationBar dictation={dictation} compact disabled={pluginOwnsDock && !pluginMicAvailable} />}
					dictationCancel={dictation.cancel}
					queuedSteers={visibleQueuedSteers(steerQueue, nativeMessages)}
					setupCta={
						zeroKeys ? (
							<ZeroKeysPill onOpen={() => setSetupOpen(true)} />
						) : (
							!configured && (
								<div className="pointer-events-auto mb-2 flex justify-center">
									<button
										type="button"
										data-testid="setup-cta"
										onClick={() => setSetupOpen(true)}
										className="rounded-sm border border-border bg-card px-3 py-1.5 font-ui text-xs text-foreground transition-colors hover:border-muted-foreground/50 hover:bg-accent cursor-pointer"
									>
										Set up your models
									</button>
								</div>
							)
						)
					}
					composer={
						<ChatSessionComposer
							// Stop aborts ANY in-flight turn (stream-reattach wave): the
							// square renders while a reattached/wake turn runs too — the
							// abort channel kills it server-side; stop() alone would
							// only detach our view.
							busy={busy}
							value={textRef.current}
							pendingInput={pendingTextInput}
							clipboard={composerClipboard}
							revision={composerDraftRevision}
							onChange={recordComposerText}
							inputRef={composerInputRef}
							onSend={onSend}
							onStop={() => setAbortAsk("turn")}
							sendAllowed={sendAllowed}
							dictationActive={dictation.active}
							onEscape={dictation.active ? dictation.cancel : undefined}
							// The pause affordance (owner round 16): the placeholder
							// IS the hint — empty state, exactly where Enter-on-empty
							// applies.
							nextProblem={nextReady}
							onNext={sendNext}
							planContinue={planContinueReady}
							onPlanContinue={sendPlanContinue}
							placeholder={nextReady ? "Ask anything, or press Enter for the next one." : undefined}
							// The shell's bottom edge (owner, 2026-10-25): sources,
							// language and the mic ride the composer itself.
							edge={{ chatId, mic: <DictationBar dictation={dictation} compact /> }}
						/>
					}
					onSubmitAnswer={(output, sketch, onAccepted) => {
						if (!pending) return Promise.resolve(false);
						// THE ANSWER IS THE QUESTION CALL'S TOOL RESULT (fork 1, owner
						// 2026-09-26): one input event, one turn — the hook appends
						// the optimistic graded result (the AnsweredCard shows at
						// once) and the server's write-ahead persists it before the
						// turn; the teacher's reaction streams below it. Dismissals
						// ride the same callback (QuestionAnswerData.dismissed). The
						// reading-thinking draft rides along (owner 2026-10-03) — the
						// check answer is its only carrier.
						saveQuestionDraft(pending.key, { readingThinking: readingThinkingRef.current });
						const reading = readingThinkingRef.current.trim() || undefined;
						holdResult(pending, output);
						// The pending-id effect clears this only when the question
						// actually leaves. An offline preflight keeps the draft visible.
						return submitAnswer(pending.tool, pending.toolCallId, reading ? { ...output, readingThinking: reading } : output, sketch, pending.key, onAccepted);
					}}
				/>
				</ClarifyDockContext.Provider>
				</Conversation>

				{sideTools && sideThread.state?.mode === "popover" && (
					<SideThreadPopover
						{...popoverProps}
						state={sideThread.state}
						chatId={chatId}
						draft={sideThread.draftFor(sideThread.state.threadId)}
						readDraft={sideThread.draftFor.bind(null, sideThread.state.threadId)}
						dictation={sideDictationFor(sideThread.state.threadId)}
						onDraftChange={sideThread.saveDraft.bind(null, sideThread.state.threadId)}
						composer={sideComposer}
						dockAnchor={sideDockAnchor}
						onAsk={(text, retry) => sideThread.ask(text, retry, sideThread.state!.threadId)}
						onStop={sideThread.stop}
						onExpand={expandSideThread}
						onFloat={floatSideThread}
						onClose={closeSideThread}
						onCurrentStep={goToCurrentSideStep}
					/>
				)}

				{/* The session-scoped focuses (chrome-melt wave, 2026-09-19): mounted
				    INSIDE the session area — absolute inset-0 siblings of the scroller,
				    so they own the area below the drag bar, right of the sidebar, and
				    the top bar stays sharp + draggable while a focus is open. */}
				<SurfaceRegion target={surfaceTarget}>
				{mermaidFocus !== null && (
					<MermaidOverlay chart={mermaidFocus} onClose={() => setMermaidFocus(null)} />
				)}
				{figureFocus !== null && "demo" in figureFocus && (
					<DemoOverlay
						html={figureFocus.demo.html}
						title={figureFocus.demo.title}
						inverted={figureFocus.inverted}
						onClose={() => setFigureFocus(null)}
					/>
				)}
				{figureFocus !== null && !("demo" in figureFocus) && (
					<MermaidOverlay
						{...figureFocus}
						onClose={() => setFigureFocus(null)}
					/>
				)}
				{planOpen && (surfaceTarget
					? <SessionPlanPopup pageTarget={surfaceTarget} restored={planRestored} messages={messages} onClose={closePlan} nodeLink={planNodeLink} onFollowNode={followPlanNode} onDockChange={onPlanDockChange} />
					: <PlanPopup messages={messages} onClose={closePlan} nodeLink={planNodeLink} onFollowNode={followPlanNode} />)}
				{sideTools && <SelectionToolbar viewport={transcriptElement} pageTarget={surfaceTarget} actions={selectionActions} />}
				{citationEdit && (
					<CitationCommentPopover
						key={`${citationEdit.start}:${citationEdit.link}`}
						target={citationEdit}
						transcript={transcriptElement}
						composer={() => citationEdit.input?.isConnected ? citationEdit.input : citeInput()}
						onClose={() => setCitationEdit(null)}
						onSend={() => {
							const input = citationEdit.input?.isConnected ? citationEdit.input : citeInput();
							if (input === composerInputRef.current) onSend();
							else if (input) requestAnimationFrame(() => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
						}}
					/>
				)}
				</SurfaceRegion>
				<AbortTurnDialog mode={abortAsk} onClose={closeAbortAsk} onConfirm={confirmAbort} busy={busy} />
				</div>
			</div>
			<RightPanelRegion regionRef={rightPanelRef} onNativeClose={closeSideThread} onNativeFloat={floatSideThread} nativeTarget={surfaceTarget}
				nativeThread={sideThread.state?.mode === "panel" ? { threadId: sideThread.state.threadId, segmentId: sideThread.state.segmentId } : undefined}
				nativeRestored={sideThread.state?.restored} native={sideThread.state?.mode === "panel" && (
				<SideThreadPanel>
					<SideThreadBody
						key={sideThread.state.threadId}
						state={sideThread.state}
						chatId={chatId}
						draft={sideThread.draftFor(sideThread.state.threadId)}
						readDraft={sideThread.draftFor.bind(null, sideThread.state.threadId)}
						dictation={sideDictationFor(sideThread.state.threadId)}
						onDraftChange={sideThread.saveDraft.bind(null, sideThread.state.threadId)}
						onAsk={(text, retry) => sideThread.ask(text, retry, sideThread.state!.threadId)}
						onStop={sideThread.stop}
						onExpand={expandSideThread}
						onFloat={floatSideThread}
						onClose={closeSideThread}
						onCurrentStep={goToCurrentSideStep}
					/>
				</SideThreadPanel>
			)} />
			{structurePanel.root && createPortal(<SessionStructureTab visible={structurePanel.shown} messages={structureRows} sideEntries={sideEntries}
				phaseTimeline={phases} overviewId={overviewId} plan={planTree} filters={structureFilters}
				onFilters={setStructureFilters} onJump={followStructure} />, structurePanel.root)}
		</div>
		</SourceViewerProvider>
		</CitationActionsContext.Provider>
		</SavedDispatchReturnsContext.Provider>
		</JobsContext.Provider>
		</SessionMermaidContext.Provider>
		{/* The BYOK setup flow (owner, 2026-09-22): one mount serves the
		    persistent CTA, the refused-send interception, and the job cards'
		    deep-link. Save keeps the draft in the composer — it never sends
		    (owner ruling 2026-10-09); Esc also keeps it (the dialog is
		    closable by design — the gate is the server, not this modal). */}
		<SetupDialog
			open={setupOpen}
			onClose={() => setSetupOpen(false)}
			onDone={() => {
				setSetupOpen(false);
				// Save only saves (owner ruling 2026-10-09): the draft went
				// home into the composer at refusal time and STAYS there —
				// the learner sends it themselves.
			}}
		/>
		</ChatActionsContext.Provider>
	);
}

/**
 * The floating blob: ONE persistent shell, OVERLAID at the bottom of the
 * column (absolute — a sibling of the scroller, the use-stick-to-bottom
 * pattern; it replaced the old in-flow sticky dock, which died of the
 * fold-latency problem below). Contents swap between the chat composer and
 * the question dock; shell height morphs between variants (WAAPI, quick). A
 * spacer at the end of the transcript (rendered by ChatView from onReserve
 * reports) holds the dock's flow-space, so at-rest content scrolls fully
 * clear of the overlay.
 *
 * Why an overlay (owner, scroll round 1): an in-flow dock IS scroll geometry
 * — folding it shrinks the scroll content, so the fold had to wait until the
 * learner was a full dock-height past the bottom (any closer and the browser
 * clamp pinned them back, re-expanding the box: the oscillation). Decoupled
 * from the flow, the fold is VISUAL ONLY: it fires as soon as the learner
 * leaves the bottom, and the reserved tail only ever GROWS while a question
 * is open (a shrinking tail would reintroduce the clamp).
 *
 * Collapse: scroll up past COLLAPSE_DIST and the dock folds into a slim bar;
 * click it (or scroll back to the bottom) to re-expand. The question form
 * stays MOUNTED while collapsed (hidden, not unmounted) so a half-made
 * selection survives.
 */
/**
 * How a teach-phase question arrives (owner ruling, 2026-09-25): collapsed
 * behind the reveal button when it follows the composer — the learner
 * reads the teaching first — but OPEN when it follows another question
 * (a queued parallel check): the reading already happened, so there is
 * nothing left to wait for and the scroll height it already had is the
 * honest height.
 */
/** The layered-Esc ruling (owner, 2026-10-04): an open overlay claims Esc —
 *  closing itself — before the abort chain may open its confirm. A mermaid
 *  focus, the plan popup, or the setup dialog over a pending question must
 *  close the OVERLAY, never dismiss the question underneath. Priority is
 *  stacking order: the abort confirm (topmost, claims via its own dialog),
 *  then the session overlays (mermaid paints above plan — later in DOM),
 *  then setup (self-closing — the gate only must not fire), then the
 *  2026-10-02 abort chain proper (question before turn). */
export type EscAbortTarget = "side-thread" | "mermaid" | "plan" | "setup" | "result" | "question" | "problem" | "turn" | null;
export function escAbortTarget(s: {
	abortAsk: boolean;
	/** An open side thread (#16, F11): Esc closes (and commits) it before
	 *  anything else on the ladder. */
	sideThread?: boolean;
	mermaidFocus: boolean;
	planOpen: boolean;
	setupOpen: boolean;
	/** An answered question's result is on show: Esc is Continue, and never reaches the tutor's reply behind it. */
	held?: boolean;
	pending: boolean;
	/** An active practice problem (practice sessions, 2026-10-04): Esc
	 *  opens the discard confirm — below a pending question (the two
	 *  never coexist, but the layering stays strict), above the turn
	 *  abort (a live turn can be running BEHIND an idle problem only in
	 *  teaching sessions — practice problems end their pose turns). */
	problem: boolean;
	busy: boolean;
}): EscAbortTarget {
	if (s.abortAsk) return null; // the popup's own Esc — claimed by the dialog
	if (s.sideThread) return "side-thread";
	if (s.mermaidFocus) return "mermaid";
	if (s.planOpen) return "plan";
	if (s.setupOpen) return "setup";
	if (s.held) return "result";
	if (s.pending) return "question";
	if (s.problem) return "problem";
	if (s.busy) return "turn";
	return null;
}

export function revealArrival(wasQuestion: boolean): { expanded: boolean; revealed: boolean } {
	return wasQuestion ? { expanded: true, revealed: true } : { expanded: false, revealed: false };
}

/**
 * A PROBE / predict question's arrival state. Owner ruling 2026-11-01: a
 * question must not pop up over the text the learner is reading, so a FRESH
 * arrival (after the composer) lands as the collapsed bar like a teach check.
 * A question queued behind another question stays open when the learner is
 * at the bottom (the reading already happened). Scrolling back to the bottom
 * still re-opens the dock (the fold machine). Decided DURING RENDER like the
 * teach seam above — the old after-paint effect painted one stale-open frame
 * first. Pure for tests.
 */
export function probeArrivalExpanded(isAtBottom: boolean, wasQuestion: boolean, tool?: string): boolean {
	// Owner ruling 2026-11-09: probe-phase questions (the probe quiz, the
	// recall free-recall — placement-test questions included) open on arrival,
	// the first one too. They carry no teaching to read first. Predictions
	// and ask_user_question keep the 2026-11-01 rule above.
	if (tool === "probe" || tool === "recall") return true;
	return wasQuestion && isAtBottom;
}

/**
 * The geometry-mute's growth rule (flicker round, 2026-09-26): a reserve
 * GROWTH while a question is pending is the dock stretching (the dictation
 * flush landing many lines at once) — the spacer lands in that commit, the
 * smooth catch-up lags by exactly the growth, and that lag is our own
 * motion, not the learner leaving, so the fold machine ignores scroll
 * events for the mute window after (reproduced d≈152 > COLLAPSE_DIST).
 * Shrinks never stamp — that path self-muted the at-bottom re-expand and
 * left the box stuck collapsed (resize round, verified live). Pure for
 * tests.
 */
export function shouldStampGeometryMute(nextH: number, prevH: number, pending: boolean): boolean {
	return pending && nextH > prevH + 1;
}

/** Reports the transcript's scroll element once StickToBottom attaches it
 *  (its ref lands after first render, like SessionMessageNavigation's). */
function TranscriptElementReporter({ onElement }: { onElement: (element: HTMLElement | null) => void }) {
	const { scrollRef } = useStickToBottomContext();
	useEffect(() => {
		if (scrollRef.current) { onElement(scrollRef.current); return () => onElement(null); }
		const id = window.setInterval(() => {
			if (!scrollRef.current) return;
			window.clearInterval(id);
			onElement(scrollRef.current);
		}, 50);
		return () => { window.clearInterval(id); onElement(null); };
	}, [scrollRef, onElement]);
	return null;
}

/** Host-only composition/test seam; never part of the plugin SDK. */
export function DockOverlay({
	viewReader, viewTargets, unavailableOccurrence, statsPortalHostRef,
	held = null, heldFollowed = false, onContinue,
	pending,
	wordingOnly,
	onPrepareBuiltin, onBuiltinPendingInput, onPrepareThinking, pendingThinkingInput, onPreparePluginQuestion, preparing, preparationStatus,
	answerImageDraft, practiceDraftKey,
	pluginQuestion, pluginDraft, pluginAvailable, pluginReady, onPluginMicAvailable, onPluginSend, onPluginDismiss, unreadablePlugin, reconciliation, onRetrySync,
	initialQuestionDraft,
	onSaveQuestionDraft,
	workingRef,
	practice, pluginPractice,
	compactionRunning,
	onSubmitThinking,
	keptSketch,
	sketchAvailable, sketchPending, statsShown, workReply, partsDone, onProblemPage, onDiscardProblem, onSwapProblem,
	onModelChange,
	requiresReveal,
	readingThinking,
	readingThinkingRevision,
	onReadingThinking,
	phase,
	turns,
	contextTokens,
	cliContextWindow,
	pricing,
	composer,
	onSubmitAnswer,
	chatId,
	onReserve,
	plan,
	onOpenPlan,
	dictationSlot,
	dictationCancel,
	setupCta,
	queuedSteers,
}: {
	viewReader?: SessionInputViewReader;
	viewTargets?: SessionViewTargets;
	unavailableOccurrence?: import("@/src/core").PluginSubmissionOccurrence;
	/** The local session body, outside the transcript's clipping container. */
	statsPortalHostRef?: React.RefObject<HTMLElement | null>;
	/** An answered multiple-choice question whose result is still on show; it owns the dock (owner, 2026-12-22). */
	held?: HeldResult | null;
	/** Another question of the same turn is already waiting behind it: it opens at once, as it did without the pause. */
	heldFollowed?: boolean;
	onContinue?: () => void;
	pending: ReturnType<typeof pendingQuestionOf>;
	/** A follow-up card about the question's wording is open: the docks show only that wording (owner, 2026-11-06). */
	wordingOnly: boolean;
	onPrepareBuiltin: PrepareBuiltinSubmission;
	answerImageDraft?: ClipboardImageDraft;
	practiceDraftKey?: string;
	onBuiltinPendingInput: (question: QuestionData) => boolean;
	onPrepareThinking: PrepareThinkingSubmission;
	pendingThinkingInput: boolean;
	onPreparePluginQuestion: PreparePluginQuestionSubmission;
	preparing: boolean;
	preparationStatus: React.ReactNode;
	pluginQuestion?: PluginQuestionSnapshot;
	pluginDraft?: PluginQuestionDraft;
	pluginAvailable: boolean;
	pluginReady: boolean;
	onPluginMicAvailable(available: boolean): void;
	onPluginSend(input: ChatInput): Promise<boolean>;
	onPluginDismiss(): Promise<void>;
	unreadablePlugin: boolean;
	reconciliation: "ready" | "syncing" | "failed";
	onRetrySync(): void;
	initialQuestionDraft?: QuestionFormDraft;
	onSaveQuestionDraft: (draft: QuestionFormDraft) => void;
	/** The dock's current unsubmitted working, for the side thread. */
	workingRef?: { current: string };
	/** Compaction running for this chat (round 14) — the docks' submit
	 *  affordance gate (the server's registry is the real one). */
	compactionRunning: boolean;
	/** The ACTIVE practice problem (practice sessions, 2026-10-04):
	 *  {toolCallId, input} — dock ownership exactly like a pending
	 *  question (the composer is replaced); null in teaching sessions. */
	practice: { toolCallId: string; input: unknown; messageId: string } | null;
	pluginPractice?: Omit<PluginProblemDockProps, "expanded" | "onExpand">;
	/** (commit, text) — the practice dock's two submit lanes. */
	/** Resolves to whether the server accepted the submission. */
	onSubmitThinking: (text: string, sketch?: SketchPayload, sketchRef?: string, mark?: ThinkingMark, onAccepted?: () => void) => Promise<boolean>;
	/** The active problem's newest sketch (its kept page). */
	keptSketch: SketchRef | null;
	/** The tutor's answer to the newest check on the active problem, for its page. */
	workReply: WorkReply | null;
	/** The parts of the active problem the tutor has marked done. */
	partsDone?: ReadonlySet<string>;
	onProblemPage: (open: boolean) => void;
	/** Asks before discarding the open problem. */
	onDiscardProblem: () => void;
	onSwapProblem: (to: ProblemSwap) => void;
	/** The session's model reads images — the docks offer "Open in sketch". */
	sketchAvailable: boolean;
	/** Whether it does is not known yet. */
	sketchPending: boolean;
	/** The row with model, tokens and cost is on. */
	statsShown: boolean;
	/** The stats bar's model control reports the session's effective model. */
	onModelChange: (model: string | undefined) => void;
	/** Teach-phase pending question: arrives collapsed behind the reveal button (W5). */
	requiresReveal: boolean;
	/** The reading-thinking draft (owner 2026-10-03) — owned by ChatView so
	 *  the submit + dismissal seams (outside this overlay) can merge it. */
	readingThinking: string;
	readingThinkingRevision: number;
	onReadingThinking: (v: string) => void;
	/** Session phase at the pending question — scales the thinking field. */
	phase: Phase3;
	/** The session's usage log — the stats bar beneath the composer folds it. */
	turns: TurnUsage[];
	contextTokens: number | null;
	cliContextWindow: ReturnType<typeof cliContextWindowOf>;
	pricing?: SessionPricing;
	composer: React.ReactNode;
	/** Resolves to whether the server accepted the answer. */
	onSubmitAnswer: (output: QuestionAnswerData, sketch?: SketchPayload, onAccepted?: () => void) => Promise<boolean>;
	/** The model control's pass-through (the stats bar hosts it). */
	chatId: string;
	/** Reports the dock's settled height (block + gradient), and on a
	 *  shrinking exit from a docked question/problem, the current viewport's
	 *  lower edge in transcript coordinates. */
	onReserve: (height: number, exitFloor?: number) => void;
	/** The plan marginalia's content (the bare diagram) — rendered only
	 *  while a question owns the band. Null until a plan exists. */
	plan?: React.ReactNode;
	/** Opens the full-DAG popup (the marginalia + chip share it). */
	onOpenPlan: () => void;
	/** The dictation strip (STT wave): the mic button + live meter
	 *  (components/dictation.tsx) — on the shell's bottom edge under a
	 *  dock since 2026-10-25 (the composer carries its own). */
	dictationSlot?: React.ReactNode;
	/** Esc in a pending question's field stops dictation (the strip is the
	 *  stats bar's; the stop belongs to the page-owned hook, threaded down). */
	dictationCancel?: () => void;
	/** The queued-steer indicator's lines (composer steering, 2026-10-03):
	 *  already filtered by visibleQueuedSteers — only undrained steers. */
	queuedSteers: QueuedSteerLine[];
	/** The persistent setup CTA (BYOK, owner 2026-09-22): the same pill
	 *  home and /chat/new carry, above the composer while slots are unset. */
	setupCta?: React.ReactNode;
}) {
	const controller = useOptionalInteractionLayers();
	const { isAtBottom, scrollToBottom, scrollRef } = useStickToBottomContext();
	// Render-fresh bottom state (flicker round): the arrival block below reads
	// it DURING RENDER — the same value the after-paint effect used to read a
	// frame too late. Assigned per render like the other refs below.
	const atBottomRef = useRef(isAtBottom);
	atBottomRef.current = isAtBottom;
	// Teach-phase mount (session reload with a pending check): the dock starts
	// as the collapsed invitation too — the check must not pop open on reload.
	const [expanded, setExpanded] = useState(!requiresReveal);
	// Reveal state (W5): false until the learner clicks the invitation. While
	// false, the scroll machine must NOT auto-expand at the bottom — the
	// learner reads the teaching first and opens the check when ready. Once
	// revealed, the normal collapse machine rules apply untouched.
	const [revealed, setRevealed] = useState(false);
	const revealPending = requiresReveal && !revealed;
	// The learner folded the dock with a swipe on its handle (owner 2026-10-28): the scroll machine below must not re-open it
	// the next time the transcript is at the bottom. Cleared by any way of opening it, and by the next question's arrival.
	const userCollapsedRef = useRef(false);

	// A held result counts as "a question before this one" only for a sibling of the same turn: a new turn's question waits
	// folded behind the tutor's words, which come into view together with it.
	const pendingId = pluginQuestion ? pluginQuestionOccurrenceKey(pluginQuestion.occurrence) : unreadablePlugin ? "unreadable-plugin-question" : pending?.key ?? (held && heldFollowed ? `held:${held.key}` : null);
	const readingInputRef = useRef<HTMLDivElement>(null);
	const ownsDock = !!held || !!pending || !!pluginQuestion || unreadablePlugin || !!practice;
	const initialPendingRef = useRef(pendingId);
	// Stable reader objects with `changed` from the start (React's development
	// server renderer seals useRef objects, so assigning `changed` onto refs
	// threw under next dev). `changed` forwards to the latest parent reader.
	const parentViewReader = useRef(viewReader);
	parentViewReader.current = viewReader;
	const [nativeViewReader] = useState<ViewReaderRef<NativeQuestionViewState>>(() => ({ current: null, changed: () => parentViewReader.current?.changed?.() }));
	const [practiceViewReader] = useState<ViewReaderRef<string>>(() => ({ current: null, changed: () => parentViewReader.current?.changed?.() }));
	const [customViewReader] = useState<ViewReaderRef<{ available: boolean }>>(() => ({ current: null, changed: () => parentViewReader.current?.changed?.() }));

	// Teach-question ARRIVAL state, applied during render — BEFORE the
	// first paint (owner, scroll-honesty round 2026-09-25). Until now the
	// stale expanded=true left by the previous question painted one frame
	// of the OPEN question: the dock measured itself tall, permanently
	// reserved that height, and the collapse after the paint could never
	// give it back (fold immunity) — so a collapsed teach question scrolled
	// the transcript as if it had opened. Resetting here means the paint
	// measures the bar, the reserve keeps the composer's height, and the
	// only motion is the teaching text itself.
	const prevHeldRef = useRef<string | null>(null);
	if ((held?.key ?? null) !== prevHeldRef.current) {
		prevHeldRef.current = held?.key ?? null;
		// the result stands where the question stood, open
		if (held) setExpanded(true);
	}
	const prevPendingIdRef = useRef(pendingId);
	if (pendingId !== prevPendingIdRef.current && held) prevPendingIdRef.current = pendingId;
	else if (pendingId !== prevPendingIdRef.current) {
		const wasQuestion = prevPendingIdRef.current !== null;
		prevPendingIdRef.current = pendingId;
		userCollapsedRef.current = false;
		if (pendingId && requiresReveal) {
			const arrival = revealArrival(wasQuestion);
			setExpanded(arrival.expanded);
			setRevealed(arrival.revealed);
		} else if (pendingId) {
			// Probe arrival: collapsed after the composer, open when queued
			// behind a question and following at the bottom. Painted in THIS
			// render — no stale-open frame, no after-paint flip.
			setExpanded(probeArrivalExpanded(atBottomRef.current, wasQuestion, pending?.tool));
		}
	}

	// New question MID-SESSION (flicker round): the open/closed state itself
	// is decided DURING RENDER above; this effect only owns the reveal
	// scroll for the at-bottom arrival — and now under the SAME fold
	// suppression the teach reveal uses (the arrival's growth used to
	// out-run the scroll catch-up, the position machine read the lag as the
	// learner leaving, and the dock flashed open → bar → open; reproduced
	// frame-by-frame 2026-09-26, d peaked ~405px). On session mount the dock
	// starts in its initial state — no scroll, no morph.
	useEffect(() => {
		if (!pendingId || pendingId === initialPendingRef.current) return;
		if (!requiresReveal && atBottomRef.current && expandedRef.current) void suppressFoldDuringReveal();
		// fire only when a NEW question lands
	}, [pendingId]);

	// ── Fold machine (position, not velocity — owner, scroll round 1) ──
	// The dock is an overlay: folding is visual-only and scroll geometry never
	// moves, so the thresholds can hug the bottom. Leave it → fold; reach it
	// again → re-open. The dead band keeps trackpad drift from chattering.
	const expandedRef = useRef(expanded);
	expandedRef.current = expanded;
	// Dock ownership (the fold machine, the reserve immunity, the arrival
	// states): a pending question OR an active practice problem — either
	// replaces the composer and owns the band.
	const pendingRef = useRef(ownsDock);
	pendingRef.current = ownsDock;
	const requiresRevealRef = useRef(requiresReveal);
	requiresRevealRef.current = requiresReveal;
	const revealedRef = useRef(revealed);
	revealedRef.current = revealed;

	const blockRef = useRef<HTMLDivElement>(null);
	const dockRef = useRef<HTMLDivElement>(null);
	const viewportRef = useRef<HTMLDivElement>(null);
	const bodyRef = useRef<HTMLDivElement>(null);
	const shellRef = useRef<HTMLDivElement>(null);
	const contentRef = useRef<HTMLDivElement>(null);
	const mode = held ? `result:${held.key}` : pluginQuestion ? `plugin-question:${pendingId}` : unreadablePlugin ? "unreadable-plugin-question" : pending
		? `question:${pending.key}`
		: practice
			? `practice:${pluginPractice?.snapshot.problemId ?? practiceDraftKey ?? practice.toolCallId}`
			: "chat";

	useLayoutEffect(() => {
		if (!viewReader || !viewTargets) return;
		const read = (): PluginSessionViewInput => {
			if (pluginQuestion && pluginDraft && viewTargets.pluginQuestion) return { ...viewTargets.pluginQuestion, input: pluginQuestion.input, expanded, revealed: !revealPending,
				available: customViewReader.current?.().available ?? false, draft: pluginDraft };
			if (unreadablePlugin) return { type: "unavailable", ...(unavailableOccurrence ? { occurrence: unavailableOccurrence } : {}), expanded, revealed: !revealPending };
			if (pending) {
				const state = nativeViewReader.current?.();
				const target = state && state.question.id === pending.toolCallId ? viewTargets.answer(state.question) : undefined;
				return target && state ? { ...target, expanded, revealed: !revealPending, available: true, draft: { ...state.draft, readingThinking } }
					: { type: "unavailable", occurrence: { messageId: pending.messageId, contentIndex: pending.contentIndex, toolCallId: pending.toolCallId, toolName: pending.tool }, expanded, revealed: !revealPending };
			}
			if (pluginPractice && viewTargets.pluginProblem) return { ...viewTargets.pluginProblem, input: pluginPractice.snapshot.input, expanded,
				available: customViewReader.current?.().available ?? false, draft: pluginPractice.draft };
			if (practice && viewTargets.thinking) return { ...viewTargets.thinking, expanded, draft: { thinking: practiceViewReader.current?.() ?? "" } };
			return viewTargets.text;
		};
		viewReader.current = read;
		return () => { if (viewReader.current === read) viewReader.current = null; };
	});
	const unavailableViewKey = unavailableOccurrence ? pluginQuestionOccurrenceKey(unavailableOccurrence) : "";
	useLayoutEffect(() => { viewReader?.changed?.(); }, [viewReader, mode, expanded, revealPending, readingThinking, unavailableViewKey]);

	// The plan marginalia's flank width (owner, plan-placement round): from
	// the DOCK container's right edge to the block's right edge — the bare
	// diagram's canvas. Tracked LIVE by a ResizeObserver on the block
	// (owner, resize round): every geometry change — window resize, sidebar
	// toggle, scrollbar appearance, the box's own rewrap — reports the real
	// width instantly, so the fade floor never lags behind reality (the old
	// render-time measurement went stale during drag-resizes and the mount
	// decision popped late).
	const [blockW, setBlockW] = useState(0);
	// The root font size: the dock's rem geometry in px.
	const [rem, setRem] = useState(16);
	const [dockPadding, setDockPadding] = useState<number>();
	const blockWRef = useRef(0);
	// A landscape touch screen's dock is the wide one (the fork's 60rem two-pane dock); re-read on every geometry change.
	const [wideDock, setWideDock] = useState(false);
	// Part A of the same round (the resize mute): any block size change
	// stamps this — the fold machine ignores scroll events for a beat after,
	// because a resize/rewrap re-clamps scrollTop and emits PHANTOM scroll
	// events mid-transient (the box flickered to the bar and back).
	// Width changes stamp HERE (column resizes); height growth stamps at
	// the OFFER (see offer below) — the spacer growing is the phantom-scroll
	// source, not the field stretching. SHRINKS never stamp anywhere: the
	// fold's own morph shrinks the block and gives back the reserve, and
	// stamping that self-mutes the at-bottom re-expand — the box got stuck
	// collapsed (resize round).
	const geometryAtRef = useRef(0);
	useIsoLayoutEffect(() => {
		const block = blockRef.current, dock = dockRef.current;
		if (!block || !dock) return;
		const measure = () => {
			setWideDock(isWideDock());
			setRem(rootRem(block.ownerDocument));
			// Use the same padding the container query picked for the shell.
			const { paddingLeft, paddingRight } = getComputedStyle(dock);
			const padding = parseFloat(paddingLeft) + parseFloat(paddingRight);
			setDockPadding(Number.isFinite(padding) ? padding : undefined);
			const next = Math.round(block.offsetWidth);
			if (Math.abs(next - blockWRef.current) > 1) {
				blockWRef.current = next;
				setBlockW(next);
				geometryAtRef.current = Date.now();
			}
		};
		measure();
		const ro = new ResizeObserver(measure);
		ro.observe(block);
		// Padding can change the content box even if the outer width doesn't.
		ro.observe(dock);
		return () => ro.disconnect();
	}, []);

	// Native questions solve their own layout; a plugin editor can instead
	// offer one content-width hint. Neither path takes typing state as an input.
	const { appearance } = useAppearance();
	const adaptive = appearance.adaptiveQuestions && !!pending && !pluginQuestion && !unreadablePlugin;
	const { snapshot: plugins } = usePlugins();
	const questionSource = pluginQuestion && pluginDraft ? pluginQuestion : undefined;
	const problemSource = !questionSource && !unreadablePlugin && !pending ? pluginPractice?.snapshot : undefined;
	const questionRegistration = questionSource && plugins.questionRenderers?.find(entry => entry.pluginId === questionSource.pluginId && entry.renderer.id === questionSource.typeId && entry.renderer.supportedContractVersions.includes(questionSource.contractVersion));
	const problemRegistration = problemSource && plugins.problemRenderers?.find(entry => entry.pluginId === problemSource.pluginId && entry.renderer.id === problemSource.typeId && entry.renderer.supportedContractVersions.includes(problemSource.contractVersion));
	const pluginOccurrence = questionSource?.occurrence ?? (problemSource ? pluginPractice?.occurrence : undefined);
	const pluginWidthKey = pluginOccurrence ? pluginQuestionOccurrenceKey(pluginOccurrence) : undefined;
	// Reject the previous offer during render, even before its editor cleanup.
	// The registration object also identifies the live frontend activation.
	const widthOwner = useMemo(() => ({}), [chatId, mode, pluginWidthKey, questionRegistration, problemRegistration]);
	const [pluginWidth, setPluginWidth] = useState<{ owner: object; width: number } | null>(null);
	const reportPluginWidth = useCallback((width: number | undefined) => {
		setPluginWidth(previous => width === undefined
			? (previous?.owner === widthOwner ? null : previous)
			: { owner: widthOwner, width });
	}, [widthOwner]);
	const widthPreference = { adapt: appearance.adaptiveQuestions, report: reportPluginWidth };
	// Cap optional widening. A compact dock already fills the available
	// block, and its real padding determines the solver's content width.
	const containerMax = dockContainerMax(blockW, rem, appearance.transcriptMaxWidth);
	const fontKey = layoutFontKey(appearance);
	const geometry = questionCardGeometry(rem, dockPadding);
	const DOCK_W = wideDock ? Math.max(60 * rem, geometry.container) : geometry.container;
	const layoutRequest = useMemo(
		() => (adaptive && blockW > 0
			? { available: Math.max(containerMax - geometry.chrome, 0), base: geometry.base, floor: geometry.floor, key: fontKey }
			: null),
		[adaptive, blockW, containerMax, fontKey, geometry.chrome, geometry.base, geometry.floor],
	);
	const [questionLayout, setQuestionLayout] = useState<QuestionLayout | null>(null);
	const nativeW = adaptive && questionLayout ? questionLayout.width + geometry.chrome : 0;
	const pluginAvailableForWidth = questionSource ? pluginAvailable : problemSource && pluginPractice?.available;
	// Both plugin docks inset the plugin content with px-4, inside the outer
	// dock's own gutters and card borders. Cap extra widening, not the base.
	const pluginW = widthPreference.adapt && pluginAvailableForWidth && pluginWidth?.owner === widthOwner
		? Math.min(containerMax, pluginWidth.width + geometry.chrome + 2 * rem) : 0;
	const preferredW = Math.max(nativeW, pluginW);
	const adaptedW = expanded && !revealPending && preferredW > DOCK_W ? preferredW : null;
	const dockW = Math.min(adaptedW ?? DOCK_W, blockW || Infinity);
	const flankW = Math.round(blockW / 2 - dockW / 2 - 2 * MARGIN_GAP);
	const widthMorphRef = useRef<ReturnType<typeof createDockWidthMorph> | null>(null);
	if (!widthMorphRef.current) widthMorphRef.current = createDockWidthMorph();
	useIsoLayoutEffect(() => () => widthMorphRef.current?.dispose(), []);

	// While a question or problem owns the dock, its reserve only grows.
	// On exit the composer can give back the extra space, but not below
	// the viewport's current lower edge: that would clamp scrollTop up.
	const reserveRef = useRef(0);
	const previousOwner = useRef(ownsDock);
	const measuringExit = useRef(false);
	useIsoLayoutEffect(() => {
		measuringExit.current = previousOwner.current && !ownsDock;
		previousOwner.current = ownsDock;
	}, [ownsDock]);
	const offer = useCallback((blockH: number) => {
		const next = blockH + GRADIENT_H;
		const prev = reserveRef.current;
		if (next <= prev + 0.5 && pendingRef.current) return;
		const scroll = measuringExit.current && next < prev ? scrollRef.current : null;
		const exitFloor = scroll && scroll.scrollTop > 0 ? Math.ceil(scroll.scrollTop + scroll.clientHeight) : undefined;
		measuringExit.current = false;
		// Stamp growth at the source, including child-only field resizes, so
		// stick-to-bottom's catch-up is not mistaken for the learner leaving.
		if (shouldStampGeometryMute(next, prev, pendingRef.current)) geometryAtRef.current = Date.now();
		reserveRef.current = next;
		onReserve(next, exitFloor);
	}, [onReserve, scrollRef]);

	// The overlay must not paint over the scroller's scrollbar (owner, scroll
	// round 2): the scroller reserves symmetric gutters (scrollbar-gutter:
	// stable both-edges). Inset both sides of the dock by that same width
	// to center it alongside the transcript, including on classic platforms.
	// Budget the whole solid dock, leaving only its question area flexible.
	// The hook measures natural, visible content before the morph/reserve
	// effect below. Short windows scroll the reading/question/answer body;
	// the stats/model toolbar remains outside that overflow viewport.
	const [sbInset, setSbInset] = useState(0);
	const reportScrollbarInset = useCallback((inset: number) => {
		setSbInset(inset);
	}, []);
	const stateKey = dockStateKey(mode, ownsDock, expanded, wordingOnly && expanded);
	const heightMorphRef = useRef<ReturnType<typeof createDockMorph> | null>(null);
	if (!heightMorphRef.current) heightMorphRef.current = createDockMorph();
	const retargetOpening = useCallback(() => heightMorphRef.current?.retarget(stateKey), [stateKey]);
	useIsoLayoutEffect(() => () => heightMorphRef.current?.dispose(), []);
	// Mid-width-morph block heights are not settled; the morph's finish
	// offers the natural height instead (measureBlock below).
	const offerSettled = useCallback((blockH: number) => {
		if (!widthMorphRef.current?.animating()) offer(blockH);
	}, [offer]);
	useDockHeight({
		scrollRef, blockRef, viewportRef, bodyRef, shellRef, contentRef,
		// The two-column row replaces the question scroll area as the
		// height-variable region: reconnect the observers when it swaps.
		expanded, enabled: ownsDock, mode: `${mode}:${questionLayout?.kind ?? "default"}`, onScrollbarInset: reportScrollbarInset, onHeight: offerSettled,
		onLayout: retargetOpening,
	});

	// GROWTH MUTE (owner round, 2026-10-05 — the generation churn): during a
	// live turn the transcript content grows and stick-to-bottom chases it;
	// the transient distance-from-bottom used to read as the learner
	// leaving, folding the dock open↔bar ("disappear and appear again").
	// A ResizeObserver on the scroller's content stamps the SAME mute the
	// dock's own resizes use — growth frames can never fold. Shrinks stamp
	// nothing (the fold's own morph shrinks the reserve; muting that would
	// self-mute the at-bottom re-expand).
	const growthAtRef = useRef(0);
	useEffect(() => {
		const el = scrollRef.current;
		const content = el?.firstElementChild as HTMLElement | null | undefined;
		if (!el || !content) return;
		// The observer's first call reports the height as it stands. Reading it here instead would lay the page out twice.
		let prevH: number | null = null;
		const ro = new ResizeObserver(() => {
			const h = content.getBoundingClientRect().height;
			if (prevH !== null && h > prevH + 0.5) growthAtRef.current = Date.now();
			prevH = Math.max(prevH ?? 0, h);
		});
		ro.observe(content);
		return () => ro.disconnect();
	}, [scrollRef]);

	// Wheel over the dock must still scroll the transcript (owner, scroll
	// round 2): the overlay is a SIBLING of the scroller, so the browser's
	// native scroll chaining stops at the overlay (the old in-flow dock
	// chained for free). Internal scrollers — the question area, textarea
	// overflow, the model menus — keep native scrolling, including their
	// own edge chaining; only when nothing under the cursor can take the
	// delta do we forward it to the transcript.
	useEffect(() => {
		const root = blockRef.current;
		const el = scrollRef.current;
		if (!root || !el) return;
		const onWheel = (e: WheelEvent) => forwardDockWheel(e, root, el);
		root.addEventListener("wheel", onWheel, { passive: false });
		return () => root.removeEventListener("wheel", onWheel);
	}, [scrollRef]);

	// Explicit expand (bar click): the smooth scroll to the bottom takes
	// hundreds of ms, during which the position is still legitimately inside
	// the collapse zone — the machine would instantly re-collapse the dock
	// (open → snap shut → reopen at the bottom, the flicker). Suppress the
	// collapse branch until the reveal scroll settles or is interrupted.
	// (Flicker round, 2026-09-26: extracted — the probe arrival at the
	// bottom is the SAME motion class and needs the same cover; the owner's
	// phrasing: the arrival's open and its scroll-to-bottom "should be the
	// same kind of motion".)
	const expandIntentRef = useRef(false);
	const intentTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
	const suppressFoldDuringReveal = () => {
		expandIntentRef.current = true;
		clearTimeout(intentTimerRef.current);
		intentTimerRef.current = setTimeout(() => {
			expandIntentRef.current = false;
		}, 2000);
		return Promise.resolve(scrollToBottom()).finally(() => {
			clearTimeout(intentTimerRef.current);
			expandIntentRef.current = false;
		});
	};
	const expandAndReveal = () => {
		userCollapsedRef.current = false;
		setRevealed(true); // the teach-check invitation was accepted (W5)
		setExpanded(true);
		void suppressFoldDuringReveal();
	};
	const expandPractice = () => {
		userCollapsedRef.current = false;
		setExpanded(true);
		void suppressFoldDuringReveal();
	};
	const collapseByUser = () => {
		userCollapsedRef.current = true;
		setExpanded(false);
	};
	const expandAndRevealRef = useRef(expandAndReveal);
	expandAndRevealRef.current = expandAndReveal;
	// ENTER OPENS THE WAITING CHECK (owner, keyboard round 2026-10-06):
	// while a question waits with the dock CLOSED — behind its reveal
	// invitation or collapsed by scroll — Enter is never dead. Any live
	// dictation FINISHES FIRST (the flush lands in the reading-thinking
	// field, its live claim — the nothing-gets-lost law), then the check
	// opens. The reading-thinking field opens from inside.
	useEnterSubmits(() => {
		void finishDictation().then(() => {
			expandAndRevealRef.current();
		}, () => {});
	}, blockRef, { rank: "open", modified: true, enabled: (!!pending || !!pluginQuestion || unreadablePlugin) && !expanded });

	useEffect(() => {
		const el = scrollRef.current;
		if (!el) return;
		const onScroll = () => {
			if (!pendingRef.current) return;
			// Resize mute (owner, resize round): a geometry change re-clamps
			// scrollTop and the browser emits the clamp as a scroll event —
			// reading the transient position folded the box to the bar for a
			// flicker. Real scrolling resumes after the brief mute window.
			if (Date.now() - geometryAtRef.current < 400) return;
			// Growth mute (owner round, 2026-10-05): the transcript growing
			// under a live turn is not the learner leaving.
			if (Date.now() - growthAtRef.current < 400) return;
			const d = el.scrollHeight - el.clientHeight - el.scrollTop;
			if (expandedRef.current) {
				// INTENT-GATED FOLD (owner ruling, 2026-10-05): distance alone
				// folded on stick-to-bottom's catch-up transients; a real fold
				// needs the distance AND stick-to-bottom agreeing the learner
				// left the bottom.
				if (d > COLLAPSE_DIST && !expandIntentRef.current && !atBottomRef.current) setExpanded(false);
			} else if (d < EXPAND_DIST) {
				if (userCollapsedRef.current) return; // folded by the learner's swipe: it stays folded until they open it
				// Teach checks stay collapsed until the learner opens them (W5): the
				// at-bottom auto-expand would pop the form over the teaching.
				if (requiresRevealRef.current && !revealedRef.current) return;
				setExpanded(true);
				void scrollToBottom();
			}
		};
		el.addEventListener("scroll", onScroll, { passive: true });
		return () => el.removeEventListener("scroll", onScroll);
	}, [scrollRef, scrollToBottom]);

	// The settled block height (gradient excluded), offered to the spacer.
	// Only ever called with NATURAL heights — never the animated mid-morph
	// value (the iso effect's getAnimations guard wraps every call).
	const measureBlock = () => {
		const b = blockRef.current;
		if (b) offer(b.getBoundingClientRect().height);
	};

	// The opening variant of a session appears instantly — the fade/rise is
	// reserved for mid-session transitions.
	const initialModeRef = useRef(mode);

	// Height morph: animate the shell from its previous height to its new one
	// whenever the variant (chat ↔ question ↔ collapsed bar) changes. Typing
	// growth keeps the same stateKey and is NOT animated.
	// The fold's CONTENT fade (owner round, 2026-10-05): the shell height
	// morphs, but the bar↔form content used to hard-swap. A WAAPI fade/rise
	// on the toggle — no remount, so the question form's state survives.
	const prevExpandedForFadeRef = useRef(expanded);
	useIsoLayoutEffect(() => {
		if (prevExpandedForFadeRef.current === expanded) return;
		prevExpandedForFadeRef.current = expanded;
		if (!lessMotion()) contentRef.current?.animate(
			[{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "translateY(0)" }],
			{ duration: 160, easing: "cubic-bezier(0.2, 0, 0, 1)" },
		);
	}, [expanded]);
	// The height-morph key (components/dock-state-key.ts): the expanded
	// term (the fold) belongs to EVERY docked variant — question AND
	// practice (owner fix, 2026-10-06). Typing growth keeps the key and
	// never animates; the fold/unfold morphs like teaching always has.

	useIsoLayoutEffect(() => {
		const el = shellRef.current;
		if (!el) return;
		// The private controller owns only this shell's height animation. Late
		// child layout can retarget an opening over its remaining original time;
		// closing and ordinary typing retain their existing behavior.
		heightMorphRef.current?.layout(el, stateKey, ownsDock && expanded, measureBlock);
	});
	// The width morph (adaptive question layout): AFTER the height morph has
	// measured its natural target at the final width; same duration/easing.
	useIsoLayoutEffect(() => {
		const el = dockRef.current;
		if (el) widthMorphRef.current?.layout(el, adaptedW ?? DOCK_W, measureBlock);
	});

	return (
		<div className="lh-chat-dock-overlay pointer-events-none absolute bottom-0" style={{ "--lh-dock-scrollbar-inset": `${sbInset}px` } as CSSProperties}>
			<div className="h-24 bg-gradient-to-t from-background via-background/85 to-transparent" />
			<div ref={blockRef} data-dock-block="" className="relative bg-background pb-[calc(1.25rem+var(--lh-safe-bottom))]">
				<div ref={dockRef} data-dock-width={adaptedW ?? undefined} className={DOCK} style={adaptedW ? { maxWidth: adaptedW } : undefined}>
					<div ref={viewportRef} data-dock-viewport="" className="pointer-events-auto">
					<div ref={bodyRef}>
					{setupCta}
					{reconciliation === "failed" && <div role="alert" className="mb-2 rounded-2xl border bg-card px-4 py-3 text-sm">Could not sync the saved session. <Button type="button" variant="ghost" onClick={onRetrySync}>Retry syncing</Button></div>}
					{/* The queued-steer indicator (owner spec 2026-10-03): quiet
					    one-liners above the shell - right-aligned to where its corner
					    rounding starts, truncated, no background, no container. A
					    line dies when its card lands (visibleQueuedSteers). */}
					<QueuedSteersBody steers={queuedSteers} />
					{/* The reading-thinking field (owner 2026-10-03): mounted while a
					    teach-phase check waits — the same cue that collapses it. It
					    claims dictated speech until the learner reveals the check
					    (the dock reclaims then). Rides the check answer on submit. */}
					{/* Once the question is open there is one field, "Your thinking" (owner, 2026-12-23): this one is only hidden, so
					    what was written in it is kept and still goes along. */}
					{(pending || pluginQuestion) && requiresReveal && (
						<div className={expanded ? "hidden" : undefined}>
						<ReadingThinkingField
							inputRef={readingInputRef}
							value={readingThinking}
							revision={readingThinkingRevision}
							onChange={onReadingThinking}
							onEscape={dictationCancel}
							onOpen={
								!expanded
									? () => {
											void finishDictation().then(() => {
												expandAndRevealRef.current();
											}, () => {});
										}
									: undefined
							}
							claim={revealPending}
						/>
						</div>
					)}
					<div ref={shellRef} data-attachment-composer="" data-dock-box="" className="pointer-events-auto overflow-hidden rounded-2xl border bg-card shadow-lg">
						{(held || pending || practice) && <DockHandle expanded={expanded} onCollapse={collapseByUser} onExpand={pending ? expandAndReveal : expandPractice} />}
						{preparationStatus}
						{/* Include descendant margins (notably practice thinking's
						    bottom margin) in the natural content measurement. */}
						<div
							ref={contentRef}
							key={mode}
							className={mode === initialModeRef.current ? "flow-root" : "flow-root dock-variant"}
						>
							<BoxTurn />
							{held ? (
								<QuestionResult held={held} expanded={expanded} onExpand={expandPractice} onContinue={onContinue ?? (() => {})} />
							) : pluginQuestion && pluginDraft ? (
								<PluginQuestionDockContent viewReader={customViewReader} widthPreference={widthPreference} registration={questionRegistration} snapshot={pluginQuestion} chatId={chatId} draft={pluginDraft} expanded={expanded} reveal={revealPending} onExpand={expandAndReveal} ready={pluginReady} available={pluginAvailable} reconciliation={reconciliation} readingRef={readingInputRef} onMicAvailable={onPluginMicAvailable} send={onPluginSend} dismiss={onPluginDismiss} prepareSubmission={onPreparePluginQuestion} />
							) : unreadablePlugin ? (
								<div className="px-4 py-3">
									{reconciliation === "syncing" && <p role="status" className="text-sm text-muted-foreground">Preparing question…</p>}
									{reconciliation === "ready" && <><p role="status" className="text-sm text-muted-foreground">Question unavailable</p><Button type="button" variant="ghost" disabled={!pluginReady} onClick={() => { void finishDictation().then(onPluginDismiss, () => {}); }}>Dismiss question</Button></>}
								</div>
							) : pending ? (
								<QuestionDock
									viewReader={nativeViewReader}
									toolName={pending.tool as "quiz" | "probe" | "ask_user_question" | "explain" | "recall"}
									toolCallId={pending.toolCallId}
									messageId={pending.messageId}
									wordingOnly={wordingOnly}
									input={pending.input as never}
									expanded={expanded}
									reveal={revealPending}
									phase={phase}
									onExpand={expandAndReveal}
									onSubmit={onSubmitAnswer}
									onPrepareSubmission={onPrepareBuiltin}
									imageDraft={answerImageDraft}
									hasPendingInput={onBuiltinPendingInput}
									preparing={preparing}
									initialDraft={initialQuestionDraft}
									onSaveDraft={onSaveQuestionDraft}
									workingRef={workingRef}
									onEscape={dictationCancel}
									dictationClaim={!revealPending}
									compactionRunning={compactionRunning}
									sketchAvailable={sketchAvailable}
									layoutRequest={layoutRequest}
									onLayout={setQuestionLayout}
									chatId={chatId}
									mic={dictationSlot}
								/>
							) : pluginPractice ? (
								<PluginProblemDockContent {...pluginPractice} viewReader={customViewReader} widthPreference={widthPreference} registration={problemRegistration} expanded={expanded} onExpand={() => { setExpanded(true); void suppressFoldDuringReveal(); }} />
							) : practice ? (
								<PracticeDock
									viewReader={practiceViewReader}
									problemCallId={practice.toolCallId}
									messageId={practice.messageId}
									wordingOnly={wordingOnly}
									input={practice.input as { statement: string; code?: string }}
									expanded={expanded}
									onExpand={expandPractice}
									onSubmit={onSubmitThinking}
									chatId={chatId}
									keptSketch={keptSketch}
									onPrepareSubmission={onPrepareThinking}
									hasPendingInput={pendingThinkingInput}
									preparing={preparing}
									onEscape={dictationCancel}
									compactionRunning={compactionRunning}
									sketchAvailable={sketchAvailable}
									sketchPending={sketchPending}
									reply={workReply}
									partsDone={partsDone}
									onPage={onProblemPage}
									onDiscard={onDiscardProblem}
									onSwap={onSwapProblem}
									mic={dictationSlot}
								/>
							) : (
								composer
							)}
						</div>
						{/* The shell's bottom edge under a folded question or problem, and under a plugin's problem: an open one has
						    its own row with the + and the microphone (owner, 2026-12-23). */}
						{((pending || practice) && (!expanded || (!pending && pluginPractice))) && (
							<div className={wordingOnly ? "hidden" : "px-1.5 pb-1.5"}>
								<ComposerEdge chatId={chatId} mic={dictationSlot} leading={<AttachImagesButton />} />
							</div>
						)}
					</div>
					</div>
					</div>
					{/* The stats row: beneath the composer/question shell, not
					    flush to the screen bottom — static height, outside the
					    morphing shell so it never joins a height animation. */}
					<StatsBar
						portalHostRef={statsPortalHostRef}
						hidden={!statsShown}
						turns={turns}
						contextTokens={contextTokens}
						cliContextWindow={cliContextWindow}
						pricing={pricing}
						chatId={chatId}
						onModelChange={onModelChange}
					/>
					{/* The scroll-down disc (moved here from the Conversation,
					    owner refinement round 2026-09-24): anchored to the BLOCK's
					    top edge — above the composer shell AND the stats row, in
					    the gradient's transparent band — so it never overlaps
					    any dock element. Because the anchor is the block itself
					    (not the scroller's bottom), it rides every height change
					    LIVE: typing growth, a pending question expanding the
					    band, the 180ms fold morph. pointer-events-auto: the
					    overlay is none by default. The isAtBottom/scrollToBottom
					    context still reaches it — DockOverlay is a Conversation
					    child. */}
					<ConversationScrollButton className="pointer-events-auto bottom-full mb-2" />
				</div>
				{/* The plan marginalia (owner, plan-placement round): the bare
				    diagram in the band's right flank — boundaless, meet-fitted, part
				    of the lesson's page rather than a floating widget. Mounted only
				    while a question owns the band (its reserved height is the canvas);
				    folding the dock fades + blurs it out of existence, so reading
				    the transcript in full wipes the margin clean. Click → popup.
				    Width (owner, resize round): the box shrinks continuously with
				    the flank; below MARGIN_MIN_W it FADES (never pops away — no
				    mid-question unmount), and widening past the floor fades it
				    back in. Stop its left edge at right-4 when the flank runs
				    out, so the button and its hidden SVG probe stay in the log. */}
				{(pending || pluginQuestion) && plan && (
					<Hint label="Open the full plan" side="bottom">
<button
						type="button"
						data-testid="plan-marginalia"
						onClick={onOpenPlan}
						style={{ left: `min(50% + ${dockW / 2 + MARGIN_GAP}px, 100% - var(--spacing) * 4)` }}
						className={`absolute bottom-5 right-4 top-0 cursor-pointer transition-[filter,opacity] duration-300 ease-out ${
							expanded && flankW >= MARGIN_MIN_W
								? "pointer-events-auto opacity-100 blur-0"
								: "pointer-events-none opacity-0 blur-md"
						}`}
					>
						{plan}
					</button>
</Hint>
				)}
			</div>
		</div>
	);
}
