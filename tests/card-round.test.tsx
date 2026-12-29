/** A round of cards on the screen (docs/cards.md): each kind of card, a missed one coming back, and the end. */
import React, { act } from "react";
(globalThis as { React?: typeof React }).React = React;
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import type { Card, CardListView, CardRoundView, RoundCard } from "../src/core/cards.ts";

const dom = parseHTML("<html><body></body></html>");
const kept = new Map<string, string>();
const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
Object.assign(dom.window, { location: { pathname: "/cards" }, localStorage: storage, innerWidth: 412, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
Object.assign(globalThis, {
	window: dom.window, self: dom.window, document: dom.document, Element: dom.window.Element, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true, localStorage: storage,
	requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0) as unknown as number, cancelAnimationFrame: (id: number) => clearTimeout(id),
	ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
});

// linkedom has no `oninput`; React looks for it once, as it loads, and would not hear typing without it
(dom.document as unknown as Record<string, unknown>).oninput = null;
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { CardRoundPage, missedSkills } = await import("../components/card-round.tsx");
const { InteractionLayersProvider } = await import("../components/interaction-layers.tsx");
const { countsLine } = await import("../components/card-list.tsx");

const router = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} } as never;
const v = (question: string, more: object = {}) => ({ question, answer: `why ${question}`, ...more });
const item = (card: Card): RoundCard => ({ courseId: "c", courseTitle: "Calc", skillId: "s", skillName: "Skill", card, variant: 0, isNew: true });
const claim = item({ id: "tf", type: "trueFalse", variants: [v("claim one", { truth: false }), v("claim two", { truth: true })] });
const choice = item({ id: "mc", type: "choice", variants: [v("pick", { options: ["wrong", "right", "other"], correct: 1 })] });
const head = item({ id: "me", type: "mental", variants: [v("two plus two"), v("three plus three")] });

let sent: Array<Record<string, unknown>> = [];
let down = false;
let left: CardRoundView;
const realFetch = globalThis.fetch;
let host: HTMLElement;
let root: Root;
const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
// the whole document: the editor's sheet is on the body
const find = (id: string) => dom.document.querySelector(`[data-testid="${id}"]`) as unknown as HTMLElement | null;
const press = async (id: string) => { const el = find(id); assert.ok(el, `${id} is on the page`); await act(async () => { el.click(); }); await tick(); };
const show = async (cards: RoundCard[]) => { await act(async () => root.render(<AppRouterContext.Provider value={router}><InteractionLayersProvider><CardRoundPage scope={{}} initial={{ cards, tomorrow: 0 }} /></InteractionLayersProvider></AppRouterContext.Provider>)); await tick(); };

beforeEach(() => {
	sent = []; down = false; kept.clear();
	left = { cards: [], tomorrow: 3 };
	globalThis.fetch = (async (_url: string, init?: RequestInit) => {
		if (init?.method !== "POST") return Response.json(left);
		if (down) throw new Error("offline");
		sent.push(JSON.parse(String(init.body)) as Record<string, unknown>);
		return Response.json({ saved: true });
	}) as never;
	host = dom.document.createElement("div") as unknown as HTMLElement;
	dom.document.body.appendChild(host as never);
	root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); globalThis.fetch = realFetch; });

