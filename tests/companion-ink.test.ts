/**
 * Two devices on one drawing: the tablet draws, either one sends (owner plan, 2026-12-22, round 3). This process is one device;
 * the other one is played by requests straight to the real draft route. What must hold: a send takes away exactly the strokes
 * that went out, on both devices, whatever was drawn meanwhile.
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, afterEach, beforeEach, describe, it } from "node:test";

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "lh-companion-ink-"));
process.env.LH_DATA_DIR = TMP_DATA;

const events = await import("../src/core/events.ts");
const { strokeKey } = await import("../src/core/sketch.ts");
const route = await import("../app/api/ink-drafts/[key]/route.ts");
const { configureInkDrafts, localClientId } = await import("../components/sketch/ink-drafts.ts");
const { adoptRemoteDraft, flushInk, forgetInkMemory, hasNewInk, pagePayload, readInk, readKept, sendPage, thawInk, writeInk, writeKept } = await import("../components/sketch/ink-memory.ts");

type Stroke = { size: number; points: number[] };
const stroke = (n: number): Stroke => ({ size: 4, points: [n, n, 0.5, n + 10, n + 10, 0.5] });
const [S1, S2, S3] = [stroke(1), stroke(2), stroke(3)];
const page = (...strokes: Stroke[]) => ({ strokes, undo: [], redo: [] });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const xs = (strokes: readonly { points: number[] }[] | undefined) => (strokes ?? []).map((s) => s.points[0]);

const ctx = (key: string) => ({ params: Promise.resolve({ key }) });
const request = (method: string, client: string, body?: string) => new Request("http://127.0.0.1/api/ink-drafts/x", { method, headers: { "X-LH-Client-Id": client }, ...(body ? { body } : {}) });
const keyOf = (input: string) => decodeURIComponent(input.split("/").pop()!);
const onServer = async (key: string) => {
	const res = await route.GET(request("GET", "test"), ctx(key));
	return res.ok ? xs(await res.json()) : [];
};

/** The other device. */
const other = {
	draws: (key: string, ...strokes: Stroke[]) => route.PUT(request("PUT", "other", JSON.stringify(strokes)), ctx(key)),
	sends: (key: string, ...strokes: Stroke[]) => route.POST(request("POST", "other", JSON.stringify({ sent: strokes.map(strokeKey) })), ctx(key)),
};

let off: () => void = () => {};
/** Hold this device's uploads back, to put something in between. */
let gate: Promise<void> | null = null;

