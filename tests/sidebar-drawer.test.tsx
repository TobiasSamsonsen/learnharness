/**
 * The sessions panel's state (2026-12-22: the drawer that used to be the sidebar): closed when a page loads, opened by
 * Mod+B or the search shortcut, never remembered between visits, and closed by leading somewhere.
 */
import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { test, afterEach } from "node:test";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { kbdEventForAction } from "../src/core/keyboard.ts";
import { SidebarProvider, useSidebar } from "../components/sidebar.tsx";

const dom = parseHTML("<html><body></body></html>");
const writes: string[] = [];
Object.assign(globalThis, {
	window: dom.window,
	document: dom.document,
	Element: dom.window.Element,
	HTMLElement: dom.window.HTMLElement,
	CustomEvent: dom.window.CustomEvent,
	IS_REACT_ACT_ENVIRONMENT: true,
	localStorage: { getItem: () => "1", setItem: (k: string) => writes.push(k) },
});

let ctx: ReturnType<typeof useSidebar>;
function Probe() {
	ctx = useSidebar();
	return null;
}
let root: Root | undefined, host: HTMLDivElement | undefined;
async function mount() {
	host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
	await act(async () => root!.render(<SidebarProvider><Probe /></SidebarProvider>));
}
afterEach(async () => {
	await act(async () => root?.unmount());
	host?.remove();
	root = host = undefined;
	writes.length = 0;
});
const press = (action: "toggle-sidebar" | "sessions-search") => act(async () => { window.dispatchEvent(new CustomEvent(kbdEventForAction(action))); });

test("closed on load whatever an older version stored, and nothing is stored", async () => {
	await mount();
	assert.equal(ctx.open, false);
	await act(async () => ctx.toggle());
	assert.equal(ctx.open, true);
	assert.deepEqual(writes, []);
});

test("Mod+B opens it and closes it again", async () => {
	await mount();
	await press("toggle-sidebar");
	assert.equal(ctx.open, true);
	await press("toggle-sidebar");
	assert.equal(ctx.open, false);
});

test("the search shortcut opens it and asks for the cursor each time, also when it is already open", async () => {
	await mount();
	await press("sessions-search");
	assert.equal(ctx.open, true);
	const first = ctx.searchAsk;
	await press("sessions-search");
	assert.equal(ctx.open, true, "a second press never closes it");
	assert.equal(ctx.searchAsk, first + 1);
});

test("close closes, and closing twice is fine", async () => {
	await mount();
	await act(async () => ctx.toggle());
	await act(async () => ctx.close());
	await act(async () => ctx.close());
	assert.equal(ctx.open, false);
});
