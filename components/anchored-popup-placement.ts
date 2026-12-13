import { useLayoutEffect, useRef, useState, type RefObject } from "react";

export type PopupSide = "up" | "down";
export type PopupAlign = "left" | "right";
type AnchorRect = { top: number; bottom: number; left: number; right: number };
export interface PopupPlacement {
	side: PopupSide;
	style: Record<string, string | number>;
	maxHeight: number;
	/** The widest a menu may be (fork): the viewport minus the EDGE floor on both sides. */
	maxWidth?: number;
}
/** The system bars (px) the Android shell reports (fork); a popup never opens under the status bar or the gesture bar. */
export type SafeInsets = { top: number; bottom: number };

/** The status-bar and gesture-bar heights the Android shell writes as `--lh-safe-top`/`--lh-safe-bottom` (0 elsewhere). */
export function safeInsets(): SafeInsets {
	// a DOM without computed styles (a test environment) has no system bars to report
	if (typeof getComputedStyle !== "function") return { top: 0, bottom: 0 };
	const css = getComputedStyle(document.documentElement);
	// (a stubbed getComputedStyle that only answers display/visibility has no custom properties either)
	if (typeof css?.getPropertyValue !== "function") return { top: 0, bottom: 0 };
	const px = (name: string) => {
		const v = Number.parseFloat(css.getPropertyValue(name));
		return Number.isFinite(v) ? v : 0;
	};
	return { top: px("--lh-safe-top"), bottom: px("--lh-safe-bottom") };
}
interface Anchor {
	getAnchorRect?: () => AnchorRect | null;
	anchorRef?: RefObject<HTMLElement | null>;
	anchorTestid?: string;
}

const EDGE = 8;
const CAP_VH = 0.6;

export function popupAnchorRect({ getAnchorRect, anchorRef, anchorTestid }: Anchor, doc: Pick<Document, "querySelector">): AnchorRect | null {
	const virtual = getAnchorRect?.();
	if (virtual) return virtual;
	const element = anchorRef ? anchorRef.current : anchorTestid !== undefined ? doc.querySelector(`[data-testid="${anchorTestid}"]`) : null;
	return element?.getBoundingClientRect() ?? null;
}

/** Menus keep their original edge alignment and 96px minimum cap. Freeform
 * popovers clamp to the real room on both axes, including narrow windows. */
export function computePopupPlacement(rect: AnchorRect, viewport: { width: number; height: number }, contentHeight: number,
	preferredSide: PopupSide, align: PopupAlign, freeform?: { width: number; gap?: number },
	/** Fork: a menu's measured width (0 = not measured: the anchor edge alone decides) and the Android shell's system bars. */
	menu: { contentWidth?: number; safe?: SafeInsets } = {}): PopupPlacement {
	const safe = menu.safe ?? { top: 0, bottom: 0 };
	const gap = freeform?.gap ?? 4;
	const edgeY = freeform ? Math.min(EDGE, viewport.height / 2) : EDGE;
	const clampY = (y: number) => freeform ? Math.max(edgeY + safe.top, Math.min(viewport.height - edgeY - safe.bottom, y)) : y;
	const top = clampY(rect.bottom + gap);
	const bottom = clampY(viewport.height - rect.top + gap);
	const availDown = viewport.height - (edgeY + safe.bottom) - top;
	const availUp = viewport.height - (edgeY + safe.top) - bottom;
	const preferredAvail = preferredSide === "down" ? availDown : availUp;
	const otherAvail = preferredSide === "down" ? availUp : availDown;
	const side = contentHeight > 0 && contentHeight > preferredAvail && otherAvail > preferredAvail
		? preferredSide === "down" ? "up" : "down" : preferredSide;
	const maxHeight = Math.max(freeform ? 0 : 96, Math.min(CAP_VH * viewport.height, side === "down" ? availDown : availUp));
	let horizontal: Record<string, number> = align === "right" ? { right: viewport.width - rect.right } : { left: rect.left };
	const menuMaxWidth = Math.max(0, viewport.width - 2 * EDGE);
	if (!freeform && (menu.contentWidth ?? 0) > 0) {
		// Fork: where the menu's left edge lands with the anchor's edge, at the width it will really have; a menu
		// that would cross a screen edge (a phone) slides back to the EDGE floor.
		const width = Math.min(menu.contentWidth!, menuMaxWidth);
		const left = align === "right" ? rect.right - width : rect.left;
		if (left < EDGE) horizontal = { left: EDGE };
		else if (left + width > viewport.width - EDGE) horizontal = { right: EDGE };
	}
	if (freeform) {
		const edge = Math.min(EDGE, viewport.width / 2);
		const maxWidth = viewport.width - 2 * edge;
		const width = Math.min(freeform.width, maxWidth);
		const left = align === "right" ? rect.right - width : rect.left;
		horizontal = { left: Math.max(edge, Math.min(viewport.width - edge - width, left)), maxWidth };
	}
	const vertical: Record<string, number> = side === "down" ? { top } : { bottom };
	return { side, style: { ...horizontal, ...vertical }, maxHeight, ...(freeform ? {} : { maxWidth: menuMaxWidth }) };
}

