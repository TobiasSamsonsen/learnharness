"use client";

/**
 * ENTER SUBMITS from anywhere on the page (owner round 6, 2026-10-05): the
 * learner dictates into a field without ever focusing it.
 *
 * One window listener decides, after every focused control's own handler and
 * only for an Enter nothing has claimed:
 * - dialogs and menus keep native Enter;
 * - typing surfaces keep their Enter;
 * - a keyboard-focused control activates;
 * - otherwise the page's main action runs: open the waiting check, else
 *   submit the open question or practice, else what the composer would do.
 * A mouse-focused control is never pressed by Enter.
 */

import { useEffect, useRef, type RefObject } from "react";
import { keyOrigin, isTypingSurface } from "@/src/core";
import { isKeyboardFocused, isInDialogOrMenu, trackFocusOrigin } from "./focus-origin";
import { claimHeldKey, trackHeldKeys } from "./held-keys";
import { useOptionalInteractionLayers, type InteractionLayersController } from "./interaction-layers";
import { isShownOnPage } from "./plugin-input-focus";
import { pluginQuestionKeySuppressed, composingQuestionKey } from "./plugin-question-keys";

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

const CONTROLS = "button, summary, a[href], area[href], input, select, textarea, [tabindex]:not([tabindex='-1']), [data-tool-payload], " +
	["button", "link", "option", "checkbox", "radio", "switch", "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "slider", "treeitem", "gridcell", "combobox"]
		.map(role => `[role='${role}']`).join(", ");

/** The waiting check comes before the open question, and that before the composer. */
const RANKS = { open: 0, submit: 1, compose: 2 };
export interface EnterOptions {
	rank?: keyof typeof RANKS;
	/** Also answer Mod+Enter from outside a control. */
	modified?: boolean;
	enabled?: boolean;
}
interface MainAction extends Required<Omit<EnterOptions, "enabled">> {
	scope: () => HTMLElement | null;
	controller: InteractionLayersController | null;
	/** False when there is nothing to do; the event is then left alone. */
	run: () => boolean | void;
}
const actions = new Set<MainAction>();

/** The focused control, when the mouse put focus on it. */
export function mouseFocusedControl(event: KeyboardEvent): Element | null {
	const control = keyOrigin(event)?.closest?.(CONTROLS);
	if (!control || isInDialogOrMenu(control)) return null;
	return isTypingSurface(event) || isKeyboardFocused(control) ? null : control;
}

function onEnter(event: KeyboardEvent): void {
	if (event.key !== "Enter" || event.defaultPrevented || composingQuestionKey(event) || pluginQuestionKeySuppressed(event)) return;
	const origin = keyOrigin(event);
	if (isInDialogOrMenu(origin)) return;
	const mouse = !!mouseFocusedControl(event);
	if (mouse) event.preventDefault();
	if (event.repeat || event.altKey || event.shiftKey || isTypingSurface(event)) return;
	const control = origin?.closest?.(CONTROLS);
	const modified = event.metaKey || event.ctrlKey;
	// A keyboard-focused control activates itself.
	if (control && (!mouse || modified)) return;
	// A side question keeps its keys.
	if (origin?.closest?.('[data-testid="side-thread"]')) return;
	for (const action of [...actions].sort((a, b) => RANKS[a.rank] - RANKS[b.rank])) {
		if ((modified && !action.modified) || !isShownOnPage(action.scope(), action.controller)) continue;
		if (action.run() !== false) {
			event.preventDefault();
			claimHeldKey(event);
		}
		return;
	}
}

let installed: { win: Window; count: number; release: () => void } | null = null;

/** The app shell and every main action share one listener per window. */
export function installEnterDispatch(win: Window): () => void {
	if (installed?.win !== win) {
		installed?.release();
		const releases = [trackHeldKeys(win), trackFocusOrigin(win)];
		win.addEventListener("keydown", onEnter);
		installed = { win, count: 0, release: () => {
			win.removeEventListener("keydown", onEnter);
			for (const release of releases) release();
		} };
	}
	const mine = installed;
	mine.count++;
	return () => {
		if (--mine.count > 0 || installed !== mine) return;
		mine.release();
		installed = null;
	};
}

/** Mount-scoped: offer this surface's main action to Enter. */
export function useEnterSubmits(submit: () => boolean | void, scopeRef?: RefObject<HTMLElement | null>,
	{ rank = "submit", modified = false, enabled = true }: EnterOptions = {}): void {
	const controller = useOptionalInteractionLayers();
	const submitRef = useRef(submit);
	submitRef.current = submit;
	useEffect(() => {
		if (!enabled) return;
		const release = installEnterDispatch(window);
		const action: MainAction = { rank, modified, controller, run: () => submitRef.current(),
			scope: () => scopeRef ? scopeRef.current : document.body };
		actions.add(action);
		return () => { actions.delete(action); release(); };
	}, [controller, scopeRef, rank, modified, enabled]);
}
