import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseHTML } from "linkedom";
import type { SetupComparison, SyncStatus } from "../src/core/index.ts";
import { SyncSection } from "../components/settings/sync-section.tsx";
import { heldId, noticeText } from "../components/sync/sync-notice.tsx";
import { SyncPage } from "../components/sync/sync-page.tsx";

/**
 * Settings → Sync and the Sync page (components/settings/sync-section.tsx,
 * components/sync/), rendered against a fetch stub. Pinned: Settings only
 * says how sync is doing and leads to the page; the guided setup asks for
 * every difference, preselects nothing, marks the recommended version, and
 * sends nothing before the last button; a held item is answered only after a
 * version is picked; a backup is restored only after a second click. (Typing
 * cannot be simulated in linkedom: the requests are in sync-client.test.ts.)
 */

const status = (over: Partial<SyncStatus> = {}): SyncStatus => ({
	configured: false,
	setupNeeded: false,
	held: [],
	leftOut: [],
	repo: null,
	hasToken: false,
	running: false,
	lastRunAt: null,
	lastOkAt: null,
	error: null,
	last: null,
	skipped: [],
	conflictCopies: 0,
	...over,
});

interface Call {
	method: string;
	url: string;
	body: unknown;
}

/** Mount `ui` with a router-style fetch stub; returns helpers and the call log. */
async function mount(ui: React.ReactElement, routes: Record<string, (call: Call) => { status?: number; json: unknown }>) {
	const dom = parseHTML("<html><body><div id='root'></div></body></html>");
	const globals = globalThis as Record<string, unknown>;
	const previous = new Map<string, PropertyDescriptor | undefined>();
	const calls: Call[] = [];
	for (const [key, value] of Object.entries({
		window: dom.window,
		document: dom.document,
		self: dom.window, // next/link looks for it
		navigator: globals.navigator ?? { userAgent: "", platform: "" },
		HTMLElement: dom.window.HTMLElement,
		// the settings-saved broadcast (notifySettingsSaved) dispatches a window event: it needs the DOM's own Event classes
		Event: dom.window.Event,
		CustomEvent: dom.window.CustomEvent,
		IS_REACT_ACT_ENVIRONMENT: true,
		fetch: async (url: string, init?: RequestInit) => {
			const call: Call = { method: init?.method ?? "GET", url, body: init?.body ? JSON.parse(String(init.body)) : undefined };
			calls.push(call);
			const route = routes[`${call.method} ${url}`];
			assert.ok(route, `unexpected request: ${call.method} ${url}`);
			const r = route(call);
			return new Response(JSON.stringify(r.json), { status: r.status ?? 200 });
		},
	})) {
		previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
		Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	}
	const { createRoot } = await import("react-dom/client");
	const root = createRoot(document.getElementById("root")!);
	await act(async () => {
		root.render(ui);
	});
	const q = <T extends HTMLElement>(id: string) => document.querySelector<T>(`[data-testid="${id}"]`);
	const click = async (id: string) => {
		await act(async () => {
			q<HTMLButtonElement>(id)!.click();
		});
	};
	const cleanup = () => {
		act(() => {
			root.unmount();
		});
		for (const [key, descriptor] of previous) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor);
			else delete globals[key];
		}
	};
	const all = (id: string) => [...document.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
	const text = () => document.body.textContent ?? "";
	/** Let a picked version stand for its moment, so the next question comes. */
	const settle = async () => {
		await act(async () => {
			await new Promise((r) => setTimeout(r, 500));
		});
	};
	const off = (id: string) => q<HTMLButtonElement>(id)!.hasAttribute("disabled");
	return { q, all, text, click, settle, off, calls, cleanup };
}

