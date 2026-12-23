import React, { act } from "react";
(globalThis as { React?: typeof React }).React = React;
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { useLearnerImageClipboard } from "../components/learner-image-clipboard.tsx";
import { AttachmentTray } from "../components/workspace/page-attachments.tsx";

// Pictures are attachments to the answer (owner, 2026-12-23): a paste with nothing in focus reaches the open answer's tray.

const dom = parseHTML("<html><body></body></html>");
Object.assign(globalThis, { window: dom.window, document: dom.document, Element: dom.window.Element, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
function Answer({ enabled }: { enabled: boolean }) {
	const clipboard = useLearnerImageClipboard(enabled, undefined, undefined, true);
	return <AttachmentTray clipboard={clipboard} photo={null} onRemovePhoto={() => {}} />;
}
const mount = async (enabled: boolean) => {
	host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
	await act(async () => root.render(<Answer enabled={enabled} />));
};
afterEach(async () => { await act(async () => root.unmount()); document.body.innerHTML = ""; });
const paste = async (target: EventTarget, ...names: string[]) => {
	const files = names.map((name) => new File([new Uint8Array([1])], name, { type: "image/png" }));
	const event = Object.assign(new dom.window.Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { files, items: [] } });
	await act(async () => { target.dispatchEvent(event as unknown as Event); });
};
const tray = () => document.querySelector('[data-testid="attachment-tray"]')?.textContent ?? "";

test("screenshots pasted with nothing in focus are attached to the open answer, and add up", async () => {
	await mount(true);
	assert.equal(tray(), "");
	await paste(document.body, "a.png", "b.png");
	assert.match(tray(), /Attached to your answer · 2 images/);
	await paste(document.body, "c.png");
	assert.match(tray(), /3 images/);
});

test("a paste in another field, behind a dialog, or with no open answer is left alone", async () => {
	await mount(true);
	const field = document.createElement("textarea");
	document.body.append(field);
	await paste(field, "a.png");
	assert.equal(tray(), "");
	const dialog = document.createElement("div");
	dialog.setAttribute("aria-modal", "true");
	document.body.append(dialog);
	await paste(document.body, "a.png");
	assert.equal(tray(), "");
	dialog.remove();
	await act(async () => root.unmount());
	await mount(false);
	await paste(document.body, "a.png");
	assert.equal(tray(), "");
});
