import React, { useMemo, useRef } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { it } from "node:test";
import { DemoOutputCard } from "../components/artifacts/demo-card";
import { ChatActionsContext } from "../components/chat-actions";
import { findCurrentSurfaceBoundary } from "../components/plugin-surface-targets";
import { SurfaceRegion, usePageSurfaceBoundary } from "../components/plugin-surfaces";
import { RightPanelRegion, RightPanelRevealButton } from "../components/right-panel";
import { mountPluginChrome } from "./helpers/plugin-chrome";

const output = { title: "Oscillator", html: "<!doctype html><body><button>Demo control</button></body>", tested: true };

function Session({ id = "first", cards = 1 }: { id?: string; cards?: number }) {
	const body = useRef<HTMLDivElement>(null), frame = useRef<HTMLDivElement>(null), region = useRef<HTMLElement>(null);
	const surfaceTarget = usePageSurfaceBoundary({ active: true, viewKey: id, panelView: ["session", id], bodyRef: body, frameRef: frame, panelRef: region });
	const actions = useMemo(() => ({ chatId: id, syncFromServer: async () => {}, sendText() {}, openSetup() {}, surfaceTarget }), [id, surfaceTarget]);
	return <div ref={frame} data-page-frame=""><div><RightPanelRevealButton target={surfaceTarget} />
		<div ref={body} data-page-main-body="" data-testid="transcript">
			<ChatActionsContext.Provider value={actions}>
				{id === "first" && Array.from({ length: cards }, (_, i) => <DemoOutputCard key={i} output={output} messageId="steer_j1" />)}
			</ChatActionsContext.Provider>
			<SurfaceRegion target={surfaceTarget} />
		</div>
	</div><RightPanelRegion regionRef={region} /></div>;
}
const pin = '[data-testid="transcript"] [data-page-widget-pin]';
const inPanel = '[data-right-panel] [data-testid="demo-iframe"]';
const inline = '[data-testid="transcript"] [data-testid="demo-iframe"]';

it("pins the live demo to the side and brings the same one back", async () => {
	const fixture = await mountPluginChrome({ activate() {} }, <Session />);
	try {
		const { document, click, render } = fixture;
		const get = (selector: string) => document.querySelector<HTMLElement>(selector)!;
		const saved = () => findCurrentSurfaceBoundary(document)!.rightPanel!.getLayout().entries;
		const demo = get(inline);
		assert.ok(demo, "a demo runs inline by default");
		assert.equal(document.querySelector('[data-testid="demo-pinned"]'), null);

		await click(get(pin));
		assert.equal(get(inPanel), demo);
		assert.equal(demo.getAttribute("scrolling"), "auto");
		assert.deepEqual(saved(), [{ id: ["native-demo", "steer_j1"] }]);

		await click(get('[data-testid="demo-show-inline"]'));
		assert.equal(get(inline), demo);
		assert.equal(demo.getAttribute("scrolling"), "no");
		assert.deepEqual(saved(), []);

		await click(get(pin));
		await click(get('[aria-label="Close Oscillator"]'));
		assert.equal(get(inline), demo, "closing the tab puts the demo back");

		await click(get(pin));
		await render(<Session id="other" />);
		assert.equal(document.querySelectorAll("iframe").length, 0, "no demo follows into another session");
		await render(<Session />);
		assert.ok(get(inPanel), "the tab is back on return");
		assert.equal(document.querySelectorAll("iframe").length, 1);
	} finally { await fixture.close(); }
});

it("gives a demo shown twice one tab", async () => {
	const fixture = await mountPluginChrome({ activate() {} }, <Session cards={2} />);
	try {
		const { document, click } = fixture;
		await click(document.querySelector<HTMLElement>(pin)!);
		await click(document.querySelector<HTMLElement>(pin)!);
		assert.equal(document.querySelectorAll(inPanel).length, 1);
		assert.equal(document.querySelectorAll(inline).length, 1);
	} finally { await fixture.close(); }
});
