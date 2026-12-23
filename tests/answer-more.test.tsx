import React, { act } from "react";
(globalThis as { React?: typeof React }).React = React;
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { AnswerMore } from "../components/answer-more.tsx";
import { InteractionLayersProvider } from "../components/interaction-layers.tsx";
import { trackFocusOrigin, useEnterSubmits } from "../components/enter-submits.ts";
import { providerMessage } from "../components/turn-error.tsx";
import { shownWithReply } from "../components/workspace/work-reply.ts";

// The answer box's + menu, and the pieces of the 2026-12-23 audit that a page can break without a render test noticing.

const dom = parseHTML("<html><body></body></html>");
Object.assign(globalThis, { window: dom.window, document: dom.document, Element: dom.window.Element, Node: dom.window.Node,
	HTMLElement: dom.window.HTMLElement, CustomEvent: dom.window.CustomEvent, cancelAnimationFrame: clearTimeout, IS_REACT_ACT_ENVIRONMENT: true });

let host: HTMLElement;
let root: Root;
const mount = async (ui: React.ReactNode) => {
	host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
	await act(async () => root.render(<InteractionLayersProvider>{ui}</InteractionLayersProvider>));
};
afterEach(async () => { if (host?.isConnected) { await act(async () => root.unmount()); host.remove(); } });
const el = (testid: string) => document.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
const fire = (node: EventTarget, type: string, extra: object = {}) => act(async () => { node.dispatchEvent(Object.assign(new dom.window.Event(type, { bubbles: true, cancelable: true }), extra)); });

test("the + menu closes on a press outside and stays on a press inside; a pick closes it and runs", async () => {
	let picked = 0;
	await mount(<AnswerMore ways={[{ testid: "way", label: "Add an image", icon: null, onPick: () => { picked++; } }]} />);
	await fire(el("answer-more")!, "click");
	assert.ok(el("way"));
	await fire(el("way")!, "pointerdown");
	assert.ok(el("way"), "a press inside keeps it");
	await fire(document.body, "pointerdown");
	assert.equal(el("way"), null, "a press outside closes it");
	await fire(el("answer-more")!, "click");
	await fire(el("way")!, "click");
	assert.equal(picked, 1);
	assert.equal(el("way"), null);
});

test("an Enter listener with nothing to do leaves the key to the box that waits for it", async () => {
	const got: string[] = [];
	const Listener = ({ name, enabled }: { name: string; enabled: boolean }) => { useEnterSubmits(() => { got.push(name); }, undefined, enabled); return null; };
	await mount(<><Listener name="page" enabled={false} /><Listener name="box" enabled /></>);
	await fire(document.body, "keydown", { key: "Enter" });
	assert.deepEqual(got, ["box"]);
});

test("Enter submits after a click on an option, though the browser calls that option keyboard-focused by then", async () => {
	trackFocusOrigin(dom.window as unknown as Window);
	let sent = 0;
	const Box = () => { useEnterSubmits(() => { sent++; }); return <button type="button" data-testid="option">A</button>; };
	await mount(<Box />);
	const option = el("option")!;
	option.matches = (() => true) as typeof option.matches; // what Chrome answers for :focus-visible at the keydown
	await fire(option, "pointerdown");
	await fire(option, "focusin");
	await fire(option, "keydown", { key: "Enter" });
	assert.equal(sent, 1, "a clicked option leaves Enter to the answer");
	await fire(option, "keydown", { key: "ArrowDown" });
	await fire(option, "focusin");
	await fire(option, "keydown", { key: "Enter" });
	assert.equal(sent, 1, "one reached by the keyboard keeps it");
});

test("the sentence inside a provider's JSON error is what the learner reads", () => {
	assert.equal(providerMessage('400 {"error":{"message":"The model is overloaded."}}'), "The model is overloaded.");
	assert.equal(providerMessage('{"error":"No such model"}'), "No such model");
	assert.equal(providerMessage("plain words"), null);
	assert.equal(providerMessage("{not json}"), null);
});

test("the pictures shown with a reply are those since the newest work on that problem", () => {
	const work = { type: "data-practice-thinking", data: { problemCallId: "p", text: "x" } };
	const image = (id: string) => ({ type: "tool-show_image", state: "output-available", toolCallId: id });
	const messages = [
		{ role: "user", parts: [work] }, { role: "assistant", parts: [image("old")] },
		{ role: "user", parts: [work] }, { role: "assistant", parts: [image("a"), { ...image("b"), type: "tool-demo" }, { type: "tool-read" }] },
	];
	assert.deepEqual(shownWithReply(messages, "p").map((p) => (p as { toolCallId?: string }).toolCallId), ["a", "b"]);
});
