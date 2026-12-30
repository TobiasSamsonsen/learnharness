"use client";

import type { ProblemSwap } from "@/components/problem-swap";
import type { HintControl } from "@/components/use-hints";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { askComputerToCheck } from "@/components/companion-check";
import { useCompanion } from "@/components/companion-provider";
import { CodeAnswerField } from "@/components/code-answer-field";
import { isDictationActive } from "@/components/dictation";
import { Leave } from "@/components/motion/leave";
import { comeIn, slideFrom, useOnChange } from "@/components/motion/slide";
import { InkPreview } from "@/components/workspace/ink-preview";
import { ProblemPanel, loadPanelOpen, savePanelOpen } from "@/components/workspace/problem-panel";
import { FigureLockContext, FigureStageContext } from "@/components/figures/figure-stage";
import { PhonePage } from "@/components/workspace/phone-page";
import { ReplyCard, ReplyTab, SureButtons, type SureMark, type WorkReply } from "@/components/workspace/reply-card";
import { WorkLines, type WorkLinesHandle } from "@/components/workspace/work-lines";
import { ProblemParts, partsLabel, type PartsView } from "@/components/workspace/problem-parts";
import { loadSurface, saveSurface, useDeviceLayout } from "@/components/workspace/use-device-layout";
import { SketchCanvas, type SketchTool } from "@/components/sketch/sketch-canvas";
import { LassoLayer } from "@/components/sketch/lasso-layer";
import { toWorld, type ViewApi } from "@/components/sketch/view-transform";
import { ZoomIndicator } from "@/components/sketch/zoom-indicator";
import { loadTone, saveTone, SHEET_COLOR, type SheetTone } from "@/components/sketch/sketch-sheet";
import { loadBackground, loadPaperSize, nextBackground, PAPER_SIZES, saveBackground, savePaperSize, type SketchBackground } from "@/components/sketch/sketch-background";
import { NativePaper } from "@/components/sketch/native-paper";
import { SketchToolbar, usePenDown, type SketchPanel } from "@/components/sketch/sketch-toolbar";
import { limitShare, sketchStatus, submitBlockReason } from "@/components/sketch/sketch-status";
import { useNativeInk } from "@/components/sketch/use-native-ink";
import { loadEraser, loadPen, loadToolbar, saveEraser, savePen, saveToolbar, SKETCH_COLORS, SKETCH_WIDTHS, type EraserSettings, type PenSettings, type ToolbarPrefs } from "@/components/sketch/pen-settings";
import { afterHydrate, applyOp, hasNewInk, pagePayload, readInk, readKept, revertOp, sendPage, thawInk, useInk, useInkSaveFailed, useKept, writeInk, type InkOp, type InkState } from "@/components/sketch/ink-memory";
import { cn } from "@/lib/utils";
import { boundsOf, pasteCopies, restyleStroke, SketchPayloadError, sketchStrokeCut, titleShowsDate, transformStroke, translation, type Affine, type SketchPayload, type SketchStroke } from "@/src/core";
import { useInteractionLayer } from "../interaction-layers";

/**
 * The sketch view (Android plan M1): a full-screen plain canvas opened
 * from the practice dock or a text-mode question. The question or problem
 * stands in a panel that hides behind a tab (workspace/problem-panel.tsx); the learner submits from here, and the dock's
 * own text (typed or dictated — the dock keeps its dictation claim) rides
 * along with the sketch.
 *
 * Keys (owner, M1): Ctrl/⌘+Enter submits, Esc closes (cancels dictation
 * first), Ctrl/⌘+Z undoes, Ctrl/⌘+Shift+Z redoes, plain Enter does
 * nothing; M13f adds E (eraser), 1-5 (ink colour) and G (paper); M16 adds [ and ] (pen width). The listener sits at the window's CAPTURE phase and claims
 * those keys, so the dock's Enter-submits-anywhere and the page's Esc
 * chain (problem dismissal) never see them while the view is open.
 *
 * One top bar holds every control (M16, owner: a resting palm hits nothing at the bottom edge): sketch-toolbar.tsx.
 */

/** What makes the sketch view a PROBLEM PAGE (owner, 2026-12-22): a typing page and a sketch page that never mix (one button
 *  switches; one check sends both), checks that keep the page open, and the tutor's answer on it. Without it the view is the plain sketch it always was (quiz thinking, lecture notes). */
export interface SketchWork {
	text: string;
	onText: (text: string) => void;
	/** Send the page: the typed lines and, when there is new ink, the sketch. Resolves to whether the server took it. */
	onSend: (mark: SureMark, sketch?: SketchPayload, onAccepted?: () => void) => Promise<boolean>;
	/** The tutor's answer to the newest submission; null = nothing sent yet. */
	reply: WorkReply | null;
	/** The problem's parts, when it has any: one page serves them all (owner, 2026-12-22, F7). */
	parts?: PartsView;
	/** The model reads images; else the page is for typing only. */
	canDraw: boolean;
	/** Whether it does is not known yet. */
	drawPending?: boolean;
	/** The typed work is written in a code editor, or can be. */
	code?: { on: boolean; language: string; toggle: () => void };
	/** Ask how sure the learner is before sending (practice); a lesson answer just goes. */
	askSure: boolean;
	sendLabel: string;
	/** Choose or take a picture; pasted and dropped pictures. */
	onImage?: () => void;
	onPhoto?: () => void;
	onPasteImages?: React.ClipboardEventHandler<HTMLElement>;
	onDropImages?: (files: File[]) => void;
	/** The pictures waiting to go with the work. */
	attachments?: React.ReactNode;
	/** The same pictures in a tray outside the page, whichever surface is up; then nothing stands on the page. */
	tray?: React.ReactNode;
	hasAttachments?: boolean;
	/** Under the statement: the page of an old exam with the figure a task needs. */
	figure?: React.ReactNode;
	/** Nobody reads the page until it is handed in (an exam): the page says nothing about a tutor. */
	alone?: boolean;
	/** Something the dock has to say about the last send. */
	note?: string | null;
}