/** One hidden measuring pass, then viewport-relative reanchoring. Only freeform
 * observes content size changes; legacy menu sites keep their event policy. */
export function useAnchoredPlacement({ root, content, anchorRef, anchorTestid, getAnchorRect, preferredSide, align, gap, portal, trackAnchor, suspended }: Anchor & {
	root: RefObject<HTMLDivElement | null>;
	content?: RefObject<HTMLElement | null>;
	preferredSide: PopupSide;
	align: PopupAlign;
	gap?: number;
	portal?: HTMLElement | null;
	/** Tracked popover anchors can move without any resize or scroll. */
	trackAnchor?: () => boolean;
	suspended?: boolean;
}) {
	const [placed, setPlaced] = useState<PopupPlacement | null>(null);
	const committedPlacement = useRef<PopupPlacement | null>(null);
	const rectReader = useRef(getAnchorRect);
	const admitProbe = useRef(trackAnchor);
	rectReader.current = getAnchorRect;
	admitProbe.current = trackAnchor;
	const tracking = !!trackAnchor;
	useLayoutEffect(() => {
		if (portal === null || suspended) return;
		const doc = root.current?.ownerDocument ?? document;
		const win = doc.defaultView ?? window;
		let raf = 0;
		let stopped = false;
		let dirty = false;
		let previous: { rect: AnchorRect; width: number; height: number } | undefined;
		const place = (force: boolean) => {
			if (tracking && !admitProbe.current?.()) { previous = undefined; return; }
			const rect = popupAnchorRect({ getAnchorRect: rectReader.current, anchorRef, anchorTestid }, doc);
			const element = root.current;
			if (!rect || !element) return;
			const { innerWidth: width, innerHeight: height } = win;
			if (!force && previous && previous.width === width && previous.height === height &&
				previous.rect.top === rect.top && previous.rect.bottom === rect.bottom && previous.rect.left === rect.left && previous.rect.right === rect.right) return;
			previous = { rect, width, height };
			const p = computePopupPlacement(rect, { width, height }, element.scrollHeight,
				preferredSide, align, content && { width: element.getBoundingClientRect().width, gap }, { contentWidth: element.offsetWidth, safe: safeInsets() });
			const old = committedPlacement.current;
			if (old && old.side === p.side && old.maxHeight === p.maxHeight &&
				Object.keys(p.style).every(key => p.style[key] === old.style[key])) return;
			committedPlacement.current = p;
			setPlaced(p);
		};
		const tick = () => {
			place(dirty); dirty = false;
			if (!stopped) raf = requestAnimationFrame(tick);
		};
		const rePlace = () => {
			if (tracking) { dirty = true; return; }
			cancelAnimationFrame(raf); raf = requestAnimationFrame(() => place(true));
		};
		place(true);
		if (tracking) raf = requestAnimationFrame(tick);
		const observer = content && typeof ResizeObserver !== "undefined" ? new ResizeObserver(rePlace) : undefined;
		if (content?.current) observer?.observe(content.current);
		const anchorElement = anchorRef?.current;
		if (observer && anchorElement) {
			observer.observe(anchorElement);
			// Companion reveal and page/chrome fitting can move a fixed-size
			// anchor without resizing the viewport or the anchor itself.
			const flow = anchorElement.closest("[data-top-bar-flow], [data-page-main-body], [data-right-panel]");
			const header = anchorElement.closest("header");
			if (flow && flow !== anchorElement) observer.observe(flow);
			if (header && header !== anchorElement) observer.observe(header);
		}
		win.addEventListener("scroll", rePlace, true);
		win.addEventListener("resize", rePlace);
		return () => {
			stopped = true;
			observer?.disconnect();
			cancelAnimationFrame(raf);
			win.removeEventListener("scroll", rePlace, true);
			win.removeEventListener("resize", rePlace);
		};
	}, [anchorRef, anchorTestid, preferredSide, align, root, content, gap, portal, tracking, suspended]);
	return placed;
}
