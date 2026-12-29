"use client";

import { createContext, useContext, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { PanelRightCloseIcon, PanelRightOpenIcon } from "lucide-react";
import type { PluginSurfaceTarget } from "@/src/core";
import { Button } from "@/components/ui/button";
import { TopBar } from "./top-bar";
import { RightPanelTabs } from "./right-panel-tabs";
import { FloatingPinButton } from "./floating-window";
import { useInteractionLayers } from "./interaction-layers";
import { findCurrentSurfaceBoundary, findSurfaceBoundary } from "./plugin-surface-targets";
import { rootRem } from "./question-layout";
import { SIDEBAR_AUTOCLOSE } from "./sidebar";
import { NATIVE_SIDE_PANEL, NATIVE_SIDE_PANEL_IDENTITY, panelChromeMinimum, panelExpansionTarget, panelMinimumFrame, panelWidth, rightPanelState, type RightPanelState } from "./right-panel-state";
import { rightPanelLayouts, type PanelIntent } from "./right-panel-layout";
const INITIAL = { entries: [], active: null, visible: false } as const;
const NativePanelChrome = createContext(false);
export const useRightPanelChrome = () => useContext(NativePanelChrome);

export function RightPanelHideButton({ onHide }: { onHide(): void }) {
	return <Button type="button" size="icon" variant="ghost" className="shrink-0" aria-label="Hide right panel" title="Hide right panel" onClick={onHide}><PanelRightCloseIcon className="size-4" aria-hidden="true" /></Button>;
}

/** One main-chrome reveal button, present only while entries are hidden. */
export function RightPanelRevealButton({ target, floating = false }: { target: PluginSurfaceTarget | undefined; floating?: boolean }) {
	const state = findSurfaceBoundary(target)?.rightPanel;
	const button = useRef<HTMLButtonElement>(null);
	useLayoutEffect(() => { if (state && button.current) return state.bindRevealButton(button.current); }, [state]);
	return <Button ref={button} type="button" size="icon" variant="ghost" aria-label="Show right panel" title="Show right panel" data-right-panel-reveal=""
		hidden className={`lh-no-drag pointer-events-auto shrink-0 transition-colors ${floating ? "relative z-30 ml-auto bg-background lh-wco-reveal" : ""}`} onClick={() => state?.show()}><PanelRightOpenIcon className="size-4" aria-hidden="true" /></Button>;
}

const empty = () => INITIAL;
const subscribeEmpty = () => () => {};

/** The width a learner dragged a wide entry to, as a share of the frame. */
const WIDE_SHARE_KEY = "lh:right-panel-wide-share";
const isWide = (state: RightPanelState | undefined) => {
	const snapshot = state?.getSnapshot();
	return snapshot?.entries.find(entry => entry.id === snapshot.active)?.wide === true;
};
function wideShare(): number {
	try {
		const share = Number(localStorage.getItem(WIDE_SHARE_KEY));
		return share > 0.1 && share < 0.9 ? share : 0.5;
	} catch { return 0.5; }
}
function desiredWidth(element: HTMLElement, state: RightPanelState | undefined) {
	if (isWide(state)) return wideShare() * (element.parentElement?.clientWidth ?? 0);
	return state?.getSnapshot().preferredWidth ?? rightPanelLayouts(element.ownerDocument).legacyWidth ?? 22 * rootRem(element.ownerDocument);
}

/** Full-height companion, sibling of the entire main column. Native and plugin
 * mounts share geometry; hidden/inactive entries retain actual mounted DOM. */
export function RightPanelRegion({ regionRef: region, native, nativeThread, nativeRestored, nativeTarget, onNativeClose, onNativeFloat }: {
	regionRef: RefObject<HTMLElement | null>; native?: ReactNode;
	nativeThread?: { threadId: string; segmentId: string }; nativeRestored?: boolean; nativeTarget?: PluginSurfaceTarget;
	onNativeClose?: () => void; onNativeFloat?: () => void;
}) {
	const interaction = useInteractionLayers();
	// nothing beside the page widens with the panel any more: the sessions list lies over it
	const sidebarRequested = false;
	const id = useId();
	const nativeRoot = useRef<HTMLDivElement>(null);
	const overlayProbe = useRef<HTMLDivElement>(null);
	const nativeClose = useRef(onNativeClose); nativeClose.current = onNativeClose;
	const nativeLayout = useRef({ nativeThread, nativeRestored }); nativeLayout.current = { nativeThread, nativeRestored };
	const attachedNative = useRef<string | undefined>(undefined);
	const [state, setState] = useState<RightPanelState>();
	const [geometry, setGeometry] = useState({ width: 352, total: 0, chromeMinimum: 0 });
	const snapshot = useSyncExternalStore(state?.subscribe ?? subscribeEmpty, state?.getSnapshot ?? empty, empty);
	const hasNative = native !== undefined && native !== null && native !== false;
	useLayoutEffect(() => {
		if (!region.current) return;
		setState(rightPanelState(region.current, interaction));
	}, [interaction, region]);
	const open = snapshot.visible;
	// Android's Back: where the panel lies over the page (below md) it closes first, as the dialogs do. An open layer on top
	// of it goes before it (interaction-layers.tsx answers that one).
	useLayoutEffect(() => {
		if (!open || !state) return;
		const back = (event: Event) => {
			const detail = (event as CustomEvent<{ handled?: boolean }>).detail;
			if (!detail || detail.handled || window.innerWidth >= 768 || interaction.getTopLayer()) return;
			state.hide();
			detail.handled = true;
		};
		window.addEventListener("lh:back", back);
		return () => window.removeEventListener("lh:back", back);
	}, [open, state, interaction]);
	const active = snapshot.entries.find(entry => entry.id === snapshot.active);
	useLayoutEffect(() => {
		const element = region.current;
		const body = element?.parentElement;
		if (!element || !body || !state) return;
		const desktop = navigator.userAgent.includes("Electron");
		let previousTotal = 0, previousChrome = 0;
		const measure = () => {
			const total = body.clientWidth;
			if (!(total > 0)) return;
			const rem = rootRem(element.ownerDocument);
			const chromeMinimum = panelChromeMinimum(overlayProbe.current?.getBoundingClientRect().width ?? 0, rem);
			if (previousTotal && (previousTotal !== total || previousChrome !== chromeMinimum)) state.finishMotion();
			previousTotal = total; previousChrome = chromeMinimum;
			const width = panelWidth(desiredWidth(element, state), total, chromeMinimum);
			const minimumFrame = panelMinimumFrame(chromeMinimum);
			state.setNarrow(desktop && total < minimumFrame, () => {
				const outside = Math.max(0, window.innerWidth - body.clientWidth);
				window.lh?.expandWindow(panelExpansionTarget(minimumFrame, outside, sidebarRequested, 18 * rem, SIDEBAR_AUTOCLOSE));
			});
			setGeometry(old => old.total === total && old.width === width && old.chromeMinimum === chromeMinimum ? old : { total, width, chromeMinimum });
		};
		measure();
		const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
		observer?.observe(body);
		if (overlayProbe.current) observer?.observe(overlayProbe.current);
		// The probe tracks the renderer's env(titlebar-area-*) value even
		// when only the native overlay rectangle (not the frame) changes.
		window.addEventListener("resize", measure);
		const offZoom = window.lh?.onZoom?.(measure);
		return () => { observer?.disconnect(); offZoom?.(); window.removeEventListener("resize", measure); };
	}, [state, sidebarRequested, snapshot.preferredWidth, active?.wide]);
	useLayoutEffect(() => {
		if (!state || !hasNative || !nativeRoot.current) return;
		const { nativeThread, nativeRestored } = nativeLayout.current;
		// The real session owns an exact boundary. A retained React tree cannot
		// re-add its old dock before the new boundary and restore decision.
		if (nativeThread && findSurfaceBoundary(nativeTarget)?.rightPanel !== state) return;
		const root = nativeRoot.current;
		const active = root.ownerDocument.activeElement;
		const entry = { id: NATIVE_SIDE_PANEL, title: "Side question", root, opener: !nativeRestored && active instanceof HTMLElement ? active : null, close: () => nativeClose.current?.() };
		if (nativeThread) {
			attachedNative.current = JSON.stringify(nativeThread);
			state.attachRemembered(entry, { id: NATIVE_SIDE_PANEL_IDENTITY, nativeThread }, !nativeRestored);
		} else state.add(entry);
		return () => {
			attachedNative.current = undefined;
			state.remove(NATIVE_SIDE_PANEL, findCurrentSurfaceBoundary(root.ownerDocument)?.rightPanel === state);
		};
	}, [state, hasNative, nativeTarget]);
	// Switching a pinned conversation updates the exact identity data without
	// replacing its tab or changing the remembered tab order.
	useLayoutEffect(() => {
		if (!state || !nativeThread || nativeRestored || attachedNative.current === undefined || findSurfaceBoundary(nativeTarget)?.rightPanel !== state) return;
		const key = JSON.stringify(nativeThread);
		if (key === attachedNative.current) return;
		attachedNative.current = key;
		const intent: PanelIntent = { id: NATIVE_SIDE_PANEL_IDENTITY, nativeThread };
		state.updateIntent(intent);
	}, [state, nativeThread, nativeRestored, nativeTarget]);
	const resize = (desired: number, commit = true) => {
		const root = region.current;
		const total = root?.parentElement?.clientWidth ?? 0;
		if (!root || !total) return;
		const chromeMinimum = panelChromeMinimum(overlayProbe.current?.getBoundingClientRect().width ?? 0, rootRem(root.ownerDocument));
		const width = panelWidth(desired, total, chromeMinimum);
		// A drag against a temporary clamp must not replace the preferred width.
		if (Math.abs(width - panelWidth(desiredWidth(root, state), total, chromeMinimum)) < 0.5) return;
		state?.finishMotion();
		if (isWide(state)) { try { localStorage.setItem(WIDE_SHARE_KEY, String(width / total)); } catch { /* the width holds until the page closes */ } }
		else state?.setPreferredWidth(width, commit);
		setGeometry({ total, width, chromeMinimum });
	};
	const drag = useRef<{ pointer: number; x: number; width: number; lifetime: AbortSignal | undefined } | null>(null);
	const finishDrag = (pointer: number) => {
		const start = drag.current;
		if (start?.pointer !== pointer) return;
		drag.current = null;
		if (start.lifetime === state?.getPageLifetime() && !start.lifetime?.aborted) state?.flushWidth();
	};
	return <>
		{/* Keep the overlay probe in the frame rather than the hidden aside:
		    its CSS length must remain measurable during auto-suppression. */}
		<div ref={overlayProbe} data-right-panel-wco-probe="" aria-hidden="true" className="pointer-events-none invisible absolute top-0 left-0 h-0" style={{ width: "var(--lh-wco-right, 0px)" }} />
		{open && state && (
			<div
				data-right-panel-backdrop=""
				aria-hidden="true"
				onClick={state.hide}
				className="fixed inset-0 z-[44] bg-background/60 md:hidden"
			/>
		)}
		<aside ref={region} id={id} data-right-panel="" data-lh-panel="side" aria-label="Right panel" hidden={!open} inert={!open} aria-hidden={!open || undefined}
		className="lh-right-panel lh-no-drag relative flex min-h-0 min-w-0 shrink-0 flex-col items-end bg-background max-md:fixed max-md:inset-y-0 max-md:right-0 max-md:z-[45] max-md:w-[min(24rem,100vw)] max-md:max-w-full max-md:shadow-2xl"
		style={{ "--lh-panel-width": active?.wide && geometry.total > 0 && geometry.total < 768 ? `${geometry.total}px` : geometry.total ? `${geometry.width}px` : "22rem", maxWidth: "100%" } as React.CSSProperties}>
		<div data-right-panel-inner="" className="flex h-full min-h-0 shrink-0 flex-col max-md:w-full" style={{ width: "calc(var(--lh-panel-width) - 1px)" }}>
			{state && snapshot.entries.length > 0 && <div data-right-panel-header="" className="shrink-0"><TopBar sidebarToggle={false}>
				<RightPanelHideButton onHide={state.hide} />
				<RightPanelTabs state={state} entries={snapshot.entries} active={snapshot.active} />
				{active?.id === NATIVE_SIDE_PANEL && <FloatingPinButton unpin className="shrink-0" data-right-panel-native-pin="" label="Float side conversation" title="Unpin to float" onClick={() => onNativeFloat?.()} />}
				{active?.unpin && <FloatingPinButton unpin preserveFocus className="shrink-0" data-right-panel-unpin="" label={active.unpinLabel ?? `Unpin ${active.title}`} title={active.unpinLabel ?? "Unpin"} onClick={active.unpin} />}
			</TopBar></div>}
			{hasNative && <div ref={nativeRoot} tabIndex={-1} className="flex min-h-0 min-w-0 flex-1 flex-col outline-none" data-right-panel-entry=""><NativePanelChrome.Provider value>{native}</NativePanelChrome.Provider></div>}
			<div data-right-panel-mounts="" style={{ display: "contents" }} />
		</div>
		{/* Last in DOM: the resize hitbox carves out even the native drag band. */}
		<div role="separator" aria-label="Resize right panel" aria-orientation="vertical" tabIndex={0}
			aria-valuemin={Math.round(panelWidth(0, geometry.total, geometry.chromeMinimum))} aria-valuemax={Math.round(panelWidth(Infinity, geometry.total, geometry.chromeMinimum))} aria-valuenow={Math.round(geometry.width)}
			className="lh-no-drag absolute inset-y-0 -left-1 z-20 w-2 touch-none cursor-col-resize hover:bg-primary/25 focus-visible:bg-primary/25 focus-visible:outline-none"
			onPointerDown={event => {
				if (event.button !== 0) return;
				event.preventDefault(); drag.current = { pointer: event.pointerId, x: event.clientX, width: region.current!.getBoundingClientRect().width, lifetime: state?.getPageLifetime() };
				event.currentTarget.setPointerCapture(event.pointerId);
			}}
			onPointerMove={event => { const start = drag.current; if (start?.pointer === event.pointerId && start.lifetime === state?.getPageLifetime() && !start.lifetime?.aborted) resize(start.width + start.x - event.clientX, false); }}
			onLostPointerCapture={event => finishDrag(event.pointerId)} onPointerCancel={event => finishDrag(event.pointerId)} onPointerUp={event => finishDrag(event.pointerId)}
			onKeyDown={event => {
				if (event.altKey || event.ctrlKey || event.metaKey || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
				event.preventDefault(); event.stopPropagation(); resize(geometry.width + (event.key === "ArrowLeft" ? 16 : -16));
			}} />
	</aside></>;
}