export interface SketchViewProps {
	work?: SketchWork;
	/** The box's eyebrow — "Problem" or "Question". */
	label: string;
	/** The statement (markdown + LaTeX). */
	statement: string;
	/** The message and call the wording belongs to: its text can be marked and asked about. */
	passage?: { messageId: string; callId: string };
	/** The teaching text the question came with, offered folded in the problem panel (workspace/problem-panel.tsx). */
	lessonText?: string;
	/** The question's or problem's tool-call id: unsent ink is kept per key. */
	inkKey: string;
	/** The sketch is ready; the caller finishes dictation and sends, and
	 *  resolves to whether the server accepted it. A problem page sends through `work` instead. */
	onSubmit?: (sketch: SketchPayload, confidenceIndex?: number, onAccepted?: () => void) => Promise<boolean>;
	onClose: () => void;
	/** Cancel a live dictation run (the page's Esc behaviour). */
	onCancelDictation?: () => void;
	/** Submitting is blocked (compaction running). */
	disabled?: boolean;
	/** The kept page's earlier strokes are still being fetched ("failed":
	 *  they could not be — new ink then goes alone). */
	keptStatus?: "ready" | "loading" | "failed";
	/** A multiple-choice question's answer controls (M3), shown in the
	 *  floating box under the statement. */
	choices?: React.ReactNode;
	/** Why the dock would refuse this submit (a pick or confidence is
	 *  missing) — disables Submit and shows as its hint. */
	blocked?: string;
	/** A quiz answer is being given (owner, 2026-10-28): Submit then expands in place into the confidence buttons, and the
	 *  one pressed is handed to `onSubmit` as an index into CONFIDENCE_STOPS. */
	confidenceLevels?: boolean;
	/** The Hint button\'s controller (owner, 2026-11-17 — use-hints.ts), owned by the dock so a hint taken in either place shows in both.
	 *  Absent where the question or problem offers no hint. */
	hint?: HintControl;
	/** The Steer button, in the More menu (owner, 2026-11-18): set the question aside and write to the tutor. Absent where it cannot be steered. */
	onSteer?: () => void;
	/** Ask to discard the problem, in the More menu; the host confirms first. */
	onDiscard?: () => void;
	/** Set this problem aside for a shorter one, or for a quick check that the learner knows it (docs/student-tools.md 2). */
	onSwap?: (to: ProblemSwap) => void;
	/** A lecture note (owner plan, 2026-11-19): the canvas is the note's, nothing is submitted, new strokes get their id and segment
	 *  from `stamp`, and the title and date show instead of the problem box. */
	note?: { title: string; date: string; stamp: (stroke: SketchStroke) => void; /** Beside the title (a button), and over the canvas (a panel). */ extra?: React.ReactNode; panel?: React.ReactNode };
}

const NO_SELECTION: ReadonlySet<SketchStroke> = new Set();

/** What the lasso copied (kept for the session, across sketches: copy here, paste in another lecture). */
let lassoClipboard: readonly SketchStroke[] = [];

