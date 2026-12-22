/**
 * Going from one page to the next (docs/motion-plan.md, K1 and K2). The browser animates a picture of the old page and the new
 * page under the names set here; the movements themselves are in globals.css (`::view-transition-*`). React asks just before
 * it takes the old page away (`leavePage`) and again when the new one stands (`arrivePage`), whatever started it: a press, a
 * shortcut, or Back, which does not say which way it goes. That is why the way is read from the two addresses.
 */

import { lessMotion } from "./less-motion.ts";

export type Turn = "in" | "out" | "across";

/** How far inside a page is: the main places, then a course, then a session. Pure. */
function depth(path: string): number {
	if (path.startsWith("/chat/") && path !== "/chat/new") return 2;
	return path.startsWith("/course/") ? 1 : 0;
}

/** Pure. */
export function turnOf(from: string, to: string): Turn {
	const way = depth(to) - depth(from);
	return way > 0 ? "in" : way < 0 ? "out" : "across";
}

/** The part that grows out of its card, and goes back into it. */
const NAME = "lh-open";
/** Longer than any page movement: the names must be gone before something else moves. */
const DONE_MS = 800;

let pressed: HTMLElement | null = null;
/** Which card a page was opened from, by the page's address: a card that starts a lesson does not know the lesson's. */
const openedFrom = new Map<string, string>();
let named: HTMLElement[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;

/** Remembers the card or row under the last press (`data-opens`). A press anywhere else forgets it. */
export function notePress(target: EventTarget | null): void {
	pressed = (target as Element | null)?.closest?.<HTMLElement>("[data-opens]") ?? null;
}

function onScreen(el: HTMLElement): boolean {
	const r = el.getBoundingClientRect();
	return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth;
}

function name(el: HTMLElement | null | undefined): void {
	if (!el) return;
	el.style.setProperty("view-transition-name", NAME);
	named.push(el);
}

function nameCard(card: HTMLElement | undefined): void {
	if (!card) return;
	name(card);
	document.documentElement.dataset.card = "";
}

function unname(): void {
	for (const el of named) el.style.removeProperty("view-transition-name");
	named = [];
}

function clear(): void {
	clearTimeout(timer);
	unname();
	delete document.documentElement.dataset.turn;
	delete document.documentElement.dataset.card;
}

const page = () => document.querySelector<HTMLElement>("[data-page]");

export function leavePage(from: string, to: string): void {
	clear();
	const turn = turnOf(from, to);
	document.documentElement.dataset.turn = turn;
	const card = pressed;
	pressed = null;
	if (turn === "out") name(page());
	if (turn !== "in") return;
	openedFrom.delete(to);
	if (!card?.isConnected || !onScreen(card)) return;
	openedFrom.set(to, card.dataset.opens!);
	nameCard(card);
}

export function arrivePage(from: string, to: string): void {
	const turn = turnOf(from, to);
	unname();
	if (turn === "in") name(page());
	if (turn === "out") {
		const cards = [...(page()?.querySelectorAll<HTMLElement>("[data-opens]") ?? [])].filter(onScreen);
		const key = openedFrom.get(from);
		nameCard(cards.find((el) => el.dataset.opens === key) ?? cards.find((el) => el.dataset.opens === from));
	}
	timer = setTimeout(clear, DONE_MS);
}

let replaying = false;
let waiting: ReturnType<typeof setTimeout> | undefined;

/**
 * Answers a `popstate` (Back, Forward), before Next does. While the browser's own event runs, React changes the page at once
 * and skips every movement; told a moment later, it moves like any other way to a page. `from` is the page on screen.
 */
export function goBack(event: Event, from: string): void {
	if (replaying || lessMotion() || window.location.pathname === from || !(window.history.state as { __NA?: boolean } | null)?.__NA) return;
	event.stopImmediatePropagation();
	clearTimeout(waiting);
	waiting = setTimeout(() => {
		replaying = true;
		// where the history stands now: it may have been pressed twice
		window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }));
		replaying = false;
	});
}
