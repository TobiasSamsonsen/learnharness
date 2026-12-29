/**
 * The course title while the window changes width (components/fit-title-input.tsx). Its own scrollbar takes width: measured
 * with the bar, the size shrinks and the bar goes; measured without, it grows and the bar is back. React stops such a loop
 * by taking the page down (2026-12-29).
 */
import React, { act } from "react";
(globalThis as { React?: typeof React }).React = React;
import assert from "node:assert/strict";
import { it } from "node:test";
import { parseHTML } from "linkedom";

const dom = parseHTML("<html><body></body></html>");
let resized = () => {};
Object.assign(globalThis, {
	window: dom.window, self: dom.window, document: dom.document, Element: dom.window.Element, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true,
	getComputedStyle: () => ({ fontStyle: "normal", fontWeight: "400", fontFamily: "serif", paddingLeft: "0", paddingRight: "0" }),
	ResizeObserver: class { constructor(fn: () => void) { resized = fn; } observe() {} disconnect() {} },
});
const { createRoot } = await import("react-dom/client");
const { FitTitleInput, fitFontPx } = await import("../components/fit-title-input.tsx");

/** The title's width at the largest size, and the width of a scrollbar. */
const TEXT = 240;
const BAR = 8;

it("settles on one size when the field gets narrower and wider", async () => {
	let room = 212;
	const create = dom.document.createElement.bind(dom.document);
	dom.document.createElement = ((tag: string) => {
		if (tag === "canvas") return { getContext: () => ({ measureText: () => ({ width: TEXT }) }) };
		const el = create(tag);
		if (tag !== "textarea") return el;
		const line = () => parseFloat(el.style.fontSize) * 1.25;
		// the bar is there while one line is taller than the height the field was last given
		const bar = () => el.style.overflowY !== "hidden" && parseFloat(el.style.height) < line();
		Object.defineProperty(el, "clientWidth", { get: () => room - (bar() ? BAR : 0) });
		Object.defineProperty(el, "scrollHeight", { get: line });
		return el;
	}) as typeof dom.document.createElement;

	const host = create("div") as unknown as HTMLElement;
	dom.document.body.append(host as never);
	const root = createRoot(host);
	const size = () => parseFloat((host.querySelector("textarea") as HTMLTextAreaElement).style.fontSize);
	await act(async () => root.render(<FitTitleInput value="Linear Algebra" onChange={() => {}} />));
	for (const width of [160, 212, 180, 212]) {
		room = width;
		await act(async () => resized());
		assert.equal(size(), fitFontPx(TEXT, width - 2), `at ${width} px`);
	}
	await act(async () => root.unmount());
});
