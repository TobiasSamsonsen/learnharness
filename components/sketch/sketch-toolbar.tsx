"use client";

import type { ProblemSwap } from "@/components/problem-swap";
import { useEffect, useRef, useState } from "react";
import { CameraIcon, ChevronDownIcon, ChevronUpIcon, CodeIcon, EllipsisIcon, EraserIcon, FastForwardIcon, ImagePlusIcon, LassoSelectIcon, KeyboardIcon, LightbulbIcon, MessageSquareIcon, MoonIcon, PenLineIcon, Redo2Icon, ScissorsIcon, SunIcon, Trash2Icon, Undo2Icon, XIcon } from "lucide-react";
import { CompanionIcon, CompanionPanel, companionState } from "@/components/companion-status";
import { TabletModeSwitch } from "@/components/companion-mode";
import { useCompanion } from "@/components/companion-provider";
import { ConfidenceButtons } from "@/components/confidence-buttons";
import { DictateButton } from "@/components/dictate-button";
import { Leave } from "@/components/motion/leave";
import { useGrowOrigin } from "@/components/ui/grow-origin";
import { usePalmGuard } from "@/components/sketch/palm-guard";
import { SketchHintCard } from "@/components/sketch/sketch-hint-card";
import type { HintControl } from "@/components/use-hints";
import { PAPER_SIZES, paperSpacing, SKETCH_BACKGROUNDS, type SketchBackground } from "@/components/sketch/sketch-background";
import type { SketchTool } from "@/components/sketch/sketch-canvas";
import { displayInk, type SheetTone } from "@/components/sketch/sketch-sheet";
import type { SketchStatus } from "@/components/sketch/sketch-status";
import { SKETCH_COLORS, SKETCH_ERASER_SIZES, SKETCH_WIDTHS, type EraserSettings, type PenSettings, type ToolbarPrefs } from "@/components/sketch/pen-settings";
import { cn } from "@/lib/utils";

/**
 * The sketch view's ONE top bar (owner, 2026-10-29, docs/android/m16-plan.md: a resting palm must hit nothing, so every
 * control lives at the top and the bottom edge is empty). It FLOATS over the canvas as a rounded pill (owner): close, undo,
 * redo, the pen and eraser, a "more" menu and Submit in a single row; tapping the active tool again opens its options
 * (colours and widths, or the eraser's mode and size) in a rounded card under the pill. The pill and the cards are touch
 * holes for the native ink layer (data-ink-hole), so a press on them never draws underneath. The bar folds to a small tab
 * (remembered), can fade while the pen is down, and ignores a palm (palm-guard.ts).
 */

export type SketchPanel = "pen" | "eraser" | "more" | "hint" | "computer" | null;

/** Where the floating bar sits: a little below the top edge, clear of the system inset. */
export const BAR_TOP = "top-[calc(0.5rem+var(--lh-safe-top))]";

/** Is a pen pressed on the screen right now (the web canvas; the Android shell's native layer does not report it yet)? */
export function usePenDown(): boolean {
	const [down, setDown] = useState(false);
	useEffect(() => {
		const on = (e: PointerEvent) => e.pointerType === "pen" && setDown(true);
		const off = (e: PointerEvent) => e.pointerType === "pen" && setDown(false);
		window.addEventListener("pointerdown", on, true);
		window.addEventListener("pointerup", off, true);
		window.addEventListener("pointercancel", off, true);
		return () => {
			window.removeEventListener("pointerdown", on, true);
			window.removeEventListener("pointerup", off, true);
			window.removeEventListener("pointercancel", off, true);
		};
	}, []);
	return down;
}

const barButton = "lh-touch relative grid size-11 max-[480px]:size-9 shrink-0 place-items-center rounded-full text-foreground transition-colors hover:bg-accent disabled:pointer-events-none disabled:opacity-40";
/** The cards under the pill: rounded, floating, as wide as a phone allows and no wider than a comfortable palette. */
const card = "pointer-events-auto absolute top-full left-1/2 mt-2 w-[min(28rem,calc(100vw-1rem))] -translate-x-1/2 rounded-[24px] bg-container p-4 shadow-2xl";

