import React, { act } from "react";
(globalThis as { React?: typeof React }).React = React;
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { Leave } from "../components/motion/leave.tsx";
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
