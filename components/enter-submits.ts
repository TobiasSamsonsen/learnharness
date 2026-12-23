"use client";

/**
 * ENTER SUBMITS — regardless of where focus is (owner round 6, 2026-10-05).
 * The dictation reality: the learner dictates into the dock's field without
 * ever focusing it, so Enter must submit from ANYWHERE — body focus, a
 * scroll, a stray link. The field's own Enter handler still fires first
 * when it IS focused (this listener sits at the window level, bubble's last
 * stop) — one law, two entry points, no double submit (the focused field's
 * handler claims the event via its own keydown; this hook skips typing
 * surfaces entirely).
 *
 * What the window listener refuses to touch:
 * - keyboard-focused transcript summaries — Enter opens or closes the
 *   native disclosure; a pointer-clicked summary still leaves Enter to us;
 * - keyboard-focused tool payloads — a learner navigating a scroll box
 *   should not reveal or submit a pending question from that box;
 * - typing surfaces (input/textarea/select/contenteditable) — the focused
 *   surface owns its Enter (the dock field, the composer, settings);
 * - focused app dropdowns — Enter opens the menu or activates its choice;
 * - modified Enter (⇧↵ is a newline, ⌘/Ctrl↵ belongs to the surface).
 *
 * BUTTONS — the pointer/keyboard split (owner, keyboard round 2026-10-10):
 * a mouse click on a transcript control (a thinking toggle, a copy button)
 * leaves focus ON that button; the learner's next Enter must SUBMIT, not
 * re-activate the toggle — the report that born this rule. But two button
 * populations keep native Enter-activates:
 *   1. KEYBOARD-focused buttons — :focus-visible means focus arrived by
 *      keyboard (the arrow-walked menus; Tab is dead app-wide, so this
 *      only happens inside overlays);
 *   2. buttons inside an OPEN OVERLAY — menus walk focus with arrows and
 *      Enter activates the walked button natively (menu-shell's contract),
 *      dialogs are their own surfaced layer (the ONE-ESC LAW's layers).
 * The pointer-clicked transcript button fails both tests → Enter is ours
 * (preventDefault also suppresses the browser's default activation, so
 * the toggle does not fire underneath the submit).
 *
 * The submit callbacks self-guard (empty thinking / canSubmit) — this hook
 * never checks answer validity, only focus honesty.
 */

import { useEffect, useRef, type RefObject } from "react";
import { useOptionalInteractionLayers } from "./interaction-layers";
import { isInteractionScopeEligible } from "./plugin-input-focus";
import { pluginQuestionKeySuppressed, composingQuestionKey } from "./plugin-question-keys";
import { isTypingSurface } from "@/src/core";
import { rightPanelOrigin } from "./right-panel-state";
import { isFocusedThinSelectKey } from "./thin-select-keys";

/** A PHYSICAL keyboard has been used (owner, M13e: a tablet with a keyboard attached, like the Tab S10+ with its
 *  Book Cover Keyboard, behaves like a PC for Enter). The soft keyboard (an IME) reports "Unidentified" or no
 *  `code`, or composes; a hardware key carries a `code` ("KeyA", "Enter") and a real `key`. Latched for the page:
 *  one real key press flips it, and `data-lh-keyboard` on <html> lets CSS show the Enter hint again. */
let hardwareKeyboard = false;

/** Feed it every keydown (the window-level capture listener below does). */
export function noteKeydown(e: { key: string; code?: string; keyCode?: number; isComposing?: boolean }): void {
	if (hardwareKeyboard) return;
	// only a printable letter or digit with its physical code: a soft keyboard may still report a code for Enter or
	// Backspace, and it reports keyCode 229 while composing
	if (e.key.length !== 1 || !/^(Key|Digit)/.test(e.code ?? "") || e.keyCode === 229 || e.isComposing === true) return;
	hardwareKeyboard = true;
	try {
		document.documentElement.dataset.lhKeyboard = "hardware";
	} catch {
		// no document (SSR, a test host): the flag alone is enough
	}
}

export function hasHardwareKeyboard(): boolean {
	return hardwareKeyboard;
}

/** For tests: forget the latch. */
export function resetHardwareKeyboard(): void {
	hardwareKeyboard = false;
	try {
		delete document.documentElement.dataset.lhKeyboard;
	} catch {
		// no document
	}
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
	window.addEventListener("keydown", (e) => noteKeydown(e), true);
}

/** Touch devices (M5, owner): the PRIMARY pointer is coarse. Read at event
 *  time — no hook, no re-render, no hydration question — and guarded for
 *  hosts without matchMedia (linkedom, SSR). A tablet with a keyboard
 *  attached counts as coarse only until a physical key is pressed (M13e);
 *  after that plain Enter sends there like on a PC. */