function PanelSection({ title, children }: { title: string; children: React.ReactNode }) {
	return (
		<div className="flex flex-wrap items-center gap-1">
			<span className="w-14 shrink-0 text-xs font-medium text-muted-foreground lh-label">{title}</span>
			{children}
		</div>
	);
}

export interface SketchToolbarProps {
	tool: SketchTool;
	pen: PenSettings;
	eraser: EraserSettings;
	background: SketchBackground;
	/** The paper's spacing step (an index into PAPER_SIZES). */
	paperSize: number;
	tone: SheetTone;
canUndo: boolean;
	canRedo: boolean;
	canClear: boolean;
	/** Why Submit would do nothing right now (shown instead of a silent disabled button); null when it goes through. */
	submitBlock: string | null;
	/** A quiz answer is being given: the confidence buttons stand in for Submit. */
	asking: boolean;
	status: SketchStatus | null;
	prefs: ToolbarPrefs;
	panel: SketchPanel;
	/** The pen is down (auto-hide). */
	drawing: boolean;
	onPanel: (panel: SketchPanel) => void;
	onPrefs: (next: ToolbarPrefs) => void;
	onTool: (tool: SketchTool) => void;
	onPen: (next: PenSettings) => void;
	onEraser: (next: EraserSettings) => void;
	onBackground: (next: SketchBackground) => void;
	onPaperSize: (next: number) => void;
	onToggleTone: () => void;
onClose: () => void;
	onUndo: () => void;
	onRedo: () => void;
	onClear: () => void;
	onSubmit: () => void;
	/** Submit pressed while it cannot go through: say why. */
	onSubmitBlocked: (reason: string) => void;
	onConfidence: (index: number) => void;
	/** The Hint button (owner, 2026-11-17): absent where the question or problem offers no hint. */
	hint?: HintControl;
	/** The Steer button (owner, 2026-11-18): set the question aside and write to the tutor instead; the dock opens its message box. Absent
	 *  where the question cannot be steered. It lives in the More menu because the bar has no room beside Submit. */
	onSteer?: () => void;
	/** Ask to discard the problem (the host confirms first). In the More menu, on both pages. */
	onDiscard?: () => void;
	/** Set this problem aside for a shorter one, or for a quick check that the learner knows it (docs/student-tools.md 2). */
	onSwap?: (to: ProblemSwap) => void;
	/** The problem page (2026-12-22): which of its two pages this is. The sketch page has only drawing tools, the typing page has none. */
	work?: {
		surface: "pen" | "type";
		onSurface: (surface: "pen" | "type") => void;
		canDraw: boolean;
		/** A tablet is connected (owner, 2026-12-22, G4): drawing happens there, so its Sketch | Lesson switch takes the place of Sketch. */
		onTablet?: boolean;
		onImage?: () => void;
		onPhoto?: () => void;
		/** Whether drawing is offered is not known yet: the room for its buttons is kept, so the bar does not jump. */
		drawPending?: boolean;
		/** Write the answer in a code editor. */
		code?: { on: boolean; toggle: () => void };
		sendLabel: string;
		/** There is unsent work on the page that is not showing; it goes with the check. */
		otherPage: boolean;
		/** Asked at Submit, in place of the plain confidence row. */
		sure: React.ReactNode;
	};
	/** A lecture note (2026-11-19): nothing is submitted and nothing is cleared in one go (a note is deleted from its card). */
	noteMode?: boolean;
}

