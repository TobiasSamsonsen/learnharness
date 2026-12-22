import React, { act } from "react";
(globalThis as { React?: typeof React }).React = React;
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { Leave } from "../components/motion/leave.tsx";
import { arrivePage, goBack, grow, leavePage, notePress, turnOf } from "../components/motion/page-turn.ts";
import { growOrigin } from "../components/ui/grow-origin.ts";

// docs/motion-plan.md: what comes in also goes out, and what is leaving is out of the way at once.

const dom = parseHTML("<html><body></body></html>");
Object.assign(globalThis, { window: dom.window, document: dom.document, Element: dom.window.Element, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });

/** The way out of the panel, finished by the test. */
let finish: (() => void) | null = null;
let host: HTMLElement;
let root: Root;
const animates = (on: boolean) => {
	(dom.window.HTMLElement.prototype as unknown as { getAnimations?: () => unknown[] }).getAnimations = on
		? () => [{ finished: new Promise<void>((r) => { finish = r; }) }]
		: undefined;
};
const show = (open: boolean, text = "Problem") => act(async () => root.render(<Leave>{open && <aside data-motion="left" data-ink-hole="" role="note">{text}</aside>}</Leave>));
const panel = () => host.querySelector("aside");

beforeEach(() => {
	animates(true);
	finish = null;
	host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

describe("a panel that goes away", () => {
	it("stays as an inert picture without its touch hole until its way out is done", async () => {
		await show(false);
		await show(true);
		assert.equal(panel()?.hasAttribute("data-still"), false);
		await show(false);
		assert.equal(panel()?.textContent, "Problem");
		assert.ok(panel()!.hasAttribute("data-leaving"));
		assert.equal(panel()!.hasAttribute("data-ink-hole"), false);
		assert.equal(panel()!.getAttribute("role"), null);
		await act(async () => finish!());
		assert.equal(panel(), null);
	});
	it("comes back as the same element when it is opened again on its way out", async () => {
		await show(false);
		await show(true);
		const before = panel();
		await show(false);
		await show(true, "Again");
		assert.equal(panel(), before);
		assert.equal(panel()!.hasAttribute("data-leaving"), false);
		assert.ok(panel()!.hasAttribute("data-ink-hole"));
		await act(async () => finish!());
		assert.equal(panel()?.textContent, "Again");
	});
	it("does not move in by itself when it was there from the start, and still goes out", async () => {
		await show(true);
		assert.ok(panel()!.hasAttribute("data-still"));
		await show(false);
		assert.equal(panel()!.hasAttribute("data-still"), false);
		assert.ok(panel()!.hasAttribute("data-leaving"));
	});
	it("is gone at once where nothing animates", async () => {
		animates(false);
		await show(true);
		await show(false);
		assert.equal(panel(), null);
	});
});

describe("from page to page", () => {
	it("reads the way from the two addresses", () => {
		assert.equal(turnOf("/", "/courses"), "across");
		assert.equal(turnOf("/courses", "/course/c1"), "in");
		assert.equal(turnOf("/course/c1", "/chat/s1"), "in");
		assert.equal(turnOf("/chat/s1", "/"), "out");
		assert.equal(turnOf("/chat/s1", "/chat/s2"), "across");
		assert.equal(turnOf("/chat/new", "/chat/s1"), "in");
	});

	const rect = (el: Element, top: number) => { (el as unknown as { getBoundingClientRect: () => object }).getBoundingClientRect = () => ({ top, bottom: top + 80, left: 0, right: 300, width: 300, height: 80 }); };
	const list = (top = 100) => {
		host.innerHTML = '<div data-page="list"><a data-opens="learn:x">Lesson</a><a data-opens="/chat/s2">Session</a><button>Other</button></div>';
		for (const el of host.querySelectorAll("[data-opens]")) rect(el, top);
	};
	const session = () => { host.innerHTML = '<div data-page="session"></div>'; };
	const named = () => [...host.querySelectorAll<HTMLElement>("*")].filter((el) => el.style.getPropertyValue("view-transition-name") === "lh-open").map((el) => el.textContent || el.dataset.page);
	Object.assign(dom.window, { innerHeight: 800, innerWidth: 400 });

	it("grows the page from the pressed card, and shrinks it into the same card on the way back", () => {
		list();
		notePress(host.querySelector('[data-opens="learn:x"]'));
		leavePage("/", "/chat/s1");
		assert.deepEqual(named(), ["Lesson"]);
		session();
		arrivePage("/", "/chat/s1");
		assert.deepEqual(named(), ["session"]);
		leavePage("/chat/s1", "/");
		assert.deepEqual(named(), ["session"]);
		list();
		arrivePage("/chat/s1", "/");
		assert.deepEqual(named(), ["Lesson"]);
	});
	it("slides when no card was pressed, and when the card is not on screen any more", () => {
		list();
		notePress(host.querySelector("button"));
		leavePage("/", "/chat/s2");
		assert.deepEqual(named(), []);
		session();
		arrivePage("/", "/chat/s2");
		leavePage("/chat/s2", "/");
		list(900);
		arrivePage("/chat/s2", "/");
		assert.deepEqual(named(), []);
		assert.equal(document.documentElement.dataset.card, undefined);
	});
	it("tells Next about Back a moment later, once, with the newest place", async () => {
		const g = globalThis as Record<string, unknown>;
		const heard: unknown[] = [];
		const target = new EventTarget();
		const old = { window: g.window, PopStateEvent: g.PopStateEvent };
		const history = { state: { __NA: true, at: "list" } };
		g.window = Object.assign(target, { location: { pathname: "/" }, history, matchMedia: () => ({ matches: false }) });
		g.PopStateEvent = class extends Event { state: unknown; constructor(type: string, init: { state: unknown }) { super(type); this.state = init.state; } };
		target.addEventListener("popstate", (e) => goBack(e, "/chat/s2"), true);
		target.addEventListener("popstate", (e) => { heard.push((e as unknown as { state: { at: string } }).state.at); });
		try {
			target.dispatchEvent(new Event("popstate"));
			history.state = { __NA: true, at: "further" };
			target.dispatchEvent(new Event("popstate"));
			assert.deepEqual(heard, []);
			await new Promise((r) => setTimeout(r, 20));
			assert.deepEqual(heard, ["further"]);
		} finally {
			Object.assign(g, old);
		}
	});
	it("grows one thing into another on the same page, and only makes the change where nothing can move", async () => {
		const small = document.createElement("i"), large = document.createElement("b");
		small.textContent = "small"; large.textContent = "large";
		host.append(small, large);
		for (const el of [small, large]) rect(el, 100);
		const log: unknown[] = [];
		await grow("in", "part", small, () => large, () => { log.push("made", named()); });
		assert.deepEqual(log, ["made", []]);
		Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
		let finish = () => {};
		Object.assign(document, { startViewTransition: (cb: () => void) => { log.push(named()); cb(); return { finished: new Promise<void>((r) => { finish = r; }), ready: Promise.resolve(), updateCallbackDone: Promise.resolve() }; } });
		log.length = 0;
		await grow("in", "part", small, () => large, () => { log.push(named()); });
		assert.deepEqual(log, [["small"], []]);
		assert.deepEqual(named(), ["large"]);
		assert.equal(document.documentElement.dataset.grow, "part");
		finish();
		await new Promise((r) => setTimeout(r, 0));
		assert.deepEqual(named(), []);
		assert.equal(document.documentElement.dataset.turn, undefined);
		delete (document as unknown as Record<string, unknown>).startViewTransition;
	});
	it("names nothing between the main places", () => {
		list();
		leavePage("/", "/courses");
		assert.equal(document.documentElement.dataset.turn, "across");
		arrivePage("/", "/courses");
		assert.deepEqual(named(), []);
	});
});

describe("a menu grows from what opened it", () => {
	const box = { left: 100, top: 200, width: 300, height: 400 };
	it("from its top under a button, from its bottom above one", () => {
		assert.equal(growOrigin({ left: 110, right: 150, top: 160, bottom: 190 }, box), "30px 0%");
		assert.equal(growOrigin({ left: 110, right: 150, top: 610, bottom: 640 }, box), "30px 100%");
	});
	it("from its nearest side when the button is beyond it", () => {
		assert.equal(growOrigin({ left: 0, right: 40, top: 160, bottom: 190 }, box), "0px 0%");
		assert.equal(growOrigin({ left: 900, right: 940, top: 160, bottom: 190 }, box), "300px 0%");
	});
});
