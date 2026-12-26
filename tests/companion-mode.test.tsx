/**
 * Sketch or Lesson on the connected tablet (owner, 2026-12-26, docs/connect-a-tablet.md): what opens the pen page by itself, what
 * keeps it closed, and what each device tells the other.
 */

import React, { act, type ReactNode } from "react";
(globalThis as { React?: typeof React }).React = React;
import assert from "node:assert/strict";
import fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, afterEach, beforeEach, describe, it } from "node:test";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "lh-companion-mode-"));
process.env.LH_DATA_DIR = TMP;
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const dom = parseHTML("<html><body></body></html>");
const kept = new Map<string, string>();
const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
Object.assign(dom.window, { location: { pathname: "/chat/c1" }, innerWidth: 1200, matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }) });
Object.assign(globalThis, {
	window: dom.window, document: dom.document, Element: dom.window.Element, HTMLElement: dom.window.HTMLElement, CustomEvent: dom.window.CustomEvent,
	IS_REACT_ACT_ENVIRONMENT: true, localStorage: storage, sessionStorage: storage,
	requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0) as unknown as number, cancelAnimationFrame: (id: number) => clearTimeout(id),
	ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
});
(dom.window.HTMLElement.prototype as unknown as { getContext: () => null }).getContext = () => null;

const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
const { CompanionProvider } = await import("../components/companion-provider.tsx");
const { opensPen, TabletModeSwitch, useCannotDraw, useTabletPen } = await import("../components/companion-mode.tsx");
const { QuestionDock } = await import("../components/question-dock.tsx");
const { PracticeDock } = await import("../components/practice-dock.tsx");
const { NotifyHubProvider, createNotifyHub } = await import("../components/server-events.tsx");
const { InteractionLayersProvider } = await import("../components/interaction-layers.tsx");
const modeRoute = await import("../app/api/companion/mode/route.ts");
const server = await import("../src/server/companion.ts");
const events = await import("../src/core/events.ts");

type Sent = { url: string; body: Record<string, unknown> };
let sent: Sent[] = [];
let status: Record<string, unknown>;
let refuse = false;
let pushed: string[] = [];
const realFetch = globalThis.fetch;
let hub: ReturnType<typeof createNotifyHub>;
let host: HTMLElement;
let root: Root | undefined;

beforeEach(() => {
	sent = []; pushed = []; refuse = false; kept.clear();
	status = { active: true, hostName: "study-desk", port: 43123, addresses: [], pin: null, token: null, connectedCount: 1, focus: null, mode: "sketch" };
	hub = createNotifyHub();
	globalThis.fetch = (async (url: string, init?: RequestInit) => {
		if (init?.method === "POST") {
			sent.push({ url, body: JSON.parse(String(init.body)) as Record<string, unknown> });
			return refuse ? Response.json({}, { status: 500 }) : Response.json(status);
		}
		return url === "/api/companion" ? Response.json(status) : Response.json({}, { status: 404 });
	}) as never;
});
afterEach(async () => {
	await act(async () => root?.unmount());
	root = undefined;
	host?.remove();
	globalThis.fetch = realFetch;
});

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 15)); });
const has = (id: string) => dom.document.querySelector(`[data-testid="${id}"]`) !== null;
const click = async (id: string) => { await act(async () => (dom.document.querySelector(`[data-testid="${id}"]`) as HTMLElement).click()); await settle(); };
const tell = async (type: string, payload: unknown) => { await act(async () => hub.dispatch(type, JSON.stringify(payload))); await settle(); };

async function open(device: "tablet" | "computer", node: ReactNode) {
	Object.defineProperty(dom.document, "cookie", { value: device === "tablet" ? "lh_companion_role=tablet" : "", configurable: true });
	if (!root) {
		host = dom.document.createElement("div") as unknown as HTMLElement;
		dom.document.body.append(host as never);
		root = createRoot(host);
	}
	const router = { push: (to: string) => pushed.push(to), replace() {}, back() {}, forward() {}, refresh() {}, prefetch: async () => {} } as never;
	await act(async () => root!.render(
		<AppRouterContext.Provider value={router}><PathnameContext.Provider value="/chat/c1"><InteractionLayersProvider><NotifyHubProvider hub={hub}>
			<CompanionProvider><TabletModeSwitch />{node}</CompanionProvider>
		</NotifyHubProvider></InteractionLayersProvider></PathnameContext.Provider></AppRouterContext.Provider>,
	));
	await settle();
}