export function SketchToolbar(p: SketchToolbarProps) {
	const root = useRef<HTMLDivElement | null>(null);
	const panelRef = useRef<HTMLDivElement>(null);
	useGrowOrigin(panelRef, () => root.current?.querySelector('[aria-expanded="true"]')?.getBoundingClientRect() ?? null, p.panel);
	usePalmGuard(root);
	const companion = useCompanion();
	const { panel, onPanel } = p;
	// a press outside the bar closes the open panel
	useEffect(() => {
		if (!panel) return;
		const onDown = (e: PointerEvent) => {
			if (!root.current?.contains(e.target as Node)) onPanel(null);
		};
		document.addEventListener("pointerdown", onDown, true);
		return () => document.removeEventListener("pointerdown", onDown, true);
	}, [panel, onPanel]);

	const typing = p.work?.surface === "type";
	const drawPending = typing && p.work?.drawPending === true && !p.work.canDraw;
	/** In the More menu only where the bar has no room for them. */
	const narrowOnly = "min-[481px]:hidden";
	/** The same for the tablet's Sketch | Lesson switch, which needs more room. */
	const noSwitch = "min-[761px]:hidden";
	const moreRow = "lh-touch inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-medium hover:bg-accent disabled:pointer-events-none disabled:opacity-40";
	const typedMore = p.onSteer || p.onDiscard || p.work?.code ? "" : companion.tablet ? noSwitch : p.work?.onImage || p.work?.onPhoto ? narrowOnly : null;
	const toolButton = (which: "pen" | "eraser" | "lasso") => {
		const active = p.tool === which;
		const name = which === "pen" ? "Pen" : which === "eraser" ? "Eraser" : "Lasso";
		return (
			<button
				type="button"
				data-testid={which === "pen" ? "sketch-tool-pen" : which === "eraser" ? "sketch-eraser" : "sketch-lasso"}
				aria-label={name}
				aria-pressed={active}
				aria-expanded={active && which !== "lasso" ? panel === which : undefined}
				title={active && which !== "lasso" ? `${name} options` : name}
				onClick={() => {
					if (!active) {
						p.onTool(which);
						onPanel(null);
					} else if (which !== "lasso") onPanel(panel === which ? null : which);
				}}
				className={cn(barButton, which === "lasso" && "max-[480px]:hidden", active && "bg-primary-container text-on-primary-container hover:bg-primary-container")}
			>
				{which === "pen" ? <PenLineIcon className="size-4" /> : which === "eraser" ? <EraserIcon className="size-4" /> : <LassoSelectIcon className="size-4" />}
				{which === "pen" && (
					<span
						aria-hidden
						style={{ backgroundColor: displayInk(p.pen.color, p.tone) }}
						className="absolute right-1 bottom-1 size-2 rounded-full border border-black/20"
					/>
				)}
			</button>
		);
	};

	const hidden = !typing && p.prefs.autoHide && p.drawing;
	// the layer that places the bar: it takes no touches itself, only the pill and the cards do
	const place = cn("pointer-events-none absolute right-[calc(0.5rem+var(--lh-safe-right))] left-[calc(0.5rem+var(--lh-safe-left))] z-30 flex justify-center", BAR_TOP);

	if (p.prefs.collapsed && !typing) {
		return (
			<div data-testid="sketch-toolbar" className={place}>
				<div ref={root} className="relative">
					<button
						type="button"
						data-ink-hole=""
						data-testid="sketch-toolbar-expand"
						aria-label="Show the toolbar"
						title="Show the toolbar"
						onClick={() => p.onPrefs({ ...p.prefs, collapsed: false })}
						className="lh-touch pointer-events-auto grid h-7 w-16 place-items-center rounded-full border bg-background/95 text-muted-foreground shadow-lg backdrop-blur hover:text-foreground"
					>
						<ChevronDownIcon className="size-4" />
					</button>
				</div>
			</div>
		);
	}

	return (
		<div data-testid="sketch-toolbar" className={cn(place, "transition-opacity duration-150", hidden && "opacity-0")}>
			<div ref={root} className="relative">
				<div
					data-ink-hole=""
					className={cn(
						"flex items-center gap-0.5 rounded-[32px] bg-container p-1.5 shadow-[0_6px_20px_rgb(0_0_0/0.4)]",
						hidden ? "pointer-events-none" : "pointer-events-auto",
					)}
				>
					<button type="button" data-testid="sketch-close" aria-label="Close sketch" onClick={p.onClose} className={barButton}>
						<XIcon className="size-4" />
					</button>
					{!typing && (
					<>
					<button type="button" data-testid="sketch-undo" aria-label="Undo" disabled={!p.canUndo} onClick={p.onUndo} className={cn(barButton, "max-[400px]:hidden")}>
						<Undo2Icon className="size-4" />
					</button>
					<button type="button" data-testid="sketch-redo" aria-label="Redo" disabled={!p.canRedo} onClick={p.onRedo} className={cn(barButton, "max-[480px]:hidden")}>
						<Redo2Icon className="size-4" />
					</button>
					<span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-border max-[480px]:hidden" />
					</>
					)}
					{!typing && toolButton("pen")}
					{!typing && toolButton("eraser")}
					{!typing && toolButton("lasso")}
					{/* the first inks are one tap on a wide screen; the rest stay in the pen's options */}
					{!typing && p.work && (
						<span className="hidden items-center min-[1000px]:flex">
							{SKETCH_COLORS.slice(0, 3).map((c) => {
								const on = p.tool === "pen" && p.pen.color === c.value;
								return (
									<button key={c.value} type="button" aria-label={`${c.name} ink, quick pick`} aria-pressed={on} onClick={() => { p.onPen({ ...p.pen, color: c.value }); }} className="grid h-11 w-9 place-items-center">
										<span aria-hidden style={{ backgroundColor: displayInk(c.value, p.tone) }} className={cn("size-[22px] rounded-full", on && "ring-2 ring-foreground ring-offset-[3px] ring-offset-container")} />
									</button>
								);
							})}
						</span>
					)}
					{typing && <DictateButton testid="page-mic" className={barButton} />}
					{typing && p.work?.onPhoto && (
						<button type="button" data-testid="sketch-photo" aria-label="Take a photo" title="Take a photo of your work" onClick={p.work.onPhoto} className={cn(barButton, "max-[480px]:hidden")}>
							<CameraIcon className="size-[18px]" />
						</button>
					)}
					{typing && (p.work?.onImage || drawPending) && (
						<button type="button" data-testid="sketch-image" aria-label="Add an image" title="Add an image" onClick={p.work?.onImage} className={cn(barButton, "max-[480px]:hidden", !p.work?.onImage && "invisible")}>
							<ImagePlusIcon className="size-[18px]" />
						</button>
					)}
					{(!typing || typedMore !== null) && (
					<button
						type="button"
						data-testid="sketch-more"
						aria-label="More"
						aria-expanded={panel === "more"}
						onClick={() => onPanel(panel === "more" ? null : "more")}
						className={cn(barButton, typing && typedMore, panel === "more" && "bg-accent")}
					>
						<EllipsisIcon className="size-4" />
					</button>
					)}
					{/* on a tablet that is connected to a computer (owner, 2026-12-22, G6) */}
					{companion.tablet && (
						<button
							type="button"
							data-testid="sketch-computer"
							aria-label={`Computer: ${companionState(companion).label}`}
							aria-expanded={panel === "computer"}
							onClick={() => onPanel(panel === "computer" ? null : "computer")}
							className={cn(barButton, "max-[480px]:hidden", panel === "computer" && "bg-accent")}
						>
							<CompanionIcon className="size-[18px]" />
						</button>
					)}
					{companion.tablet && !p.noteMode && <TabletModeSwitch named="min-[1200px]:not-sr-only" className="mx-1 bg-container-high max-[760px]:hidden" />}
					{typing && p.work?.onTablet && (
						<TabletModeSwitch named="min-[760px]:not-sr-only" className="mx-1 bg-container-high" />
					)}
					{p.work && (typing ? (p.work.canDraw || drawPending) && !p.work.onTablet : true) && (
						<button
							type="button"
							data-testid={typing ? "sketch-to-pen" : "sketch-type"}
							aria-label={typing ? "Sketch instead" : "Type instead"}
							title={p.work.otherPage ? (typing ? "Your sketch goes with the check too" : "Your typed work goes with the check too") : typing ? "Sketch instead" : "Type instead"}
							onClick={() => { onPanel(null); p.work!.onSurface(typing ? "pen" : "type"); }}
							className={cn(barButton, "min-[900px]:flex min-[900px]:w-auto min-[900px]:items-center min-[900px]:gap-2 min-[900px]:px-4 min-[900px]:text-[15px] min-[900px]:font-semibold", drawPending && "invisible")}
						>
							{typing ? <PenLineIcon className="size-[18px]" /> : <KeyboardIcon className="size-[18px]" />}
							<span aria-hidden className="hidden min-[900px]:inline">{typing ? "Sketch" : "Type"}</span>
							{p.work.otherPage && <span aria-hidden data-testid="sketch-other-page" className="absolute top-1.5 right-1.5 size-2 rounded-full bg-primary" />}
						</button>
					)}
					{p.hint && (
						<button
							type="button"
							data-testid="sketch-hint"
							data-nudge={p.hint.nudge && p.hint.lines.length === 0 ? "true" : undefined}
							aria-label="Hint"
							aria-expanded={panel === "hint"}
							title={p.hint.busy ? "Reading your sketch…" : p.hint.lines.length > 0 ? `Hints (${p.hint.lines.length} of ${p.hint.max} used)` : "Get a hint"}
							// only opens the card (owner, 2026-11-18): the learner reassesses there, and the card's own button asks
							onClick={() => onPanel(panel === "hint" ? null : "hint")}
							className={cn(barButton, p.work && "min-[900px]:flex min-[900px]:w-auto min-[900px]:items-center min-[900px]:gap-2 min-[900px]:bg-container-high min-[900px]:px-5 min-[900px]:text-[15px] min-[900px]:font-semibold", panel === "hint" && "bg-accent", p.hint.nudge && p.hint.lines.length === 0 && "ring-2 ring-primary/50")}
						>
							<LightbulbIcon className={cn("size-[18px]", p.hint.busy && "animate-pulse")} />
							{p.work && <span aria-hidden className="hidden min-[900px]:inline">Hint</span>}
							{p.hint.lines.length > 0 && (
								<span aria-hidden className="absolute right-0.5 bottom-0.5 text-xs leading-none font-semibold text-muted-foreground">
									{p.hint.lines.length}
								</span>
							)}
						</button>
					)}
					{!p.asking && !p.noteMode && (
						<button
							type="button"
							data-testid="sketch-submit"
							aria-label={p.work?.sendLabel ?? "Submit sketch"}
							aria-disabled={p.submitBlock !== null}
							title={p.submitBlock ?? `${p.work?.sendLabel ?? "Submit sketch"} (${"Ctrl"}+Enter)`}
							onClick={() => (p.submitBlock ? p.onSubmitBlocked(p.submitBlock) : p.onSubmit())}
							className={cn(
								"lh-touch lh-press ml-1 inline-flex h-11 shrink-0 items-center justify-center rounded-pill bg-primary px-5 max-[480px]:ml-0 max-[480px]:px-3.5 text-[15px] font-semibold text-primary-foreground hover:brightness-110 active:rounded-xl",
								p.submitBlock !== null && "opacity-50",
							)}
						>
							{p.work ? <><span className="min-[600px]:hidden">{p.work.sendLabel === "Check my work" ? "Check" : p.work.sendLabel}</span><span className="max-[599px]:hidden">{p.work.sendLabel}</span></> : "Submit"}
						</button>
					)}
				</div>

				<Leave>{panel && !hidden && (
					<div ref={panelRef} data-motion="grow" data-ink-hole="" data-testid={`sketch-panel-${panel}`} className={cn(card, "flex flex-col gap-1.5")}>
						{panel === "hint" && p.hint && <SketchHintCard hint={p.hint} />}
						{panel === "computer" && companion.tablet && <CompanionPanel />}
						{panel === "pen" && (
							<>
								<PanelSection title="Ink">
									{SKETCH_COLORS.map((c) => (
										<button
											key={c.value}
											type="button"
											data-testid={`sketch-color-${c.name.toLowerCase()}`}
											aria-label={`${c.name} ink`}
											aria-pressed={p.tool === "pen" && p.pen.color === c.value}
											onClick={() => p.onPen({ ...p.pen, color: c.value })}
											className="lh-touch grid size-8 shrink-0 place-items-center rounded-full"
										>
											<span
												aria-hidden
												style={{ backgroundColor: displayInk(c.value, p.tone) }}
												className={cn("size-5 rounded-full border border-black/10", p.tool === "pen" && p.pen.color === c.value && "ring-2 ring-ring ring-offset-2 ring-offset-background")}
											/>
										</button>
									))}
								</PanelSection>
								<PanelSection title="Width">
									{SKETCH_WIDTHS.map((w, i) => (
										<button
											key={w.value}
											type="button"
											data-testid={`sketch-width-${w.name.toLowerCase().replace(" ", "-")}`}
											aria-label={`${w.name} pen`}
											aria-pressed={p.tool === "pen" && p.pen.size === w.value}
											onClick={() => p.onPen({ ...p.pen, size: w.value })}
											className={cn("lh-touch grid size-8 shrink-0 place-items-center rounded-full", p.tool === "pen" && p.pen.size === w.value && "bg-accent")}
										>
											<span aria-hidden style={{ width: 4 + 3 * i, height: 4 + 3 * i }} className="rounded-full bg-foreground" />
										</button>
									))}
								</PanelSection>
							</>
						)}
						{panel === "eraser" && (
							<>
								<PanelSection title="Mode">
									{(["pixel", "stroke"] as const).map((mode) => (
										<button
											key={mode}
											type="button"
											data-testid={`sketch-erase-${mode}`}
											aria-label={mode === "pixel" ? "Erase part of a stroke" : "Erase whole strokes"}
											aria-pressed={p.eraser.mode === mode}
											onClick={() => p.onEraser({ ...p.eraser, mode })}
											className={cn("lh-touch shrink-0 rounded-full px-3 text-xs font-medium", p.eraser.mode === mode ? "bg-accent" : "text-muted-foreground")}
										>
											{mode === "pixel" ? "Part" : "Stroke"}
										</button>
									))}
								</PanelSection>
								<PanelSection title="Size">
									{SKETCH_ERASER_SIZES.map((z) => (
										<button
											key={z.value}
											type="button"
											data-testid={`sketch-erase-size-${z.name.toLowerCase()}`}
											aria-label={`${z.name} eraser`}
											aria-pressed={p.eraser.radius === z.value}
											onClick={() => p.onEraser({ ...p.eraser, radius: z.value })}
											className={cn("lh-touch grid size-8 shrink-0 place-items-center rounded-full", p.eraser.radius === z.value && "bg-accent")}
										>
											<span aria-hidden style={{ width: z.value / 2 + 4, height: z.value / 2 + 4 }} className="rounded-full border border-foreground/60" />
										</button>
									))}
								</PanelSection>
							</>
						)}
						{panel === "more" && (
							<>
								{!typing && (
								<>
								<div data-testid="sketch-more-tools" className={narrowOnly}>
									<PanelSection title="Tools">
										<button type="button" disabled={!p.canUndo} onClick={p.onUndo} className={moreRow}><Undo2Icon className="size-4" />Undo</button>
										<button type="button" disabled={!p.canRedo} onClick={p.onRedo} className={moreRow}><Redo2Icon className="size-4" />Redo</button>
										<button type="button" aria-pressed={p.tool === "lasso"} onClick={() => { onPanel(null); p.onTool("lasso"); }} className={cn(moreRow, p.tool === "lasso" && "bg-accent")}><LassoSelectIcon className="size-4" />Lasso</button>
									</PanelSection>
								</div>
								<PanelSection title="Paper">
									{SKETCH_BACKGROUNDS.map((b) => (
										<button
											key={b}
											type="button"
											data-testid={`sketch-paper-${b}`}
											aria-label={`Paper: ${b}`}
											aria-pressed={p.background === b}
											onClick={() => p.onBackground(b)}
											className={cn("lh-touch shrink-0 rounded-full px-3 text-xs font-medium capitalize", p.background === b ? "bg-accent" : "text-muted-foreground")}
										>
											{b}
										</button>
									))}
								</PanelSection>
								{p.background !== "none" && (
									<PanelSection title="Spacing">
										<input
											type="range"
											data-testid="sketch-paper-size"
											aria-label="Paper spacing"
											aria-valuetext={`${paperSpacing(p.background, p.paperSize)} px`}
											min={0}
											max={PAPER_SIZES.length - 1}
											step={1}
											value={p.paperSize}
											onChange={(e) => p.onPaperSize(Number(e.target.value))}
											className="lh-touch h-8 min-w-0 flex-1 accent-foreground"
										/>
										<span data-testid="sketch-paper-size-label" className="w-14 shrink-0 text-right text-xs text-muted-foreground tabular-nums">
											{paperSpacing(p.background, p.paperSize)} px
										</span>
									</PanelSection>
								)}
								<PanelSection title="Sheet">
									<button
										type="button"
										data-testid="sketch-sheet-tone"
										aria-label={`Sheet: ${p.tone}`}
										title={p.tone === "dark" ? "Switch to a light sheet" : "Switch to a dark sheet"}
										aria-pressed={p.tone === "dark"}
										onClick={p.onToggleTone}
										className={cn("lh-touch inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-medium", p.tone === "dark" && "bg-accent")}
									>
										{p.tone === "dark" ? <MoonIcon className="size-4" /> : <SunIcon className="size-4" />}
										{p.tone === "dark" ? "Dark" : "Light"}
									</button>
								</PanelSection>
<PanelSection title="Bar">
									<button
										type="button"
										data-testid="sketch-toolbar-collapse"
										aria-label="Hide the toolbar"
										onClick={() => {
											onPanel(null);
											p.onPrefs({ ...p.prefs, collapsed: true });
										}}
										className="lh-touch inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-medium hover:bg-accent"
									>
										<ChevronUpIcon className="size-4" />
										Hide the bar
									</button>
									<button
										type="button"
										role="switch"
										data-testid="sketch-autohide"
										aria-checked={p.prefs.autoHide}
										onClick={() => p.onPrefs({ ...p.prefs, autoHide: !p.prefs.autoHide })}
										className={cn("lh-touch shrink-0 rounded-full px-3 text-xs font-medium", p.prefs.autoHide ? "bg-accent" : "text-muted-foreground")}
									>
										Hide while drawing: {p.prefs.autoHide ? "on" : "off"}
									</button>
								</PanelSection>
								<PanelSection title="Page">
									{!p.noteMode && (
										<button
											type="button"
											data-testid="sketch-clear"
											aria-label="Clear"
											disabled={!p.canClear}
											onClick={() => {
												onPanel(null);
												p.onClear();
											}}
											className="lh-touch inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-medium hover:bg-accent disabled:pointer-events-none disabled:opacity-40"
										>
											<Trash2Icon className="size-4" />
											Clear
										</button>
									)}
									<DictateButton named testid="sketch-mic" className={moreRow} />
								</PanelSection>
								</>
								)}
								{typing && (p.work?.onPhoto || p.work?.onImage) && (
									<div className={narrowOnly}>
										<PanelSection title="Add">
											{p.work.onPhoto && <button type="button" onClick={() => { onPanel(null); p.work!.onPhoto!(); }} className={moreRow}><CameraIcon className="size-4" />Take a photo</button>}
											{p.work.onImage && <button type="button" onClick={() => { onPanel(null); p.work!.onImage!(); }} className={moreRow}><ImagePlusIcon className="size-4" />Add an image</button>}
										</PanelSection>
									</div>
								)}
								{companion.tablet && !p.noteMode && (
									<div className={noSwitch}>
										<PanelSection title="Tablet"><TabletModeSwitch testid="tablet-mode-menu" named="not-sr-only" className="bg-container-high" /></PanelSection>
									</div>
								)}
								{companion.tablet && (
									<div className={narrowOnly}>
										<PanelSection title="Device">
											<button type="button" onClick={() => onPanel("computer")} className={moreRow}><CompanionIcon className="size-4" />Computer</button>
										</PanelSection>
									</div>
								)}
								{typing && p.work?.code && (
									<PanelSection title="Write">
										<button type="button" data-testid="page-code" aria-pressed={p.work.code.on} onClick={() => { onPanel(null); p.work!.code!.toggle(); }} className={moreRow}>
											<CodeIcon className="size-4" />
											{p.work.code.on ? "Write as text" : "Write as code"}
										</button>
									</PanelSection>
								)}
								{p.onSteer && (
									<PanelSection title="Tutor">
										<button
											type="button"
											data-testid="sketch-steer"
											aria-label="Tell the tutor"
											title="Set this question aside and write to the tutor instead"
											onClick={() => {
												onPanel(null);
												p.onSteer!();
											}}
											className="lh-touch inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-medium hover:bg-accent"
										>
											<MessageSquareIcon className="size-4" />
											Tell the tutor
										</button>
									</PanelSection>
								)}
								{p.onDiscard && (
									<PanelSection title="Problem">
										{p.onSwap && (
											<>
												<button type="button" data-testid="page-shorter" onClick={() => { onPanel(null); p.onSwap!("shorter"); }} className={moreRow}><ScissorsIcon className="size-4" />Make it shorter</button>
												<button type="button" data-testid="page-known" onClick={() => { onPanel(null); p.onSwap!("known"); }} className={moreRow}><FastForwardIcon className="size-4" />I know this</button>
											</>
										)}
										<button type="button" data-testid="page-discard" onClick={() => { onPanel(null); p.onDiscard!(); }} className={moreRow}>
											<Trash2Icon className="size-4" />
											Discard this problem
										</button>
									</PanelSection>
								)}
							</>
						)}
					</div>
				)}</Leave>

				<Leave>{p.asking && p.work && (
					<div data-motion="grow" data-ink-hole="" className="pointer-events-auto absolute top-full right-0 mt-2.5 w-[min(25rem,calc(100vw-1rem))] origin-[calc(100%-4rem)_0%] rounded-xxl bg-container p-5 shadow-2xl">{p.work.sure}</div>
				)}</Leave>
				<Leave>{p.asking && !p.work && (
					<div data-motion="grow" data-ink-hole="" className={cn(card, "origin-[calc(100%-4rem)_0%]")}>
						<ConfidenceButtons onPick={p.onConfidence} testidPrefix="sketch-confidence" className="min-w-0" />
					</div>
				)}</Leave>

				{p.status && !p.asking && !panel && (
					<div
						role={p.status.kind === "error" ? "alert" : "status"}
						data-testid="sketch-status"
						className={cn(
							"pointer-events-none absolute top-full left-1/2 mt-2 w-max max-w-[calc(100vw-1rem)] -translate-x-1/2 rounded-full bg-container px-4 py-1.5 text-sm shadow-lg",
							p.status.kind === "error" ? "text-destructive" : p.status.kind === "warn" ? "text-warning" : "text-muted-foreground",
						)}
					>
						{p.status.text}
					</div>
				)}
			</div>
		</div>
	);
}
