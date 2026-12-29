/** What gives way on a phone (2026-12-29): the side panel to Back, and the bottom bar to the keyboard. */
import React, { act, useMemo, useRef } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DemoOutputCard } from "../components/artifacts/demo-card";
import { ChatActionsContext } from "../components/chat-actions";
import { findCurrentSurfaceBoundary } from "../components/plugin-surface-targets";
import { SurfaceRegion, usePageSurfaceBoundary } from "../components/plugin-surfaces";
import { RightPanelRegion } from "../components/right-panel";
import { createKeyboardRoom } from "../components/shell/keyboard-room";
import { mountPluginChrome } from "./helpers/plugin-chrome";

const output = { title: "Oscillator", html: "<!doctype html><body></body>", tested: true };

function Session({ id = "first" }: { id?: string }) {
	const body = useRef<HTMLDivElement>(null), frame = useRef<HTMLDivElement>(null), region = useRef<HTMLElement>(null);
	const surfaceTarget = usePageSurfaceBoundary({ active: true, viewKey: id, panelView: ["session", id], bodyRef: body, frameRef: frame, panelRef: region });
	const actions = useMemo(() => ({ chatId: id, syncFromServer: async () => {}, sendText() {}, openSetup() {}, surfaceTarget }), [id, surfaceTarget]);
	return <div ref={frame} data-page-frame=""><div ref={body} data-page-main-body="" data-testid="transcript">
		<ChatActionsContext.Provider value={actions}>{id === "first" && <DemoOutputCard output={output} messageId="steer_j1" />}</ChatActionsContext.Provider>
		<SurfaceRegion target={surfaceTarget} />
	</div><RightPanelRegion regionRef={region} /></div>;
}

describe("the side panel on a phone", () => {
	it("closes on Back where it covers the page, and Back goes on once it is closed", async () => {
		const fixture = await mountPluginChrome({ activate() {} }, <Session />);
		try {
			const { document, click } = fixture;
			const view = document.defaultView!;
			const panel = () => findCurrentSurfaceBoundary(document)!.rightPanel!;
			const back = async () => {
				const detail = { handled: false };
				await act(async () => { view.dispatchEvent(new (view as unknown as { CustomEvent: typeof CustomEvent }).CustomEvent("lh:back", { detail })); });
				return detail.handled;
			};
			await click(document.querySelector<HTMLElement>("[data-page-widget-pin]")!);
			assert.equal(panel().getSnapshot().visible, true);

			Object.defineProperty(view, "innerWidth", { configurable: true, value: 1280 });
			assert.equal(await back(), false, "beside the page it stays, and Back is the page's");
			assert.equal(panel().getSnapshot().visible, true);

			Object.defineProperty(view, "innerWidth", { configurable: true, value: 412 });
			assert.equal(await back(), true);
			assert.equal(panel().getSnapshot().visible, false);
			assert.equal(panel().getLayout().entries.length, 1, "its tab is kept");
			assert.equal(await back(), false);
		} finally { await fixture.close(); }
	});

	it("is closed when a session opens again on a phone, and open elsewhere", async () => {
		for (const phone of [true, false]) {
			const fixture = await mountPluginChrome({ activate() {} }, <Session />);
			try {
				const { document, click, render } = fixture;
				const panel = () => findCurrentSurfaceBoundary(document)!.rightPanel!;
				await click(document.querySelector<HTMLElement>("[data-page-widget-pin]")!);
				Object.defineProperty(document.defaultView!, "matchMedia", { configurable: true, value: (query: string) => ({ matches: phone && query.includes("700px"), addEventListener() {}, removeEventListener() {} }) });
				await render(<Session id="other" />);
				await render(<Session />);
				assert.equal(panel().getSnapshot().visible, !phone, phone ? "phone" : "computer");
				assert.equal(panel().getLayout().entries.length, 1);
			} finally { await fixture.close(); }
		}
	});
});

describe("the keyboard", () => {
	it("is open when a text field has the focus and the window got much lower at the same width", () => {
		const open = createKeyboardRoom();
		assert.equal(open(426, 952, false), false);
		assert.equal(open(426, 952, true), false, "the field has the focus, the keyboard is still coming");
		assert.equal(open(426, 539, true), true);
		assert.equal(open(426, 539, false), false, "low without a field: a split screen");
		assert.equal(open(426, 900, true), false, "an address bar");
		assert.equal(open(952, 426, true), false, "turned on its side");
	});
});