const settings = { json: { settings: { sync: { repo: "me/sync" } } } };
const ready = status({ configured: true, repo: "me/sync", hasToken: true, lastOkAt: "2026-03-01T14:02:00" });
const comparison: SetupComparison = {
	repo: "me/sync",
	fingerprint: "f1",
	emptyRepo: false,
	settings: "differs",
	graph: "same",
	files: { device: 0, repo: 0, differs: 0 },
	items: [
		{ key: "matte", kind: "course", title: "Matte 1", state: "differs", device: { title: "Matte 1", updatedAt: null, skills: 44, units: 6, weights: 0 }, repo: { title: "Matte 1", updatedAt: null, skills: 53, units: 9, weights: 53 }, recommended: "repo", deletedAt: null },
		{ key: "lu", kind: "chat", title: "LU-faktorisering", state: "device", device: { title: "LU-faktorisering", updatedAt: null, messages: 28 }, repo: null, recommended: null, deletedAt: "2026-02-01T12:00:00Z" },
	],
};

describe("Settings → Sync", () => {
	it("says how sync is doing and leads to its page", async () => {
		const ui = await mount(<SyncSection />, { "GET /api/sync": () => ({ json: status() }), "GET /api/settings": () => ({ json: { settings: null } }) });
		try {
			assert.match(ui.q("sync-status")!.textContent ?? "", /Not set up/);
			assert.equal(ui.q("sync-open")!.textContent, "Set up sync");
			assert.equal(ui.q("sync-open")!.getAttribute("href"), "/sync");
		} finally {
			ui.cleanup();
		}
	});
});

describe("the guided setup", () => {
	it("asks for each difference, chooses nothing itself, and changes nothing before the last button", async () => {
		let ran = false;
		const ui = await mount(<SyncPage />, {
			"GET /api/sync": () => ({ json: { ...ready, setupNeeded: !ran } }),
			"GET /api/settings": () => settings,
			"GET /api/sync/backups": () => ({ json: { backups: [] } }),
			"POST /api/sync/setup": (c) => {
				if ((c.body as { action: string }).action === "compare") return { json: { comparison, error: null } };
				ran = true;
				return { json: { status: ready, changed: false, error: null } };
			},
		});
		try {
			await ui.click("sync-connect");
			assert.match(ui.q("sync-picture")!.textContent ?? "", /1 only here.*1 differ.*0 only there/);
			assert.match(ui.text(), /Nothing changes until you confirm/);
			await ui.click("sync-mode-combine");
			assert.equal(ui.all("version-recommended").length, 1);
			assert.match(ui.q("version-repo")!.textContent ?? "", /Recommended/);
			assert.equal(document.querySelectorAll('[aria-checked="true"]').length, 0, "marked, not chosen");
			assert.equal(ui.q("sync-next"), null, "no way past a question without an answer");
			await ui.click("version-repo");
			await ui.settle();
			assert.match(ui.text(), /Deleted from the repo/);
			assert.equal(ui.off("sync-next"), true);
			await ui.click("only-send");
			await ui.click("sync-next");
			assert.equal(ui.q("sync-counts")!.textContent, "1come here1go to the repo1to Backups");
			assert.match(ui.q("sync-details")!.textContent ?? "", /Matte 1: the repo's version is used. This device's version goes to Backups./);
			assert.match(ui.q("sync-details")!.textContent ?? "", /LU-faktorisering is sent to the repo/);
			assert.deepEqual(ui.calls.filter((c) => c.method !== "GET").map((c) => (c.body as { action: string }).action), ["compare"]);
			await ui.click("sync-run-setup");
			assert.deepEqual(ui.calls.filter((c) => c.method !== "GET").at(-1)?.body, { action: "run", mode: "combine", choices: { matte: "repo", lu: "send" }, fingerprint: "f1" });
			assert.ok(ui.q("sync-done"), "the last step stays until it is left");
			await ui.click("sync-finish");
			assert.ok(ui.q("sync-run"));
		} finally {
			ui.cleanup();
		}
	});

	it("shows the new comparison, with the choices cleared, when something changed meanwhile", async () => {
		const ui = await mount(<SyncPage />, {
			"GET /api/sync": () => ({ json: { ...ready, setupNeeded: true } }),
			"GET /api/settings": () => settings,
			"POST /api/sync/setup": (c) => ({ json: (c.body as { action: string }).action === "compare" ? { comparison, error: null } : { status: ready, changed: true, error: { code: "changed", message: "x" } } }),
		});
		try {
			for (const id of ["sync-connect", "sync-mode-combine", "version-repo"]) await ui.click(id);
			await ui.settle();
			for (const id of ["only-send", "sync-next", "sync-run-setup"]) await ui.click(id);
			assert.match(ui.q("sync-setup-error")!.textContent ?? "", /Nothing was done/);
			await ui.click("sync-mode-combine");
			assert.equal(document.querySelectorAll('[aria-checked="true"]').length, 0);
		} finally {
			ui.cleanup();
		}
	});

	it("shows why connecting failed, and stays on the first step", async () => {
		const ui = await mount(<SyncPage />, {
			"GET /api/sync": () => ({ json: { ...ready, setupNeeded: true } }),
			"GET /api/settings": () => settings,
			"POST /api/sync/setup": () => ({ json: { comparison: null, error: { code: "public-repo", message: "That repo is public." } } }),
		});
		try {
			await ui.click("sync-connect");
			assert.equal(ui.q("sync-setup-error")!.textContent, "That repo is public.");
			assert.ok(ui.q("sync-connect"));
		} finally {
			ui.cleanup();
		}
	});
});