/** A text field the key belongs to (the sketch shortcuts are single letters and digits). */
function isEditable(target: EventTarget | null): boolean {
	const el = target as HTMLElement | null;
	return !!el && (el.isContentEditable === true || el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT");
}

function focusVisible(el: HTMLElement): boolean {
	try {
		return el.matches(":focus-visible");
	} catch {
		return false; // a selector engine without the pseudo (linkedom)
	}
}

export function SketchView({
	label,
	statement,
	passage,
	lessonText,
	inkKey,
	onSubmit,
	onClose,
	onCancelDictation,
	disabled = false,
	keptStatus = "ready",
	choices,
	blocked,
	confidenceLevels = false,
	hint,
	onSteer,
	onDiscard,
	onSwap,
	note,
	work,
}: SketchViewProps) {
	const layout = useDeviceLayout();
	const companion = useCompanion();
	// a connected tablet in Sketch: every page starts with the pen, whichever side was used last
	const penFirst = companion.tablet && companion.mode === "sketch";
	const start = () => (penFirst ? "pen" : loadSurface(layout));
	const [surface, setSurfaceState] = useState<"pen" | "type">(() => (!work ? "pen" : work.canDraw ? start() : "type"));
	const typing = work !== undefined && surface === "type";
	// Whether the model reads images is known a moment after the page opens: until the learner picks a surface, theirs is used
	// as soon as it can be (a tablet must open on the pen).
	const picked = useRef(false);
	const canDraw = work?.canDraw ?? true;
	// A connected tablet does the drawing (owner, 2026-12-22, G4): the computer's page is the typed one. When it goes, the page
	// stays as it is and Sketch is back in the bar (H7).
	const hadTablet = useRef(false);
	useEffect(() => {
		if (!work) return;
		if (companion.hasTablet) {
			hadTablet.current = true;
			setSurfaceState("type");
		} else if (!picked.current && !hadTablet.current) setSurfaceState(canDraw ? start() : "type");
	}, [canDraw, layout, companion.hasTablet, penFirst]);
	const { offer } = companion;
	useEffect(() => (work && canDraw && companion.hasTablet ? offer(inkKey) : undefined), [work !== undefined, canDraw, companion.hasTablet, offer, inkKey]);
	// Sketch or Lesson pressed while this page is open on the tablet. An exam's page has no lesson behind it: it turns to typing.
	useOnChange(companion.press, () => {
		if (!work || !companion.tablet || (penFirst ? !canDraw : !work.alone)) return;
		picked.current = true;
		setPanel(null);
		setSurfaceState(penFirst ? "pen" : "type");
	});
	const setSurface = (next: "pen" | "type") => {
		picked.current = true;
		setPanel(null);
		setError(null);
		setSurfaceState(next);
		if (!penFirst) saveSurface(next); // Type on a tablet in Sketch is for this problem only
	};
	const linesRef = useRef<WorkLinesHandle | null>(null);
	// The panel: always open on a new problem, else as it was left. On a phone it lies over the page, and working tucks it away.
	const beside = layout !== "phone";
	const [fresh] = useState(() => !work || (work.text.trim() === "" && readInk(inkKey).strokes.length === 0 && !readKept(inkKey)?.strokes.length && work.reply === null));
	const [panelOpen, setPanelOpen] = useState(() => fresh || (beside && loadPanelOpen()));
	const showPanel = (open: boolean) => {
		setPanelOpen(open);
		if (beside) savePanelOpen(open);
	};
	const tuck = () => {
		if (!beside) setPanelOpen(false);
	};
	/** The typed lines: they move along with the panel, and come in anew with the next part. */
	const typedRef = useRef<HTMLDivElement>(null);
	useOnChange(panelOpen && beside, (open) => slideFrom(typedRef.current, open ? "translate(-23rem, 3.5rem)" : "translate(23rem, -3.5rem)"));
	// The next part's question comes into view when the tutor has accepted one.
	const activePart = work?.parts?.active ?? null;
	useOnChange(activePart, () => comeIn(typedRef.current));
	const firstPart = useRef(activePart);
	const shownPart = useRef(activePart);
	useEffect(() => {
		if (activePart !== shownPart.current && activePart !== null) setPanelOpen(true);
		shownPart.current = activePart;
	}, [activePart]);
	const parts = work?.parts ? <ProblemParts {...work.parts} /> : undefined;
	// The tutor's answer opens by itself when a check goes out; after that it is only ever made small.
	const [replyOpen, setReplyOpen] = useState(true);
	const replyBusy = work?.reply?.busy ?? false;
	useEffect(() => {
		if (replyBusy) setReplyOpen(true);
	}, [replyBusy]);
	const ink = useInk(inkKey);
	const kept = useKept(inkKey);
	const [tool, setTool] = useState<SketchTool>("pen");
	// The lasso's selection, by stroke identity: a stroke the page replaced (an undo, a move) simply falls out of it.
	const [selection, setSelection] = useState<ReadonlySet<SketchStroke>>(NO_SELECTION);
	const webViewApi = useRef<ViewApi | null>(null);
	const [pasteReady, setPasteReady] = useState(() => lassoClipboard.length > 0);
	const [pen, setPenState] = useState<PenSettings>(loadPen);
	const setPen = (next: PenSettings) => {
		setPenState(next);
		savePen(next);
		setTool("pen");
	};
	const [tone, setToneState] = useState<SheetTone>(loadTone);
	const toggleTone = () => {
		const next = tone === "dark" ? "light" : "dark";
		setToneState(next);
		saveTone(next);
	};
	// Clear asks first (owner, M13): it is one tap from the toolbar and removes everything drawn since the last submit
	const [confirmClear, setConfirmClear] = useState(false);
	const [background, setBackgroundState] = useState<SketchBackground>(loadBackground);
	const [paperSize, setPaperSizeState] = useState(loadPaperSize);
	const setPaperSize = (next: number) => {
	setPaperSizeState(next);
	savePaperSize(next);
	};
	const cycleBackground = () => {
		const next = nextBackground(background);
		setBackgroundState(next);
		saveBackground(next);
	};
	const [eraser, setEraserState] = useState<EraserSettings>(loadEraser);
	const setEraser = (next: EraserSettings) => {
		setEraserState(next);
		saveEraser(next);
		setTool("eraser");
	};
	const [error, setError] = useState<string | null>(null);
	/** The reason a press on a waiting Submit was ignored, shown while it still holds. */
	const [noted, setNoted] = useState<string | null>(null);
	const [prefs, setPrefsState] = useState<ToolbarPrefs>(loadToolbar);
	const setPrefs = (next: ToolbarPrefs) => {
		setPrefsState(next);
		saveToolbar(next);
	};
	const [panel, setPanel] = useState<SketchPanel>(null);
		const drawing = usePenDown();
	// the options panel belongs to its tool: another tool (the E key, say) takes it away
	useEffect(() => setPanel((p) => ((p === "pen" || p === "eraser") && p !== tool ? null : p)), [tool]);
	const canvasRef = useRef<HTMLDivElement | null>(null);
	// While the lasso holds a selection the canvas (or the native layer) is handed the rest of the ink; the lasso draws the selection itself.
	const lassoOn = tool === "lasso";
	const shown = useMemo(() => (selection.size === 0 ? ink.strokes : ink.strokes.filter((s) => !selection.has(s))), [ink.strokes, selection]);
	const nativeTool = tool === "lasso" ? "pen" : tool;
	useEffect(() => {
		if (!lassoOn && selection.size > 0) setSelection(NO_SELECTION);
	}, [lassoOn, selection]);
	// Sent (dimmed) ink can be lassoed too: selecting leaves it where it is (hidden here, drawn by the lasso); the first EDIT thaws it into the
	// working page, as the eraser's first touch does, and the edit lands on the thawed copies.
	const keptAll = ink.thawed === undefined ? kept?.strokes : undefined;
	const keptSelectable = keptStatus === "ready" ? keptAll : undefined;
	const keptDisplay = useMemo(() => (keptAll && selection.size > 0 ? keptAll.filter((s) => !selection.has(s)) : keptAll), [keptAll, selection]);
	const lassoStrokes = useMemo(() => (keptSelectable ? [...ink.strokes, ...keptSelectable] : ink.strokes), [ink.strokes, keptSelectable]);
	useEffect(() => {
		// an undo (or anything else) took the selected strokes away: nothing is selected any more
		if (selection.size > 0 && !ink.strokes.some((s) => selection.has(s)) && !keptAll?.some((s) => selection.has(s))) setSelection(NO_SELECTION);
	}, [selection, ink.strokes, keptAll]);
	const setInk = (next: InkState) => {
	setPanel(null);
	writeInk(inkKey, next);
		setError(null);
		setNoted(null);
	};

	/** Record an operation: it joins the history and clears redo. */
	const record = (state: InkState, strokes: InkState["strokes"], op: InkOp) =>
		setInk({ ...state, strokes, undo: [...state.undo, op], redo: [] });
	const undoNow = () => {
		const state = readInk(inkKey);
		// Ink restored from a reload has no history: undo takes the newest stroke.
		const fromStack = state.undo[state.undo.length - 1];
		const newest = state.strokes[state.strokes.length - 1];
		const op: InkOp | undefined = fromStack ?? (newest && newest.fresh !== false ? { kind: "add", stroke: newest } : undefined);
		if (!op) return;
		setInk({ ...state, strokes: revertOp(state.strokes, op), undo: fromStack ? state.undo.slice(0, -1) : [], redo: [...state.redo, op] });
	};
	const redoNow = () => {
		const state = readInk(inkKey);
		const op = state.redo[state.redo.length - 1];
		if (!op) return;
		setInk({ ...state, strokes: applyOp(state.strokes, op), undo: [...state.undo, op], redo: state.redo.slice(0, -1) });
	};
	const addStrokeNow = (stroke: InkState["strokes"][number]) => {
	const state = readInk(inkKey);
	record(state, [...state.strokes, stroke], { kind: "add", stroke });
	};
	const clearNow = () => {
		const state = readInk(inkKey);
		if (state.strokes.length > 0) record(state, [], { kind: "clear", removed: state.strokes });
	};
	/** The pixel eraser: every stroke the path touched becomes its surviving pieces (one undo step). */
	const cutNow = (path: number[], radius: number) => {
		let state = readInk(inkKey);
		// sent ink the eraser reaches is thawed into the working page first, then cut like the rest
		if (kept && state.thawed === undefined && keptStatus === "ready" && kept.strokes.some((s) => sketchStrokeCut(s, path, radius))) {
			state = thawInk(state, kept);
		}
		const changes: Extract<InkOp, { kind: "cut" }>["changes"] = [];
		state.strokes.forEach((stroke, index) => {
			const pieces = sketchStrokeCut(stroke, path, radius);
			if (pieces) changes.push({ index, stroke, pieces });
		});
		if (changes.length === 0) return;
		const op: InkOp = { kind: "cut", changes };
		record(state, applyOp(state.strokes, op), op);
	};
	/** The stroke eraser: whole strokes go. `indices` count the working strokes first and, while the sent page is still locked, the
	 *  sent (dimmed) strokes after them, in the kept page's order. The first touch of sent ink thaws it into the working page (as the
	 *  pixel eraser does), where its copies sit right after the unsent strokes: an index past them is the same number there. */
	const eraseNow = (indices: number[]) => {
		let state = readInk(inkKey);
		if (kept && state.thawed === undefined && keptStatus === "ready" && indices.some((i) => i >= state.strokes.length)) state = thawInk(state, kept);
		const removed = [...indices].sort((a, b) => a - b).flatMap((index) => (state.strokes[index] ? [{ index, stroke: state.strokes[index]! }] : []));
		if (removed.length === 0) return;
		record(state, applyOp(state.strokes, { kind: "erase", removed }), { kind: "erase", removed });
	};
	// Every edit reads the page first, so each waits until the stored page has been read: a stroke drawn in the first moments
	// is applied on top of the stored ink, never on an empty page that would then be saved over it.
	const undo = () => afterHydrate(inkKey, undoNow);
	const redo = () => afterHydrate(inkKey, redoNow);
	const addStroke = (stroke: InkState["strokes"][number]) =>
		afterHydrate(inkKey, () => {
			setSelection(NO_SELECTION);
			tuck(); // writing puts the problem away (on the shell, once its first stroke is reported)
			note?.stamp(stroke); // in place: the native layer recognises the stroke it reported by its identity
			addStrokeNow(stroke);
		});
	const clear = () => afterHydrate(inkKey, clearNow);
	const cut = (path: number[], radius: number) => afterHydrate(inkKey, () => cutNow(path, radius));
	const erase = (indices: number[]) => afterHydrate(inkKey, () => eraseNow(indices));
	// The Android shell's native ink layer, when the setting is on (owner, M10): it draws under the transparent page
	const native = useNativeInk({ inkKey, wrapperRef: canvasRef, strokes: shown, kept: keptDisplay, tool: nativeTool, pen, tone, eraser, onStroke: addStroke, onErase: erase, onCut: cut });
	/** The lasso's actions. Each is ONE operation in the history (undo takes it back) on the working strokes. */
	const viewApi = (): ViewApi | null => (native.active ? { get: () => native.viewRef.current, set: native.setView, subscribe: native.onView } : webViewApi.current);
	/** The page with the selection in it: working strokes by index, and sent ones as their thawed copies (thawing the page now, once). */
	const gatherSelection = (): { state: InkState; indexes: number[] } => {
		let state = readInk(inkKey);
		const working = state.strokes.flatMap((s, i) => (selection.has(s) ? [i] : []));
		const keptHit = keptSelectable ? keptSelectable.flatMap((s, k) => (selection.has(s) ? [k] : [])) : [];
		if (keptHit.length === 0 || !kept || state.thawed !== undefined) return { state, indexes: working };
		const base = state.strokes.length;
		state = thawInk(state, kept); // the copies sit right after the unsent strokes, in the kept page's order
		return { state, indexes: [...working, ...keptHit.map((k) => base + k)] };
	};
	const changeSelection = (make: (s: SketchStroke) => SketchStroke) =>
		afterHydrate(inkKey, () => {
			const { state, indexes } = gatherSelection();
			const changes = indexes.map((index) => ({ index, before: state.strokes[index]!, after: make(state.strokes[index]!) }));
			if (changes.length === 0) return;
			const op: InkOp = { kind: "transform", changes };
			record(state, applyOp(state.strokes, op), op);
			setSelection(new Set(changes.map((c) => c.after)));
		});
	const transformSelection = (m: Affine) => changeSelection((s) => transformStroke(s, m));
	const restyleSelection = (style: { color?: string; size?: number }) => changeSelection((s) => restyleStroke(s, style));
	const deleteSelection = () =>
		afterHydrate(inkKey, () => {
			const { state, indexes } = gatherSelection();
			const removed = indexes.map((index) => ({ index, stroke: state.strokes[index]! }));
			if (removed.length === 0) return;
			record(state, applyOp(state.strokes, { kind: "erase", removed }), { kind: "erase", removed });
			setSelection(NO_SELECTION);
		});
	const copySelection = () => {
		const picked = [...readInk(inkKey).strokes.filter((s) => selection.has(s)), ...(keptSelectable ?? []).filter((s) => selection.has(s))];
		if (picked.length === 0) return;
		lassoClipboard = picked;
		setPasteReady(true);
	};
	const pasteClipboard = () =>
		afterHydrate(inkKey, () => {
			if (lassoClipboard.length === 0) return;
			// the copy lands in the middle of what the learner is looking at
			const box = boundsOf(lassoClipboard);
			const api = viewApi();
			const size = canvasRef.current?.getBoundingClientRect();
			let dx = 24, dy = 24;
			if (box && api && size) {
				const c = toWorld(api.get(), size.width / 2, size.height / 2);
				dx = c.x - (box.x0 + box.x1) / 2;
				dy = c.y - (box.y0 + box.y1) / 2;
			}
			const added = pasteCopies(lassoClipboard, dx, dy);
			if (note) for (const s of added) note.stamp(s); // pasted ink is new ink: it joins the open segment of a lecture note
			const state = readInk(inkKey);
			const op: InkOp = { kind: "paste", added };
			record(state, applyOp(state.strokes, op), op);
			setSelection(new Set(added));
		});
	/** Why Submit waits right now, for the callbacks above its computation. */
	const submitBlockRef = useRef<string | null>(null);
	// Submit has been pressed on a quiz answer: the confidence buttons stand in for it until one is pressed
	const [asking, setAsking] = useState(false);
	/** The problem page's send: the typed lines, and the ink when there is new ink. The page stays open. */
	/** The computer has taken this tablet's check over; its strokes leave the page when it has sent them. */
	const [handedOver, setHandedOver] = useState(false);
	useEffect(() => {
		if (replyBusy) setHandedOver(false); // it has gone out
	}, [replyBusy]);
	useEffect(() => {
		if (!handedOver) return;
		const t = setTimeout(() => setHandedOver(false), 10_000); // it could not send: Check works again
		return () => clearTimeout(t);
	}, [handedOver]);
	const sendWork = async (mark: SureMark) => {
		if (!work) return;
		setAsking(false);
		tuck();
		if (companion.tablet && work.canDraw) {
			if (work.text.trim() !== "" || work.hasAttachments) companion.say("Only what is on the tablet was sent, because you typed or added a picture here.");
			else {
				setHandedOver(true);
				if (await askComputerToCheck(inkKey, { ...mark, ...(activePart ? { part: activePart } : {}) })) return;
				setHandedOver(false);
				companion.say("Your computer has another page open, so only the drawing was sent.");
			}
		}
		const state = readInk(inkKey);
		if (!hasNewInk(state) || !work.canDraw) {
			void work.onSend(mark);
			return;
		}
		try {
			const payload = pagePayload(kept, state.strokes, native.active ? "android-ink" : "web-canvas", state.thawed !== undefined);
			void sendPage(inkKey, payload, state.strokes, (accepted) => work.onSend(mark, payload, accepted));
		} catch (err) {
			if (!(err instanceof SketchPayloadError)) throw err;
			setError(err.message);
		}
	};
	const submit = (confidenceIndex?: number) => {
		if (work) {
			if (submitBlockRef.current !== null) {
				setNoted(submitBlockRef.current);
				return;
			}
			if (work.askSure) setAsking(true);
			else sendWork({});
			return;
		}
		const state = readInk(inkKey);
		const unsent = state.strokes;
		if (disabled || blocked || keptStatus === "loading" || !hasNewInk(state)) return;
		if (confidenceLevels && confidenceIndex === undefined) {
			setAsking(true);
			return;
		}
		if (!onSubmit) return;
		let payload: SketchPayload;
		try {
			payload = pagePayload(kept, unsent, native.active ? "android-ink" : "web-canvas", state.thawed !== undefined);
		} catch (err) {
			if (err instanceof SketchPayloadError) {
				setError(err.message);
				return;
			}
			throw err;
		}
		// The ink folds into the kept page only once the server has the
		// sketch (a 409/500/400 keeps it for a retry); anything drawn since
		// stays unsent.
		void sendPage(inkKey, payload, unsent, (accepted) => onSubmit(payload, confidenceIndex, accepted));
	};

	// PC shortcuts (M13f): E toggles the eraser, 1-5 pick the ink, G changes the paper
	const toggleEraser = () => setTool(tool === "eraser" ? "pen" : "eraser");
	const stepWidth = (dir: 1 | -1) => {
		const i = SKETCH_WIDTHS.findIndex((w) => w.value === pen.size);
		const next = SKETCH_WIDTHS[Math.min(SKETCH_WIDTHS.length - 1, Math.max(0, i + dir))];
		if (next) setPen({ ...pen, size: next.value });
	};
	const pickColor = (i: number) => {
		const c = SKETCH_COLORS[i];
		if (c) setPen({ ...pen, color: c.value });
	};
	const handlers = useRef({ typing, undo, redo, submit, onClose, onCancelDictation, toggleEraser, pickColor, stepWidth, cycleBackground, confirmOpen: confirmClear, cancelConfirm: () => setConfirmClear(false), panelOpen: panel !== null, closePanel: () => setPanel(null), asking: work !== undefined && asking, stopAsking: () => setAsking(false), selectionOpen: selection.size > 0, clearSelection: () => setSelection(NO_SELECTION), lasso: lassoOn, selectLasso: () => setTool("lasso"), copy: copySelection, paste: pasteClipboard, del: deleteSelection });
	handlers.current = { typing, undo, redo, submit, onClose, onCancelDictation, toggleEraser, pickColor, stepWidth, cycleBackground, confirmOpen: confirmClear, cancelConfirm: () => setConfirmClear(false), panelOpen: panel !== null, closePanel: () => setPanel(null), asking: work !== undefined && asking, stopAsking: () => setAsking(false), selectionOpen: selection.size > 0, clearSelection: () => setSelection(NO_SELECTION), lasso: lassoOn, selectLasso: () => setTool("lasso"), copy: copySelection, paste: pasteClipboard, del: deleteSelection };
	// drawing on, or the answer changing under the page, puts Submit back
	const strokeCount = ink.strokes.length;
	const workText = work?.text;
	// (strokes that arrive while typing come from another device: they do not take the question away)
	const ownStrokes = typing ? -1 : strokeCount;
	useEffect(() => setAsking(false), [ownStrokes, blocked, disabled, confidenceLevels, workText]);
	// one card under the bar at a time
	useEffect(() => { if (asking) setPanel(null); }, [asking]);
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			const mod = e.metaKey || e.ctrlKey;
			const h = handlers.current;
			if (e.key === "Escape") {
				return; // the view layer owns Esc (below), with the Android back: confirm, panel, dictation, then close
			} else if (e.key === "Enter" && !mod && isEditable(e.target)) {
				return; // a typed line: Enter is the next line
			} else if (e.key === "Enter") {
				// A KEYBOARD-focused button activates natively (a pointer-clicked
				// one doesn't: plain Enter does nothing in the sketch view).
				const t = e.target as HTMLElement | null;
				if (!mod && t?.tagName === "BUTTON" && focusVisible(t)) return;
				if (mod) h.submit();
			} else if (h.typing) {
				return; // the drawing keys belong to the sketch page
			} else if (mod && e.key.toLowerCase() === "z" && !isEditable(e.target)) {
				if (e.shiftKey) h.redo();
				else h.undo();
			} else if (h.lasso && !isEditable(e.target) && ((mod && (e.key.toLowerCase() === "c" || e.key.toLowerCase() === "v")) || (!mod && (e.key === "Delete" || e.key === "Backspace") && h.selectionOpen))) {
				// the lasso's own keys: copy, paste, delete the selection (a field keeps its own copy and paste)
				if (e.key === "Delete" || e.key === "Backspace") h.del();
				else if (e.key.toLowerCase() === "c") h.copy();
				else h.paste();
			} else if (!mod && !e.altKey && !e.shiftKey && /^[egEGlL1-5[\]]$/.test(e.key) && !isEditable(e.target)) {
				const k = e.key.toLowerCase();
				if (k === "l") h.selectLasso();
				else if (k === "[") h.stepWidth(-1);
				else if (k === "]") h.stepWidth(1);
				else if (k === "e") h.toggleEraser();
				else if (k === "g") h.cycleBackground();
				else h.pickColor(Number(k) - 1);
			} else {
				return; // every other key keeps its app-wide meaning (⌘D dictation, …)
			}
			e.preventDefault();
			e.stopPropagation();
		};
		window.addEventListener("keydown", onKey, true);
		return () => window.removeEventListener("keydown", onKey, true);
	}, []);
	// Esc and the Android back are one cascade on one view layer: the open confirm, then the open panel, then a live
	// dictation (cancelled, like Esc), and only then the view itself.
	const viewRootRef = useRef<HTMLDivElement>(null);
	useInteractionLayer({
		kind: "view", enabled: true, coversPage: true, rootRef: viewRootRef,
		onClose: () => {
			const h = handlers.current;
			if (h.confirmOpen) { h.cancelConfirm(); return "handled-without-close"; }
			if (h.selectionOpen) { h.clearSelection(); return "handled-without-close"; }
			if (h.panelOpen) { h.closePanel(); return "handled-without-close"; }
			if (h.asking) { h.stopAsking(); return "handled-without-close"; }
			if (isDictationActive() && h.onCancelDictation) { h.onCancelDictation(); return "handled-without-close"; }
			h.onClose();
			return "closed";
		},
	});

	// These scan every stroke (every point, for the share), and the view renders on every commit and every toolbar change:
	// they are worked out again only when the ink or the kept page is another one.
	const keptShown = ink.thawed === undefined ? kept?.strokes : undefined;
	const saveFailed = useInkSaveFailed(inkKey);
	// a lecture note has no stroke or point limit to warn about: it is saved in segments, not submitted as one page
	const share = useMemo(() => (note ? 0 : limitShare(ink.strokes, keptShown)), [ink.strokes, keptShown, note]);
	const empty = useMemo(() => !hasNewInk(ink), [ink]);
	const canUndo = useMemo(() => ink.undo.length > 0 || ink.strokes.some((s) => s.fresh !== false), [ink]);
	/** "Fix it" and "Keep going": the answer makes room for the page, and a typed line is ready to change. */
	const fixLine = (line: number | null) => {
		setReplyOpen(false);
		if (!typing) return;
		if (line !== null) linesRef.current?.focusLine(line);
		else linesRef.current?.focusEnd();
	};
	/** The typed work: numbered lines, or a code editor. */
	const typedWork = (autoFocus: boolean) => work && (work.code?.on
		? <div className="rounded-2xl bg-container px-2 pt-2"><CodeAnswerField value={work.text} onChange={work.onText} onSubmit={() => submit()} language={work.code.language} disabled={disabled} autoFocus={autoFocus} /></div>
		: <WorkLines handleRef={linesRef} value={work.text} onChange={work.onText} sent={work.reply?.sent ?? null} marks={work.reply?.marks ?? null} disabled={disabled} autoFocus={autoFocus} onSubmit={() => submit()} />);
	if (typeof document === "undefined") return null;
	const submitBlock = work
		? (handedOver ? "Your computer is sending your work." : null) ?? submitBlockReason({ empty: empty && work.text.trim() === "" && !work.hasAttachments, disabled, blocked, keptStatus: empty ? "ready" : keptStatus }) ?? (work.reply?.busy ? "The tutor is reading your work." : null)
		: submitBlockReason({ empty, disabled, blocked, keptStatus });
	submitBlockRef.current = submitBlock;
	const tabletDrawing = typing && (companion.hasTablet || hadTablet.current) && (ink.strokes.length > 0 || (keptShown?.length ?? 0) > 0);
	const status = sketchStatus({
		error: error ?? work?.note ?? null,
		note: noted !== null && noted === submitBlock ? noted : null,
		nativeFallback: native.fallback,
		disabled,
		keptStatus,
		blocked,
		share,
		saveFailed,
		inNote: note !== undefined,
	});
	return createPortal(
		// figures are enlarged on this page, and keep their slider while it is being worked on
		<FigureStageContext.Provider value={viewRootRef}>
		<FigureLockContext.Provider value={true}>
		<div
			ref={viewRootRef}
			data-testid="sketch-view"
			data-ink-scope=""
			data-surface={work ? surface : undefined}
			role="dialog"
			aria-label={work ? label : "Sketch"}
			onDragOver={work?.onDropImages ? (e) => e.preventDefault() : undefined}
			onDrop={work?.onDropImages ? (e) => {
				const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith("image/"));
				if (files.length === 0) return;
				e.preventDefault();
				e.stopPropagation();
				work.onDropImages!(files);
				if (work.attachments) setSurface("type"); // on the typing page (D18): show where it went
			} : undefined}
			onPaste={work?.onPasteImages ? (e) => {
				work.onPasteImages!(e);
				if (e.defaultPrevented && work.attachments) setSurface("type");
			} : undefined}
			className={cn(
				"lh-no-drag fixed inset-0 z-50 flex flex-col pb-[var(--lh-safe-bottom)] pl-[var(--lh-safe-left)] pr-[var(--lh-safe-right)] pt-[var(--lh-safe-top)]",
				// native ink draws UNDER the page: the page must let it through (the safe-area strips below keep the edges opaque)
				native.active ? "bg-transparent" : "bg-background",
			)}
			style={{ "--lh-paper": SHEET_COLOR[tone] } as CSSProperties}
		>
			{native.active && (
				<>
					<div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[var(--lh-safe-top)] bg-background" />
					<div aria-hidden className="pointer-events-none absolute inset-y-0 left-0 w-[var(--lh-safe-left)] bg-background" />
					<div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 w-[var(--lh-safe-right)] bg-background" />
					<div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-[var(--lh-safe-bottom)] bg-background" />
				</>
			)}
			{work && layout === "phone" && typing && (
				<PhonePage
					// the next part unfolds the problem again
					key={activePart ?? "problem"}
					label={partsLabel(label, work.parts)}
					statement={statement}
					parts={parts ?? work.figure}
					lessonText={lessonText}
					passage={passage}
					startOpen={fresh || activePart !== firstPart.current}
					hint={hint}
					onClose={onClose}
					onSketch={work.canDraw ? () => setSurface("pen") : undefined}
					onTablet={work.canDraw && companion.hasTablet}
					tray={work.tray}
					drawing={tabletDrawing ? <InkPreview row strokes={ink.strokes} sent={keptShown} tone={tone} /> : undefined}
					drawPending={work.drawPending && !work.canDraw}
					onPhoto={work.onPhoto}
					onImage={work.onImage}
					code={work.code}
					onSteer={onSteer}
					onDiscard={onDiscard}
					onSwap={onSwap}
					sendLabel={work.sendLabel}
					onSend={() => submit()}
					sendBlock={submitBlock}
					dock={asking
						? <div className="rounded-t-xxl bg-container px-5 pt-5 pb-6"><SureButtons onPick={sendWork} /></div>
						: work.reply && replyOpen ? <ReplyCard reply={work.reply} showLines={work.code?.on} onCollapse={() => setReplyOpen(false)} onFix={fixLine} className="rounded-b-none" /> : undefined}
					tab={work.reply && !replyOpen ? <ReplyTab reply={work.reply} onOpen={() => setReplyOpen(true)} /> : undefined}
				>
					<div ref={typedRef}>{typedWork(false)}</div>
					{work.attachments}
					{status && <p role={status.kind === "error" ? "alert" : "status"} className={cn("px-1 pt-2 text-sm", status.kind === "error" ? "text-destructive" : "text-muted-foreground")}>{status.text}</p>}
				</PhonePage>
			)}
			{!(typing && layout === "phone") && (
			<SketchToolbar
				work={work && {
					surface,
					onSurface: setSurface,
					canDraw: work.canDraw,
					onTablet: work.canDraw && companion.hasTablet,
					onImage: work.onImage,
					onPhoto: work.onPhoto,
					drawPending: work.drawPending,
					code: work.code,
					sendLabel: work.sendLabel,
					otherPage: typing ? !empty : work.text.trim() !== "" || (work.hasAttachments === true && !work.tray),
					sure: <SureButtons onPick={sendWork} />,
				}}
				tool={tool}
				pen={pen}
				eraser={eraser}
				background={background}
				paperSize={paperSize}
				tone={tone}
				canUndo={canUndo}
				canRedo={ink.redo.length > 0}
				canClear={!empty}
				submitBlock={submitBlock}
				asking={asking}
				status={status}
				prefs={prefs}
				panel={panel}
				drawing={drawing}
				onPanel={setPanel}
				onPrefs={setPrefs}
				onTool={setTool}
				onPen={setPen}
				onEraser={setEraser}
				onBackground={(next) => {
					setBackgroundState(next);
					saveBackground(next);
				}}
				onToggleTone={toggleTone}
				onPaperSize={setPaperSize}
				onClose={onClose}
				onUndo={undo}
				onRedo={redo}
				onClear={() => setConfirmClear(true)}
				onSubmit={() => submit()}
				onSubmitBlocked={(reason) => {
					setNoted(reason);
					if (choices && blocked) setPanelOpen(true); // the options were put away and one is still to be picked
				}}
				onConfidence={(index) => submit(index)}
				hint={hint}
				onSteer={onSteer}
				onDiscard={onDiscard}
				onSwap={onSwap}
				noteMode={note !== undefined}
			/>
			)}
			{/* The whole page is canvas; the problem waits behind a tab at its left edge, or stands beside it
			    (owner, 2026-12-22; components/workspace/problem-panel.tsx). */}
			<div className="relative flex min-h-0 flex-1">
				{!note && (
					<ProblemPanel
						label={label}
						tab={partsLabel(label, work?.parts)}
						statement={statement}
						passage={passage}
						lessonText={lessonText}
						open={panelOpen}
						beside={beside}
						paper={SHEET_COLOR[tone]}
						onOpen={showPanel}
						hints={hint?.lines}
						answered={choices !== undefined && !blocked}
					>
						{choices ?? parts ?? work?.figure}
					</ProblemPanel>
				)}
				{typing && layout !== "phone" && (
					<div
						data-ink-hole=""
						data-testid="typed-page"
						// a click on the empty page goes on writing
						onClick={(e) => { if (e.target === e.currentTarget) { tuck(); linesRef.current?.focusEnd(); } }}
						className={cn("lh-dotted-page absolute inset-0 z-10 flex flex-col overflow-y-auto", panelOpen && beside ? "pt-[5.25rem] pl-[23rem]" : "pt-[8.75rem]",
							// where the answer stands at the bottom, the last lines can be scrolled clear of it
							work?.reply && replyOpen && !asking && (panelOpen && beside ? "max-[1199px]:pb-[45vh]" : "max-[899px]:pb-[45vh]"))}
					>
						<div ref={typedRef} className="w-full max-w-3xl flex-1 px-6 pb-8 sm:pl-10" onFocusCapture={tuck}>
							{typedWork(layout === "computer")}
							{work!.attachments}
							{layout === "computer" && !work!.hasAttachments && work!.onDropImages && <p className="mt-5 pl-12 text-sm text-muted-foreground">Paste or drop images, like screenshots of handwritten work. {work!.alone ? "They are graded with your answer." : "They are sent to the tutor with your answer."}</p>}
						</div>
					</div>
				)}
				{((work?.reply && !asking) || tabletDrawing) && !(layout === "phone" && typing) && (
					// beside the lines where there is room for both; else at the bottom, so it never covers the lines it marks (2026-12-23)
					<div className={cn("pointer-events-none absolute top-[4.75rem] right-3 bottom-3 z-20 flex w-[min(24rem,calc(100%-1.5rem))] flex-col gap-3",
						panelOpen && beside ? "max-[1199px]:top-auto max-[1199px]:max-h-[45%]" : "max-[899px]:top-auto max-[899px]:max-h-[45%]")}>
						<Leave>{work?.reply && !asking && replyOpen && (
							<div data-motion="unroll" className="flex min-h-0 flex-col data-leaving:absolute data-leaving:inset-x-0 data-leaving:top-0 data-leaving:max-h-full">
								<ReplyCard reply={work.reply} showLines={!typing || work.code?.on} onCollapse={() => setReplyOpen(false)} onFix={fixLine} className="min-h-0" />
							</div>
						)}</Leave>
						{work?.reply && !asking && !replyOpen && <ReplyTab reply={work.reply} onOpen={() => setReplyOpen(true)} />}
						{tabletDrawing && <><span aria-hidden className="min-h-0 flex-1" /><InkPreview strokes={ink.strokes} sent={keptShown} tone={tone} /></>}
					</div>
				)}
			<div
				ref={canvasRef}
				className={cn("relative min-h-0 min-w-0 flex-1", !native.active && "bg-white")}
				// the web canvas knows the pen is down at once; the shell reports a stroke when it ends
				onPointerDownCapture={!note && !typing ? (e) => { if (!(e.target as Element).closest("[data-ink-hole]")) tuck(); } : undefined}
			>
				{native.active ? (
					<>
						<NativePaper kind={background} tone={tone} size={PAPER_SIZES[paperSize] ?? 1} viewRef={native.viewRef} onView={native.onView} />
						<div ref={native.surfaceRef} data-testid="sketch-native-surface" style={{ touchAction: "none" }} className="absolute inset-0" />
						<ZoomIndicator zoomPct={native.zoomPct} />
					</>
				) : (
					<SketchCanvas strokes={shown} viewApiRef={webViewApi} kept={keptDisplay} tool={nativeTool} brush={pen} eraser={eraser} background={background} tone={tone} paperSize={paperSize} onStroke={addStroke} onErase={erase} onCut={cut} onTwoFingerTap={undo} />
				)}
{lassoOn && (
					<LassoLayer
						strokes={lassoStrokes}
						selected={selection}
						onSelect={setSelection}
						onTransform={transformSelection}
						onRestyle={restyleSelection}
						onDelete={deleteSelection}
						onCopy={copySelection}
						onPaste={pasteClipboard}
						canPaste={pasteReady}
						tone={tone}
						viewApi={viewApi}
					/>
				)}
{empty && ink.strokes.length === 0 && !keptShown?.length && (
					<p aria-hidden data-testid="sketch-empty-hint" className="pointer-events-none absolute inset-x-0 bottom-[20%] text-center text-sm text-muted-foreground">
						Write or draw here
					</p>
				)}
				{note ? (
					<>
						{/* the toolbar floats over the middle of the top edge: a narrow screen puts this row under it, a wide one stops short of it */}
						<div className="pointer-events-none absolute top-[4.5rem] left-3 flex max-w-[calc(100%-1.5rem)] items-center gap-2 text-xs text-muted-foreground min-[900px]:top-2 min-[900px]:max-w-[calc(50%-13rem)]">
							<p data-testid="note-title" className="truncate">
								{titleShowsDate(note) ? note.title : `${note.title} · ${note.date}`}
							</p>
							{note.extra && (
								<span data-ink-hole="" className="pointer-events-auto shrink-0">
									{note.extra}
								</span>
							)}
						</div>
						{note.panel}
					</>
				) : (
					null
				)}
				<Leave>{confirmClear && (
					// a touch hole (data-ink-hole): the native layer must not draw under it
					<div data-motion="fade" data-ink-hole="" data-testid="sketch-clear-dialog" role="alertdialog" aria-modal="true" aria-labelledby="sketch-clear-title" className="absolute inset-0 z-20 grid place-items-center bg-black/40 p-4">
						<div data-lh-dialog="" className="w-full max-w-sm p-5 text-foreground">
							<h2 id="sketch-clear-title" className="text-sm font-semibold">
								Clear the whole sketch?
							</h2>
							<p className="mt-1 text-sm text-muted-foreground">Everything you have drawn since your last submit is removed. Ink you already sent stays. You can undo this.</p>
							<div className="mt-4 flex justify-end gap-2">
								<Button type="button" variant="ghost" data-testid="sketch-clear-cancel" autoFocus onClick={() => setConfirmClear(false)}>
									Cancel
								</Button>
								<Button
									type="button"
									variant="destructive"
									data-testid="sketch-clear-confirm"
									onClick={() => {
										setConfirmClear(false);
										clear();
									}}
								>
									Clear
								</Button>
							</div>
						</div>
					</div>
				)}</Leave>
			</div>
			</div>
			{!(typing && layout === "phone") && work?.tray}
		</div>
		</FigureLockContext.Provider>
		</FigureStageContext.Provider>,
		document.body,
	);
}