const quiz = { question: "Which planet is closest to the sun?", options: [{ label: "Venus" }, { label: "Mercury" }], correctAnswer: "Mercury", explanation: "It is." };
const Quiz = ({ id = "q1", expanded = true, onExpand = () => {} }: { id?: string; expanded?: boolean; onExpand?: () => void }) =>
	<QuestionDock toolName="quiz" toolCallId={id} input={quiz as never} expanded={expanded} reveal={!expanded} sketchAvailable dictationClaim={false} onExpand={onExpand} onSubmit={() => {}} />;
const Problem = ({ id = "p1", canDraw = true, pending = false }: { id?: string; canDraw?: boolean; pending?: boolean }) =>
	<PracticeDock problemCallId={id} input={{ statement: "Solve it." }} expanded onExpand={() => {}} onSubmit={() => {}} sketchAvailable={canDraw} sketchPending={pending} />;
const penPage = () => has("sketch-tool-pen");

describe("what opens with the pen (opensPen)", () => {
	const c = { tablet: true, mode: "sketch" as const, follow: true, computerKey: null, asked: null, closed: new Set<string>() };
	const item = { key: "k", canDraw: true, shown: true };
	it("follows the mode, the learner's X, the model and Following", () => {
		assert.equal(opensPen(c, item), true);
		assert.equal(opensPen({ ...c, mode: "lesson" }, item), false);
		assert.equal(opensPen({ ...c, mode: null }, item), false, "not known yet");
		assert.equal(opensPen({ ...c, tablet: false }, item), false);
		assert.equal(opensPen({ ...c, closed: new Set(["k"]) }, item), false);
		assert.equal(opensPen(c, { ...item, canDraw: false }), false);
		const folded = { ...item, shown: false };
		assert.equal(opensPen(c, folded), false, "a check still behind its button waits");
		assert.equal(opensPen({ ...c, computerKey: "k" }, folded), true, "until the computer opens it");
		assert.equal(opensPen({ ...c, computerKey: "k", follow: false }, folded), false);
		assert.equal(opensPen({ ...c, asked: "k", follow: false }, folded), true, "asked for on the computer");
	});
});