describe("one drawing on two devices", () => {
	beforeEach(() => {
		gate = null;
		configureInkDrafts({
			delayMs: 10,
			fetch: async (input, init) => {
				const method = init?.method ?? "GET";
				if (method === "PUT") await gate;
				const req = new Request(`http://127.0.0.1${input}`, init);
				return route[method as "GET" | "PUT" | "POST" | "DELETE"](req, ctx(keyOf(input)));
			},
		});
		forgetInkMemory();
		// what the docks do with the event
		off = events.subscribe((ev) => {
			if (ev.type === "ink-draft-changed" && ev.clientId !== localClientId()) void adoptRemoteDraft(ev.key, ev.deleted, ev.sent);
		});
	});
	afterEach(() => off());
	after(() => {
		configureInkDrafts({ fetch: null });
		fs.rmSync(TMP_DATA, { recursive: true, force: true });
	});

	it("the tablet keeps what was drawn after the computer sent", async () => {
		writeInk("t1", page(S1));
		flushInk();
		await sleep(40);
		assert.deepEqual(await onServer("t1"), [1]);
		writeInk("t1", page(S1, S2)); // drawn while the computer's send is on its way
		await other.sends("t1", S1);
		await sleep(60);
		assert.deepEqual(xs(readInk("t1").strokes), [2]);
		assert.deepEqual(await onServer("t1"), [2], "and the computer can see it");
	});

	it("the delayed save does not bring sent strokes back", async () => {
		writeInk("t2", page(S1)); // not saved yet
		await other.sends("t2", S1);
		flushInk();
		await sleep(60);
		assert.deepEqual(xs(readInk("t2").strokes), []);
		assert.deepEqual(await onServer("t2"), []);
	});

	it("an upload under way when the computer sent is put right", async () => {
		let open = () => {};
		gate = new Promise<void>((r) => { open = r; });
		writeInk("t3", page(S1, S2));
		flushInk();
		await sleep(30); // the upload has started and hangs
		await other.sends("t3", S1);
		open();
		await sleep(80);
		assert.deepEqual(xs(readInk("t3").strokes), [2]);
		assert.deepEqual(await onServer("t3"), [2]);
	});

	it("the computer does not keep sent strokes as unsent when more arrive during the send", async () => {
		await other.draws("c1", S1);
		await sleep(30);
		const unsent = readInk("c1").strokes;
		assert.deepEqual(xs(unsent), [1]);
		await sendPage("c1", pagePayload(null, unsent), unsent, async () => {
			await other.draws("c1", S1, S2);
			await sleep(30);
			return true;
		});
		await sleep(60);
		assert.deepEqual(xs(readKept("c1")?.strokes), [1]);
		assert.deepEqual(xs(readInk("c1").strokes), [2], "only the new stroke is still unsent");
		assert.deepEqual(await onServer("c1"), [2]);
	});

	it("the computer ignores sent strokes in a late upload from the tablet", async () => {
		await other.draws("c2", S1);
		await sleep(30);
		const unsent = readInk("c2").strokes;
		await sendPage("c2", pagePayload(null, unsent), unsent, async () => true);
		await other.draws("c2", S1, S2);
		await sleep(40);
		assert.deepEqual(xs(readInk("c2").strokes), [2]);
	});

	it("a send removes only what went out from the server's copy", async () => {
		await other.draws("c3", S1);
		await sleep(30);
		const unsent = readInk("c3").strokes;
		off(); // the computer has not heard of the next strokes yet
		await other.draws("c3", S1, S2, S3);
		await sendPage("c3", pagePayload(null, unsent), unsent, async () => true);
		await sleep(40);
		assert.deepEqual(await onServer("c3"), [2, 3]);
	});

	it("clearing the page still clears it on the other device", async () => {
		await other.draws("d1", S1);
		await sleep(30);
		await route.DELETE(request("DELETE", "other"), ctx("d1"));
		await sleep(30);
		assert.deepEqual(xs(readInk("d1").strokes), []);
	});

	describe("editing strokes that were already sent", () => {
		/** The tablet's page after an edit: `sent` strokes still there, `fresh` ones new. */
		const edited = (sent: Stroke[], fresh: Stroke[]) => JSON.stringify({ thawed: "sk_kept00000001", strokes: [...fresh, ...sent], sent: sent.map((_, i) => fresh.length + i), edited: true });
		const uploads = (key: string, body: string) => route.PUT(request("PUT", "other", body), ctx(key));

		it("the tablet's edit reaches the server, an erased stroke included", async () => {
			writeInk("e1", { ...thawInk(readInk("e1"), { id: "sk_kept00000001", strokes: [S1, S2] }), strokes: [{ ...S1, fresh: false }], undo: [{ kind: "erase", removed: [{ index: 1, stroke: { ...S2, fresh: false } }] }] });
			flushInk();
			await sleep(40);
			const res = await route.GET(request("GET", "test"), ctx("e1"));
			assert.equal(res.status, 200);
			const draft = await res.json();
			assert.deepEqual(xs(draft.strokes), [1]);
			assert.equal(draft.edited, true);
		});

		it("the computer shows the edited page and sends it whole, once", async () => {
			writeKept("e2", { id: "sk_kept00000001", strokes: [S1, S2] });
			assert.equal((await uploads("e2", edited([S1], []))).status, 204);
			await sleep(30);
			const state = readInk("e2");
			assert.deepEqual(xs(state.strokes), [1]);
			assert.equal(hasNewInk(state), true, "an erased stroke is something to send");
			const payload = pagePayload(readKept("e2"), state.strokes, "web-canvas", state.thawed !== undefined);
			assert.deepEqual(xs(payload.strokes), [1], "the erased stroke is not sent again");
			await sendPage("e2", payload, state.strokes, async () => true);
			await sleep(40);
			assert.equal(hasNewInk(readInk("e2")), false);
			assert.deepEqual(xs(readKept("e2")?.strokes), [1]);
			assert.deepEqual(await onServer("e2"), []);
		});

		it("the tablet keeps an edit made after the computer sent", async () => {
			writeInk("e3", { strokes: [S3, { ...S1, fresh: false }], thawed: "sk_kept00000001", undo: [], redo: [] });
			await other.sends("e3", S1);
			await sleep(60);
			const state = readInk("e3");
			assert.deepEqual(xs(state.strokes), [3, 1], "still the whole page");
			assert.deepEqual(state.strokes.map((s) => s.fresh !== false), [true, false], "only the new stroke is new");
			assert.equal(hasNewInk(state), true);
		});

		it("a page that is not a drawing is refused", async () => {
			assert.equal((await uploads("e4", JSON.stringify({ thawed: 1, strokes: [], sent: [] }))).status, 400);
			assert.equal((await uploads("e4", JSON.stringify({ thawed: "sk_kept00000001", strokes: [{ size: 1 }], sent: [] }))).status, 400);
			assert.equal((await uploads("e4", "[]")).status, 400);
		});
	});
});
