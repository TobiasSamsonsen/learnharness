import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { test } from "node:test";
import { fauxAssistantMessage, fauxText, fauxThinking, fauxToolCall } from "@earendil-works/pi-ai";
import { Chat } from "../components/chat.tsx";
import { readSourceText, sourceElements } from "../components/selection-text.ts";
import type { LhMessage, PluginFrontendModule, PluginTranscriptEntryActionRegistration } from "../src/core/index.ts";
import { mountPluginChrome } from "./helpers/plugin-chrome.tsx";

async function withStreamingTranscript(messages: LhMessage[], check: (document: Document, emit: (event: object) => Promise<void>) => Promise<void>,
	frontend: PluginFrontendModule = { activate() {} }) {
	let writer!: ReadableStreamDefaultController<Uint8Array>;
	const stream = new ReadableStream<Uint8Array>({ start(controller) { writer = controller; } });
	const emit = async (event: object) => {
		await act(async () => { writer.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`)); });
	};
	const savedObserver = Object.getOwnPropertyDescriptor(globalThis, "ResizeObserver");
	Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
	let fixture: Awaited<ReturnType<typeof mountPluginChrome>> | undefined;
	try {
		fixture = await mountPluginChrome(frontend, <Chat chatId="one" title="Markdown fixture" initialMessages={messages} initiallyInFlight />, {
			pathname: "/chat/one",
			prepareDom(dom) {
				const prototype = dom.window.HTMLElement.prototype;
				const saved = [[dom.window, "location"], [dom.window, "localStorage"], [prototype, "getAnimations"], [prototype, "offsetWidth"]]
					.map(([object, key]) => ({ object: object as object, key: key as string, descriptor: Object.getOwnPropertyDescriptor(object, key as string) }));
				const values = new Map<string, string>();
				Object.defineProperty(dom.window, "location", { configurable: true, value: new URL("http://fixture/chat/one") });
				Object.defineProperty(dom.window, "localStorage", { configurable: true, value: { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key) } });
				Object.defineProperty(prototype, "getAnimations", { configurable: true, value: () => [] });
				Object.defineProperty(prototype, "offsetWidth", { configurable: true, get() { return this.clientWidth; } });
				return () => { for (const { object, key, descriptor } of saved) { if (descriptor) Object.defineProperty(object, key, descriptor); else Reflect.deleteProperty(object, key); } };
			},
			fetch: async input => {
				const url = String(input);
				if (url === "/api/models") return Response.json({ providers: [], models: [], slots: {} });
				if (url === "/api/settings") return Response.json({});
				if (url === "/api/chats/one") return Response.json({ id: "one", messages });
				if (url === "/api/chats/one/side-chats") return Response.json({ threads: [] });
				if (url === "/api/jobs?chatId=one") return Response.json({ jobs: [], turnInFlight: true });
				if (url === "/api/chats/one/stream") return new Response(stream);
				assert.fail(`Unexpected fixture request: ${url}`);
			},
		});
		await check(fixture.document, emit);
	} finally {
		await fixture?.close();
		// The fixture unmount detaches the consume; unblock the synthetic reader.
		try { writer.close(); } catch { /* already cancelled by the reader */ }
		if (savedObserver) Object.defineProperty(globalThis, "ResizeObserver", savedObserver); else Reflect.deleteProperty(globalThis, "ResizeObserver");
	}
}

test("the real transcript repairs only the arriving Markdown part, and finishes it before the turn settles", async () => {
	const previous: LhMessage = { ...fauxAssistantMessage("before **literal"), id: "previous" };
	await withStreamingTranscript([previous], async (document, emit) => {
		const frame = (type: string, message: LhMessage) => emit({ type, message });
		const source = () => sourceElements(document, "active");
		const partial = { ...fauxAssistantMessage("a **bold"), id: "active" };
		assert.equal(readSourceText(sourceElements(document, "previous")).text, "before **literal");
		await frame("message_start", partial);
		assert.equal(source()[0]?.querySelector("strong")?.textContent, "bold");
		assert.equal(readSourceText(sourceElements(document, "previous")).text, "before **literal");

		// Provider-native reasoning may follow prose, but the transcript puts it above prose.
		const thinking = { ...partial, content: [...partial.content, { type: "thinking" as const, thinking: "One more thought" }] };
		await frame("message_update", thinking);
		assert.equal(readSourceText(source()).text, "a **bold", "the preceding prose is already complete");
		// FORK (owner 2026-12-19): the live line is the only cue while a step thinks.
		assert.match(document.body.textContent ?? "", /THINKING…/);

		const output = { ...thinking, stopReason: "toolUse" as const, content: [...thinking.content, fauxToolCall("send_to_user", { message: "next **emphasis" }, { id: "send" })] };
		await frame("message_update", output);
		assert.equal(source()[0]?.querySelector("strong"), null);
		assert.equal(source()[1]?.querySelector("strong")?.textContent, "emphasis");
		await frame("message_end", output);
		// No [DONE] or canonical GET yet: this is the same native-source wrapper.
		assert.equal(source()[1]?.querySelector("strong"), null);
		assert.equal(readSourceText(source()).text, "a **bold\nnext **emphasis");
	});
});

const toolStep = (toolName: string) => ({
	...fauxAssistantMessage([fauxToolCall(toolName, {}, { id: `call-${toolName}` })], { stopReason: "toolUse" }), id: `step-${toolName}`,
});
const settledTool: LhMessage[] = [toolStep("ls"), {
	id: "result-ls", role: "toolResult", toolName: "ls", toolCallId: "call-ls", content: [fauxText("fixture.txt")], details: null, isError: false, timestamp: 2,
}];
const earlierProse: LhMessage[] = [{ ...fauxAssistantMessage("Fixture prose"), id: "earlier-prose" }];
const countDividers = (document: Document) => document.querySelectorAll('[data-testid="transcript-prose-rule"]').length;
const disclosureSelector = '[data-session-find-root] [data-slot="collapsible-trigger"]';
// FORK (owner 2026-12-19): while a step thinks, the live line is the only cue; no reasoning disclosure is mounted.
const assertLiveLineOnly = (document: Document) => {
	assert.match(document.body.textContent ?? "", /THINKING…/);
	assert.equal(document.querySelector(disclosureSelector) != null, false, "no reasoning disclosure while the step thinks");
};
const reportExecution = (toolName: string, isError: boolean) => ({
	type: "tool_execution_end", toolName, toolCallId: `call-${toolName}`, isError,
	result: { content: [fauxText(isError ? "Invalid fixture input" : "Accepted")], details: isError ? null : { ok: true } },
});

test("live plan_init, its hidden ACK, and the next plain tool don't flash a divider", async () => {
	await withStreamingTranscript(settledTool, async (document, emit) => {
		const plan = toolStep("plan_init");
		const livePlan = '[data-testid="live-tool-card"][data-tool="plan_init"]';
		await emit({ type: "message_start", message: plan });
		assert.ok(document.querySelector(livePlan));
		assert.equal(countDividers(document), 0, "while receiving plan arguments");
		await emit({ type: "message_end", message: plan });
		await emit(reportExecution("plan_init", false));
		assert.equal(document.querySelector(livePlan), null);
		assert.equal(countDividers(document), 0, "after the plan ACK");
		await emit({ type: "message_start", message: toolStep("read") });
		assert.ok(document.querySelector('[data-testid="live-tool-card"][data-tool="read"]'));
		assert.equal(countDividers(document), 0, "when the next plain tool appears");
	});
});

test("after prose the live-only plan trace and its ACK leave the rule to the first lasting entry", async () => {
	await withStreamingTranscript(earlierProse, async (document, emit) => {
		const plan = toolStep("plan_init");
		const livePlan = '[data-testid="live-tool-card"][data-tool="plan_init"]';
		await emit({ type: "message_start", message: plan });
		assert.ok(document.querySelector(livePlan));
		assert.equal(countDividers(document), 0, "while receiving plan arguments");
		await emit({ type: "message_end", message: plan });
		await emit(reportExecution("plan_init", false));
		assert.equal(document.querySelector(livePlan), null);
		assert.equal(countDividers(document), 0, "after the plan ACK");
		await emit({ type: "message_start", message: toolStep("read") });
		assert.ok(document.querySelector('[data-testid="live-tool-card"][data-tool="read"]'));
		assert.equal(countDividers(document), 1, "when the next plain tool appears");
	});
});

test("a lasting parallel tool commits the prose seam above a live-only sibling", async () => {
	await withStreamingTranscript(earlierProse, async (document, emit) => {
		const plan = toolStep("plan_init");
		const parallel = { ...plan, content: [...plan.content, ...toolStep("read").content] };
		const livePlan = '[data-testid="live-tool-card"][data-tool="plan_init"]';
		const liveRead = '[data-testid="live-tool-card"][data-tool="read"]';
		const rule = '[data-testid="transcript-prose-rule"]';
		await emit({ type: "message_start", message: plan });
		assert.equal(countDividers(document), 0, "the transient alone cannot commit a rule");
		await emit({ type: "message_update", message: parallel });
		const seam = document.querySelector(rule)!;
		assert.ok(seam);
		const planRow = document.querySelector(livePlan)?.closest(".lh-transcript-action-entry");
		assert.ok(planRow);
		assert.equal(seam.nextElementSibling, planRow, "the rule immediately precedes the transient row");
		assert.ok(document.querySelector(liveRead), "READ remains visible beside the plan trace");
		await emit({ type: "message_end", message: parallel });
		await emit(reportExecution("plan_init", false));
		assert.equal(document.querySelector(livePlan), null);
		assert.equal(countDividers(document), 1);
		assert.ok(document.querySelector(rule) === seam, "the same rule stays at the seam");
		const readRow = document.querySelector('[data-tool="read"]')?.closest(".lh-transcript-action-entry");
		assert.ok(readRow);
		assert.equal(seam.nextElementSibling, readRow, "READ is now the first row after it");
	});
});

// FORK retry plan (components/retry-steps.ts, owner 2026-10-27/2026-11-17): a step whose calls all errored is hidden,
// and while the turn runs the live line stands for it, so no "Retrying…" note is drawn mid-turn.
// (`!= null` checks below: a failing assert.equal on a linkedom node inspects the whole DOM and runs out of memory.)
test("Retrying replaces a plain live tool trace without introducing a divider", async () => {
	await withStreamingTranscript(settledTool, async (document, emit) => {
		const read = toolStep("read");
		await emit({ type: "message_start", message: read });
		assert.ok(document.querySelector('[data-testid="live-tool-card"][data-tool="read"]'));
		assert.equal(countDividers(document), 0);
		await emit({ type: "message_end", message: read });
		await emit(reportExecution("read", true));
		assert.equal(document.querySelector('[data-testid="tool-retry"]') != null, false, "the live line stands for the retry mid-turn");
		assert.equal(document.querySelector('[data-tool="read"]') != null, false, "the errored step is hidden");
		assert.equal(countDividers(document), 0, "after a plain tool fails");
		await emit({ type: "message_start", message: toolStep("find") });
		// The step after a retry is absorbed until it says or finishes something (retry-steps.ts), so nothing flickers.
		assert.equal(document.querySelector('[data-testid="live-tool-card"][data-tool="find"]') != null, false);
		assert.equal(countDividers(document), 0, "when the next plain tool appears");
	});
});

test("a special tool and its retry do not split non-prose activity", async () => {
	await withStreamingTranscript(settledTool, async (document, emit) => {
		const probe = toolStep("probe_done");
		const liveProbe = '[data-testid="live-tool-card"][data-tool="probe_done"]';
		await emit({ type: "message_start", message: { ...probe, content: [] } });
		assert.equal(countDividers(document), 0, "while the Thinking row is empty");
		await emit({ type: "message_update", message: probe });
		assert.ok(document.querySelector(liveProbe));
		assert.equal(countDividers(document), 0, "when the special card appears");
		await emit({ type: "message_end", message: probe });
		assert.equal(countDividers(document), 0, "while the tool is executing");
		await emit(reportExecution("probe_done", true));
		assert.equal(document.querySelector(liveProbe) != null, false);
		assert.equal(document.querySelector('[data-testid="tool-retry"]') != null, false, "the live line stands for the retry mid-turn");
		assert.equal(countDividers(document), 0, "when the special card becomes a plain retry trace");
	});
});

for (const previous of ["plain tool", "prose"] as const) {
	test(`an empty Thinking row after ${previous} does not commit a rule before the tool arrives`, async () => {
		const history = previous === "plain tool" ? settledTool : earlierProse;
		const separators = previous === "plain tool" ? 0 : 1;
		await withStreamingTranscript(history, async (document, emit) => {
			const read = toolStep("read");
			await emit({ type: "message_start", message: { ...read, content: [] } });
			assertLiveLineOnly(document);
			assert.equal(countDividers(document), 0, "while the Thinking row is empty");
			await emit({ type: "message_update", message: read });
			assert.equal(document.querySelector(disclosureSelector) != null, false);
			assert.ok(document.querySelector('[data-testid="live-tool-card"][data-tool="read"]'));
			assert.equal(countDividers(document), separators, "when the tool replaces the placeholder");
			await emit({ type: "message_end", message: read });
			await emit(reportExecution("read", false));
			assert.ok(document.querySelector('[data-testid="tool-call-card"][data-tool="read"]'));
			assert.equal(countDividers(document), separators, "after the tool finishes");
		});
	});
}

test("nonempty thinking after a tool is not a prose boundary", async () => {
	await withStreamingTranscript(settledTool, async (document, emit) => {
		const empty = { ...fauxAssistantMessage([]), id: "thinking" };
		await emit({ type: "message_start", message: empty });
		assertLiveLineOnly(document);
		assert.equal(countDividers(document), 0, "while the Thinking row is empty");
		const thought = { ...empty, content: [fauxThinking("First thought")] };
		await emit({ type: "message_update", message: thought });
		assertLiveLineOnly(document);
		assert.equal(countDividers(document), 0, "after the first thinking token");
		await emit({ type: "message_end", message: thought });
		assert.equal(countDividers(document), 0, "after the reasoning finishes");
	});
});

test("Thinking and a blank text frame do not flash a rule between adjacent prose passages", async () => {
	await withStreamingTranscript(earlierProse, async (document, emit) => {
		const empty = { ...fauxAssistantMessage([]), id: "next-prose" };
		await emit({ type: "message_start", message: empty });
		assertLiveLineOnly(document);
		assert.equal(countDividers(document), 0, "while the Thinking row is empty");
		await emit({ type: "message_update", message: { ...empty, content: [fauxText("")] } });
		// FORK: the view drops blank text (src/core/view.ts), so the live line stays until the first token.
		assertLiveLineOnly(document);
		assert.equal(readSourceText(sourceElements(document, empty.id)).text, "");
		assert.equal(countDividers(document), 0, "while the prose part is blank");
		await emit({ type: "message_update", message: { ...empty, content: [fauxText("Next prose token")] } });
		assert.equal(readSourceText(sourceElements(document, empty.id)).text, "Next prose token");
		assert.equal(countDividers(document), 0, "after the first prose token");
	});
});

test("neither blank nor streaming prose draws a leading rule after a tool", async () => {
	await withStreamingTranscript(settledTool, async (document, emit) => {
		const empty = { ...fauxAssistantMessage([fauxText("")]), id: "prose" };
		await emit({ type: "message_start", message: empty });
		// FORK: the view drops blank text (src/core/view.ts); the passage's anchor arrives with its first token.
		assert.equal(sourceElements(document, empty.id).length, 0);
		assert.equal(countDividers(document), 0, "while the prose row is empty");
		await emit({ type: "message_update", message: { ...empty, content: [fauxText("First prose token")] } });
		assert.equal(readSourceText(sourceElements(document, empty.id)).text, "First prose token");
		assert.equal(countDividers(document), 0, "after the first prose token");
	});
});

// FORK (owner 2026-12-19): adjacent reasoning shows only the live line while it streams,
// then settles into one collapsed disclosure once prose follows.
test("adjacent reasoning stays behind the live line, then settles into one disclosure", async () => {
	await withStreamingTranscript([], async (document, emit) => {
		const first = { ...fauxAssistantMessage([fauxThinking("First **literal")]), id: "first-thought" };
		await emit({ type: "message_start", message: first });
		assertLiveLineOnly(document);
		const secondPart = { ...first, content: [...first.content, fauxThinking("Second **incomplete")] };
		await emit({ type: "message_update", message: secondPart });
		assertLiveLineOnly(document);
		await emit({ type: "message_end", message: secondPart });
		assertLiveLineOnly(document);

		const next = { ...fauxAssistantMessage([fauxThinking("Third thought"), fauxText("The answer")]), id: "continued-thought" };
		await emit({ type: "message_start", message: next });
		const triggers = [...document.querySelectorAll<HTMLElement>(disclosureSelector)];
		assert.ok(triggers.length >= 1, "the settled reasoning is a disclosure");
		for (const trigger of triggers) assert.equal(trigger.getAttribute("aria-expanded"), "false", "it settles collapsed");
		await act(async () => { for (const trigger of triggers) trigger.click(); });
		const contents = triggers.map(trigger => document.getElementById(trigger.getAttribute("aria-controls") ?? "")?.textContent ?? "").join("\n");
		assert.match(contents, /First \*\*literal.*Second \*\*incomplete/s);
	});
});

// FORK (owner 2026-12-19): no rule flashes for a thinking step; the seam arrives with the settled entry and stays put.
test("a thinking step after prose commits its rule once, when the step settles", async () => {
	await withStreamingTranscript(earlierProse, async (document, emit) => {
		const empty = { ...fauxAssistantMessage([]), id: "thinking" };
		await emit({ type: "message_start", message: empty });
		assertLiveLineOnly(document);
		assert.equal(countDividers(document), 0);
		const thought = { ...empty, content: [fauxThinking("Actually **thinking")] };
		await emit({ type: "message_update", message: thought });
		assertLiveLineOnly(document);
		assert.equal(countDividers(document), 0, "no rule while the step thinks");

		const answered = { ...thought, content: [...thought.content, fauxText("The answer")] };
		await emit({ type: "message_update", message: answered });
		assert.equal(document.querySelector(disclosureSelector) != null, true, "the settled thinking is a disclosure");
		const rule = document.querySelector('[data-testid="transcript-prose-rule"]');
		assert.equal(rule != null, true);
		await emit({ type: "message_update", message: { ...answered, content: [...thought.content, fauxText("The answer, continued")] } });
		await emit({ type: "message_end", message: answered });
		assert.deepEqual([...document.querySelectorAll('[data-testid="transcript-prose-rule"]')], [rule]);
	});
});

// FORK (owner 2026-12-19): a thinking step becomes a plugin entry only once it settles behind the live line.
test("a Thinking action is admitted when the step settles, and refreshing keeps the disclosure and entry in place", async () => {
	let register!: () => PluginTranscriptEntryActionRegistration;
	let entryId: string | undefined;
	let label = "Inspect thinking";
	const origins: string[] = [];
	await withStreamingTranscript(earlierProse, async (document, emit) => {
		const empty = { ...fauxAssistantMessage([]), id: "thinking-with-action" };
		await emit({ type: "message_start", message: empty });
		let handle!: PluginTranscriptEntryActionRegistration;
		await act(async () => { handle = register(); });
		const thought = { ...empty, content: [fauxThinking("First token")] };
		await emit({ type: "message_update", message: thought });
		assertLiveLineOnly(document);
		assert.equal(entryId, undefined, "a thinking step is not a plugin entry while it thinks");

		const settled = { ...thought, content: [...thought.content, fauxText("The answer")] };
		await emit({ type: "message_update", message: settled });
		const trigger = document.querySelector<HTMLElement>(disclosureSelector)!;
		assert.equal(trigger != null, true);
		const row = trigger.closest(".lh-transcript-action-entry")!;
		assert.equal(row != null, true);
		await act(async () => { trigger.focus(); trigger.click(); });
		const assertDisclosure = () => {
			assert.equal(document.querySelector(disclosureSelector) === trigger, true);
			assert.equal(trigger.closest(".lh-transcript-action-entry") === row, true);
			assert.equal(trigger.getAttribute("aria-expanded"), "true");
			assert.equal(document.activeElement === trigger, true);
		};
		assertDisclosure();
		const admittedId = entryId;
		assert.ok(admittedId);
		const button = row.querySelector<HTMLButtonElement>('[aria-label="Inspect thinking"]')!;
		assert.equal(button != null, true);

		await emit({ type: "message_update", message: { ...settled, content: [fauxThinking("First token"), fauxText("The answer and more")] } });
		label = "Inspect updated thinking";
		await act(async () => handle.refresh(admittedId));
		assertDisclosure();
		assert.equal(entryId, admittedId);
		assert.equal(row.querySelector('[aria-label="Inspect updated thinking"]') === button, true);
		await act(async () => button.click());
		assert.deepEqual(origins, [admittedId]);
	}, { activate(ctx) {
		register = () => ctx.registerTranscriptEntryAction({
			id: "inspect-thinking",
			button(entry) {
				if (entry.kind !== "thinking") return null;
				entryId = entry.id;
				return { label };
			},
			run({ entry }) { origins.push(entry.id); },
		});
	} });
});