describe("the server keeps the mode", () => {
	const post = (body: unknown) => modeRoute.POST(new Request("http://127.0.0.1/api/companion/mode", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
	it("says every press, refuses what is no mode, and a new pairing starts in Sketch", async () => {
		const said: string[] = [];
		const off = events.subscribe((e) => { if (e.type === "companion-mode") said.push(e.mode); });
		try {
			assert.equal(server.companionStatus().mode, "sketch");
			assert.equal(((await (await post({ mode: "lesson" })).json()) as { mode: string }).mode, "lesson");
			await post({ mode: "lesson" });
			assert.deepEqual(said, ["lesson", "lesson"]);
			assert.equal((await post({ mode: "draw" })).status, 400);
			assert.equal(server.companionStatus().mode, "lesson");
			assert.equal((await server.startCompanion(3999, 0)).mode, "sketch");
			await post({ mode: "lesson" });
			assert.equal((await server.startCompanion(3999, 0)).mode, "lesson", "already running: nothing is reset");
		} finally {
			off();
			await server.stopCompanion();
		}
	});
});

describe("the tablet", () => {
	it("in Sketch a multiple-choice question opens with the pen; X closes that one only; Sketch opens it again", async () => {
		await open("tablet", <Quiz />);
		assert.ok(penPage());
		await click("sketch-close");
		assert.ok(!penPage());
		await tell("companion-focus", { path: "/chat/c1", sketchKey: "q1", seq: 2 });
		assert.ok(!penPage(), "stays closed");
		await tell("companion-mode", { mode: "sketch" });
		assert.ok(penPage(), "Sketch pressed again");
		await click("sketch-close");
		await open("tablet", <Quiz key="next" id="q2" />);
		assert.ok(penPage(), "the next one opens");
	});

	it("Lesson closes the page and nothing opens by itself", async () => {
		await open("tablet", <Problem />);
		assert.ok(penPage());
		await tell("companion-mode", { mode: "lesson" });
		assert.ok(!penPage() && !has("sketch-toolbar"));
		await open("tablet", <Problem key="next" id="p2" />);
		assert.ok(!has("sketch-toolbar"), "neither the pen nor the typed page");
		await tell("companion-mode", { mode: "sketch" });
		assert.ok(penPage());
	});

	it("while the model is not known yet nothing shows; then the pen, or the typed page", async () => {
		await open("tablet", <Problem canDraw={false} pending />);
		assert.ok(!has("sketch-toolbar"), "the typed page does not flash by");
		await open("tablet", <Problem />);
		assert.ok(penPage());
		await open("tablet", <Problem key="next" id="p2" canDraw={false} pending />);
		await open("tablet", <Problem key="next" id="p2" canDraw={false} />);
		assert.ok(has("sketch-toolbar") && !penPage());
	});

	it("connecting while Lesson is on leaves the lesson alone", async () => {
		status.mode = "lesson";
		await open("tablet", <Problem />);
		assert.ok(!has("sketch-toolbar"));
	});

	it("a check behind its button opens when the computer opens it", async () => {
		let revealed = 0;
		await open("tablet", <Quiz expanded={false} onExpand={() => revealed++} />);
		assert.ok(!penPage());
		await tell("companion-focus", { path: "/chat/c1", sketchKey: "q1", seq: 2 });
		assert.ok(penPage());
		assert.equal(revealed, 1);
	});

	it("comes along for Sketch pressed on the computer while Following is off", async () => {
		kept.set("lh:companion-follow", "0");
		await open("tablet", null);
		await tell("companion-focus", { path: "/chat/c2", sketchKey: "q9", seq: 2 });
		assert.deepEqual(pushed, []);
		await tell("companion-focus", { path: "/chat/c2", sketchKey: "q9", openSketch: true, seq: 3 });
		assert.deepEqual(pushed, ["/chat/c2"]);
	});

	it("a model that cannot read drawings: the typed page, and Sketch says why", async () => {
		const Session = () => { useCannotDraw(true); return <Problem canDraw={false} />; };
		await open("tablet", <Session />);
		assert.ok(!penPage() && has("sketch-toolbar"));
		await click("tablet-mode-sketch");
		assert.match(dom.document.querySelector('[data-testid="companion-notice"]')?.textContent ?? "", /can't read drawings/);
	});
});

describe("the computer", () => {
	const Item = ({ id, shown }: { id: string; shown: boolean }) => { useTabletPen({ key: id, canDraw: true, shown, open() { throw new Error("only the tablet opens"); }, close() {} }); return null; };
	const focus = () => sent.filter((s) => s.url === "/api/companion/focus").map((s) => s.body);

	it("tells the tablet what is open to draw on, and when it is gone", async () => {
		await open("computer", <Item id="q1" shown={false} />);
		assert.deepEqual(focus().at(-1), { path: "/chat/c1", chatId: "c1" });
		await open("computer", <Item id="q1" shown />);
		assert.deepEqual(focus().at(-1), { path: "/chat/c1", chatId: "c1", sketchKey: "q1" });
		await open("computer", null);
		assert.deepEqual(focus().at(-1), { path: "/chat/c1", chatId: "c1" });
	});

	it("the switch says the mode and changes it; Sketch brings the tablet to the open problem", async () => {
		await open("computer", <Item id="q1" shown />);
		await click("tablet-mode-lesson");
		assert.deepEqual(sent.at(-1), { url: "/api/companion/mode", body: { mode: "lesson" } });
		assert.equal(dom.document.querySelector('[data-testid="tablet-mode-lesson"]')?.getAttribute("aria-pressed"), "true");
		await click("tablet-mode-sketch");
		assert.deepEqual(sent.slice(-2), [{ url: "/api/companion/mode", body: { mode: "sketch" } }, { url: "/api/companion/focus", body: { path: "/chat/c1", chatId: "c1", sketchKey: "q1", openSketch: true } }]);
	});

	it("a press that does not reach the server is said and taken back", async () => {
		await open("computer", null);
		refuse = true;
		await click("tablet-mode-lesson");
		assert.match(dom.document.querySelector('[data-testid="companion-notice"]')?.textContent ?? "", /could not be switched/);
		assert.equal(dom.document.querySelector('[data-testid="tablet-mode-sketch"]')?.getAttribute("aria-pressed"), "true");
	});

	it("without a tablet there is no switch", async () => {
		status.connectedCount = 0;
		await open("computer", null);
		assert.ok(!has("tablet-mode"));
	});
});