export function isCoarsePointer(): boolean {
	if (hardwareKeyboard) return false;
	try {
		return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
	} catch {
		return false;
	}
}

/** THE chord every text field shares: does this keydown SEND? Enter sends
 *  and Shift+Enter is a newline — except on a coarse pointer, where plain
 *  Enter is a newline too (the soft keyboard's return key) and the send
 *  button submits; ⌘/Ctrl+Enter sends everywhere. Pure given `coarse`. */
export function enterSends(
	e: { key: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean },
	coarse: boolean = isCoarsePointer(),
): boolean {
	if (e.key !== "Enter") return false;
	if (e.metaKey || e.ctrlKey) return true;
	return !e.shiftKey && !coarse;
}

/** Overlay roots whose buttons keep native Enter (hand-rolled menus mark
 *  themselves data-lh-menu; Radix poppers/dialogs carry their own attrs). */
const OVERLAY_ROOTS = '[data-lh-menu], [data-radix-popper-content-wrapper], [role="menu"], [role="dialog"]';

/** The control whose focus came from the pointer. :focus-visible cannot tell: Chrome turns it on for the focused control at the
 *  very keydown that is being judged, so a clicked option looked keyboard-focused and kept Enter (2026-12-23). */
let pointerFocused: Element | null = null;
let lastInput: "pointer" | "keyboard" = "keyboard";

/** Follows what brings the focus where it is; attached to the window below, and by tests to theirs. */
export function trackFocusOrigin(win: Pick<Window, "addEventListener" | "document">): void {
	win.addEventListener("pointerdown", () => { lastInput = "pointer"; }, true);
	win.addEventListener("keydown", (e) => { if (e.key !== "Enter" && e.key !== " ") lastInput = "keyboard"; }, true);
	win.addEventListener("focusin", (e) => { pointerFocused = lastInput === "pointer" ? (e.target as Element | null) : null; }, true);
	// a click on a control that already had the focus brings no focusin
	win.addEventListener("click", (e) => { if (e.detail > 0) pointerFocused = win.document.activeElement; }, true);
}
if (typeof window !== "undefined" && typeof window.addEventListener === "function") trackFocusOrigin(window);

function hasKeyboardFocus(el: HTMLElement): boolean {
	if (el === pointerFocused) return false;
	// A selector engine without the pseudo (linkedom in tests) degrades
	// to pointer focus rather than throwing on every Enter.
	try { return el.matches(":focus-visible"); }
	catch { return false; }
}

/** A keyboard-walked button activates; an open overlay owns its buttons. */
export function buttonKeepsNativeEnter(el: HTMLElement): boolean {
	return hasKeyboardFocus(el) || !!el.closest(OVERLAY_ROOTS);
}

/** Scope the keyboard exemption to host transcript disclosures, not every
 *  native details element elsewhere in the app or in a plugin body. */
export function transcriptSummaryKeepsNativeEnter(el: HTMLElement | null): boolean {
	return el?.tagName === "SUMMARY" && el.hasAttribute("data-transcript-summary") && hasKeyboardFocus(el);
}

export function toolPayloadOwnsEnter(el: HTMLElement | null): boolean {
	return !!el?.hasAttribute("data-tool-payload") && hasKeyboardFocus(el);
}

/** Mount-scoped: while the dock is mounted (a problem/question is active),
 *  plain Enter submits unless a focused control owns it. A listener with nothing to do right now passes `enabled: false`:
 *  it must leave the key alone, or it takes it from the box that is waiting for it (2026-12-23: Continue and Submit). */
export function useEnterSubmits(submit: () => void, scopeRef?: RefObject<HTMLElement | null>, enabled = true): void {
	const controller = useOptionalInteractionLayers();
	const submitRef = useRef(submit);
	submitRef.current = submit;
	const enabledRef = useRef(enabled);
	enabledRef.current = enabled;
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (!enabledRef.current) return;
			if (e.key !== "Enter" || e.defaultPrevented || rightPanelOrigin(e.target) || pluginQuestionKeySuppressed(e) || composingQuestionKey(e)) return;
			if (!isInteractionScopeEligible(scopeRef ? scopeRef.current : document.body, controller)) return;
			if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
			if (isTypingSurface(e) || isFocusedThinSelectKey(e, controller)) return;
			const target = e.target as HTMLElement | null;
			if ((target?.tagName === "BUTTON" && buttonKeepsNativeEnter(target)) || transcriptSummaryKeepsNativeEnter(target) || toolPayloadOwnsEnter(target)) return;
			e.preventDefault();
			submitRef.current();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [controller, scopeRef]);
}