describe("a round", () => {
	it("marks true or false, and a missed one comes back in another wording", async () => {
		await show([claim]);
		assert.match(find("card-question")!.textContent!, /claim one/);
		await press("card-choice-0");
		assert.equal(find("card-verdict")!.getAttribute("data-right"), "false");
		assert.match(find("card-answer")!.textContent!, /It is false.*why claim one/s);
		await press("card-next");
		assert.match(find("card-question")!.textContent!, /claim two/);
		await press("card-choice-0");
		assert.equal(find("card-verdict")!.getAttribute("data-right"), "true");
		await press("card-next");
		assert.match(find("round-score")!.textContent!, /0 of 1 right the first time/);
		assert.match(find("round-tomorrow")!.textContent!, /3 cards tomorrow/);
		assert.deepEqual(sent.map((s) => [s.grade, s.variant]), [["again", 0], ["good", 1]]);
	});
	it("marks a choice wherever the options stand", async () => {
		await show([choice]);
		await press("card-choice-1");
		assert.equal(find("card-verdict")!.getAttribute("data-right"), "true");
		assert.equal(sent[0]!.grade, "good");
	});
	it("a mental problem is revealed and rated", async () => {
		await show([head]);
		assert.equal(find("card-answer"), null);
		assert.equal(find("card-rate-good"), null, "no rating before the answer");
		await press("card-reveal");
		assert.match(find("card-answer")!.textContent!, /why two plus two/);
		await press("card-rate-hard");
		assert.equal(sent[0]!.grade, "hard");
		assert.ok(find("round-end"));
	});
	it("goes on when an answer cannot be saved, and keeps it", async () => {
		down = true;
		await show([head, choice]);
		await press("card-reveal");
		await press("card-rate-easy");
		assert.match(find("card-question")!.textContent!, /pick/);
		assert.equal((JSON.parse(kept.get("lh-card-answers")!) as unknown[]).length, 1);
	});
	it("a card answered while it is being removed does not skip the next one", async () => {
		const plain = globalThis.fetch;
		let done = () => {};
		globalThis.fetch = (async (url: string, init?: RequestInit) => {
			if (init?.method !== "DELETE") return plain(url, init);
			await new Promise<void>((r) => { done = r; });
			return new Response(null, { status: 204 });
		}) as never;
		await show([head, choice]);
		await press("card-remove");
		await press("card-remove-sure");
		await press("card-reveal");
		await press("card-rate-again");
		assert.match(find("card-question")!.textContent!, /pick/);
		done();
		await tick();
		assert.match(find("card-question")!.textContent!, /pick/);
		assert.match(find("round-left")!.textContent!, /1 left/, "and the removed card does not come back");
	});
	it("a card edited in the round has its new words, also when it comes back", async () => {
		const plain = globalThis.fetch;
		let refuse = true;
		globalThis.fetch = (async (url: string, init?: RequestInit) => {
			if (init?.method !== "PATCH") return plain(url, init);
			if (refuse) return Response.json({ error: "Not like that" }, { status: 400 });
			return Response.json({ ...claim.card, variants: (JSON.parse(String(init.body)) as { variants: unknown }).variants, editedAt: "2026-12-27T00:00:00Z" });
		}) as never;
		const type = async (id: string, value: string) => {
			const el = find(id)!;
			await act(async () => {
				Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
				el.dispatchEvent(new dom.window.Event("input", { bubbles: true }) as never);
			});
		};
		await show([claim]);
		assert.equal(find("card-edit"), null, "not before the answer: the editor shows it");
		await press("card-choice-0");
		await press("card-edit");
		await type("card-edit-question-1", "claim $2$");
		assert.ok(find("card-edit-question-1-preview"), "a formula is shown as it will look");
		await press("card-editor-close");
		assert.ok(find("card-edit-discard"), "changes are not lost by closing");
		await act(async () => { find("card-editor")!.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }) as never); });
		await tick();
		assert.match(find("card-edit-error")!.textContent!, /Not like that/);
		refuse = false;
		await act(async () => { find("card-editor")!.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }) as never); });
		await tick();
		assert.equal(find("card-editor"), null);
		await press("card-next");
		assert.match(find("card-question")!.textContent!, /claim.*2/);
		assert.doesNotMatch(find("card-question")!.textContent!, /two/);
	});
	it("says so when there is nothing", async () => {
		await show([]);
		assert.match(find("round-end")!.textContent!, /No cards right now/);
	});
});

describe("the words around it", () => {
	it("names the skills missed most", () => {
		assert.deepEqual(missedSkills([claim, choice, head], new Map([["tf", "again"], ["mc", "again"], ["me", "good"]])), [{ courseId: "c", skillId: "s", name: "Skill", missed: 2 }]);
	});
	it("counts what there is to do", () => {
		const line = (c: Partial<CardListView["counts"]>) => countsLine({ due: 0, fresh: 0, waiting: 0, total: 9, answeredToday: 0, ...c });
		assert.equal(line({ total: 0 }), "No cards yet.");
		assert.equal(line({ due: 1 }), "1 card to do now: 1 due.");
		assert.equal(line({ due: 8, fresh: 4 }), "12 cards to do now: 8 due, 4 new.");
		assert.equal(line({ waiting: 9 }), "The cards wait until you have learned their skills.");
		assert.equal(line({}), "Done for today.");
	});
});