describe("the Sync page", () => {
	const held = { key: "matte", kind: "course" as const, title: "Matte 1", reason: "The sync would remove 9 skills from it in the repo.", device: comparison.items[0]!.device, repo: comparison.items[0]!.repo, recommended: "repo" as const, at: "2026-03-01T00:00:00Z", stamp: "a:b" };

	it("answers a held item only after a version is picked, for the versions shown", async () => {
		const ui = await mount(<SyncPage />, {
			"GET /api/sync": () => ({ json: { ...ready, held: [held] } }),
			"GET /api/settings": () => settings,
			"GET /api/sync/backups": () => ({ json: { backups: [] } }),
			"POST /api/sync/answer": () => ({ json: { status: ready, changed: false, error: null } }),
		});
		try {
			assert.equal(ui.off("sync-answer"), true);
			await ui.click("version-repo");
			assert.equal(ui.q("sync-answer")!.textContent, "Use the repo's");
			await ui.click("sync-answer");
			assert.deepEqual(ui.calls.at(-2)?.body, { key: "matte", side: "repo", stamp: "a:b" });
			assert.equal(ui.q("sync-held"), null);
		} finally {
			ui.cleanup();
		}
	});

	it("restores a backup after a second click", async () => {
		const ui = await mount(<SyncPage />, {
			"GET /api/sync": () => ({ json: ready }),
			"GET /api/settings": () => settings,
			"GET /api/sync/backups": () => ({ json: { backups: [{ id: "b1", at: "2026-03-01T00:00:00Z", key: "lu", kind: "chat", facts: { title: "LU-faktorisering", updatedAt: null, messages: 28 }, present: false }] } }),
			"POST /api/sync/backups": () => ({ json: { status: ready, error: null } }),
		});
		try {
			assert.match(ui.q("sync-backups")!.textContent ?? "", /LU-faktorisering.*28 messages/);
			await ui.click("sync-restore");
			assert.equal(ui.calls.some((c) => c.method === "POST"), false);
			await ui.click("sync-restore-run");
			assert.deepEqual(ui.calls.find((c) => c.method === "POST")?.body, { id: "b1" });
		} finally {
			ui.cleanup();
		}
	});

	it("shows a failed round as an error line, not a crash", async () => {
		const ui = await mount(<SyncPage />, {
			"GET /api/sync": () => ({ json: ready }),
			"GET /api/settings": () => settings,
			"GET /api/sync/backups": () => ({ json: { backups: [] } }),
			"POST /api/sync/run": () => ({ json: { ...ready, error: { code: "network", message: "Cannot reach GitHub right now." } } }),
		});
		try {
			await ui.click("sync-run");
			assert.equal(ui.q("sync-status")!.textContent, "Cannot reach GitHub right now.");
		} finally {
			ui.cleanup();
		}
	});

	it("words the notice, and counts a new version of a question as news", () => {
		assert.match(noticeText([held]), /^Matte 1: which version/);
		assert.match(noticeText([held, held]), /Matte 1 and 1 more/);
		assert.notEqual(heldId([held]), heldId([{ ...held, stamp: "a:c" }]));
	});
});
