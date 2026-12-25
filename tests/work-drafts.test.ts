/**
 * Typed work that was not sent survives a new origin (2026-12-25): the browser's copy, the server's, and the order of the two.
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, beforeEach, describe, it } from "node:test";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-work-drafts-"));
process.env.LH_DATA_DIR = dir;
const { GET, PUT } = await import("../app/api/work-drafts/[key]/route.ts");
const store = await import("../src/store/work-drafts.ts");
const draft = await import("../components/workspace/work-draft.ts");
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const ctx = (key: string) => ({ params: Promise.resolve({ key }) });
const route = async (input: string, init?: RequestInit): Promise<Response> => {
	const key = decodeURIComponent(input.split("/").at(-1)!);
	const req = new Request(`http://x${input}`, init);
	return init?.method === "PUT" ? PUT(req, ctx(key)) : GET(req, ctx(key));
};

/** A browser: its own storage, as every new origin has. */
const freshOrigin = () => {
	const items = new Map<string, string>();
	(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v) };
};

describe("typed work drafts", () => {
	beforeEach(() => { freshOrigin(); draft.configureWorkDrafts({ fetch: route, delayMs: 5 }); });

	it("a new origin gets the text back from the server", async () => {
		draft.writeWorkDraft("call_1|fc_2", "x = 2");
		draft.writeWorkDraft("call_1|fc_2", "x = 2\nso y = $x^2$");
		await draft.flushWorkDrafts();
		freshOrigin();
		assert.equal(draft.readWorkDraft("call_1|fc_2"), "");
		assert.equal(await draft.fetchWorkDraft("call_1|fc_2"), "x = 2\nso y = $x^2$");
	});

	it("work that was sent does not come back", async () => {
		draft.writeWorkDraft("p", "sent soon");
		await draft.flushWorkDrafts();
		draft.writeWorkDraft("p", "");
		await draft.flushWorkDrafts();
		assert.equal(await draft.fetchWorkDraft("p"), "");
		assert.equal(store.readWorkDraft("p"), null);
	});

	it("without a server the browser's copy stands", async () => {
		draft.configureWorkDrafts({ fetch: async () => { throw new TypeError("offline"); }, delayMs: 0 });
		draft.writeWorkDraft("q", "kept here");
		await draft.flushWorkDrafts();
		assert.equal(draft.readWorkDraft("q"), "kept here");
		assert.equal(await draft.fetchWorkDraft("q"), "");
	});

	it("refuses a body that is no text and one that is too long, and prunes by age", async () => {
		const put = (body: string) => PUT(new Request("http://x", { method: "PUT", body }), ctx("r"));
		assert.equal((await put("{nope")).status, 400);
		assert.equal((await put(JSON.stringify({ text: "a".repeat(store.WORK_DRAFT_MAX_CHARS + 1) }))).status, 413);
		assert.equal((await put(JSON.stringify({ text: "old" }))).status, 204);
		store.pruneWorkDrafts(Date.now() + 1000, 0);
		assert.equal(store.readWorkDraft("r"), null);
	});
});
