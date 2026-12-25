/**
 * The Sync settings screen's requests (components/settings/sync-client.ts)
 * against a fetch stub: which endpoint and body each action uses, that a
 * server refusal comes back as the server's own sentence, and that nothing
 * throws when the network is down.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
	answerHeld,
	compareSync,
	disconnectSync,
	loadBackups,
	loadSyncState,
	restoreBackup,
	runSetup,
	sendLeftOut,
	runSyncRound,
	saveSyncRepo,
	saveSyncSources,
	saveSyncToken,
} from "../components/settings/sync-client.ts";

const real = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = real;
});

interface Seen {
	method: string;
	url: string;
	body: unknown;
}
function stub(routes: Record<string, { status?: number; json?: unknown } | "down">): Seen[] {
	const seen: Seen[] = [];
	globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
		const method = init?.method ?? "GET";
		const url = String(input);
		seen.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
		const route = routes[`${method} ${url}`];
		if (route === "down") throw new TypeError("fetch failed");
		if (!route) return new Response(JSON.stringify({ error: "no route" }), { status: 500 });
		return new Response(JSON.stringify(route.json ?? {}), { status: route.status ?? 200 });
	}) as typeof fetch;
	return seen;
}

describe("sync-client", () => {
	it("saves the repo to the settings section", async () => {
		const seen = stub({ "PUT /api/settings/sync": { json: { settings: {} } } });
		assert.equal(await saveSyncRepo("me/sync"), null);
		assert.deepEqual(seen[0], { method: "PUT", url: "/api/settings/sync", body: { repo: "me/sync", sources: false } });
	});

	it("keeps the source-files switch when the repo is saved, and saves the switch with the saved repo", async () => {
		const seen = stub({ "PUT /api/settings/sync": { json: { settings: {} } } });
		assert.equal(await saveSyncRepo("me/sync", true), null);
		assert.deepEqual(seen[0], { method: "PUT", url: "/api/settings/sync", body: { repo: "me/sync", sources: true } });
		assert.equal(await saveSyncSources("me/sync", false), null);
		assert.deepEqual(seen[1], { method: "PUT", url: "/api/settings/sync", body: { repo: "me/sync", sources: false } });
		stub({ "GET /api/sync": { json: { configured: true } }, "GET /api/settings": { json: { settings: { sync: { repo: "me/sync", sources: true } } } } });
		assert.equal((await loadSyncState()).sources, true);
	});

	it("hands back the server's own sentence when it refuses", async () => {
		stub({ "PUT /api/settings/sync": { status: 400, json: { error: "repo must look like owner/repo" } } });
		assert.equal(await saveSyncRepo("nope"), "repo must look like owner/repo");
	});

	it("falls back to a plain sentence when the refusal has no body", async () => {
		globalThis.fetch = (async () => new Response("<html>", { status: 502 })) as typeof fetch;
		assert.equal(await saveSyncRepo("me/sync"), "Could not save the repository (502)");
	});

	it("sends the token to the key store and removes it from there", async () => {
		const seen = stub({
			"PUT /api/keys/LH_GITHUB_SYNC_TOKEN": { json: { status: {} } },
			"DELETE /api/keys/LH_GITHUB_SYNC_TOKEN": { json: { status: {} } },
		});
		assert.equal(await saveSyncToken("github_pat_abcdefghijklmnopqrstuvwxyz"), null);
		assert.deepEqual(seen[0]?.body, { value: "github_pat_abcdefghijklmnopqrstuvwxyz" });
	});

	it("disconnects by forgetting the last sync before the token goes, so connecting again starts with the setup", async () => {
		const seen = stub({ "DELETE /api/sync": { json: {} }, "DELETE /api/keys/LH_GITHUB_SYNC_TOKEN": { json: {} } });
		assert.equal(await disconnectSync(), null);
		assert.deepEqual(seen.map((s) => `${s.method} ${s.url}`), ["DELETE /api/sync", "DELETE /api/keys/LH_GITHUB_SYNC_TOKEN"]);
	});

	it("reads the status and the saved repo together", async () => {
		stub({
			"GET /api/sync": { json: { configured: true, repo: "me/sync" } },
			"GET /api/settings": { json: { settings: { sync: { repo: "me/sync" } } } },
		});
		const s = await loadSyncState();
		assert.equal(s.status?.repo, "me/sync");
		assert.equal(s.repo, "me/sync");
	});

	it("reads a record with no sync section as an empty repo, and an unreadable one as unknown", async () => {
		stub({ "GET /api/sync": { json: {} }, "GET /api/settings": { json: { settings: null } } });
		assert.equal((await loadSyncState()).repo, "");
		stub({ "GET /api/sync": { json: {} }, "GET /api/settings": { status: 500, json: {} } });
		assert.equal((await loadSyncState()).repo, null);
	});

	it("runs a round and returns its status, or the error", async () => {
		stub({ "POST /api/sync/run": { json: { configured: true, lastOkAt: "t" } } });
		const ok = await runSyncRound();
		assert.equal(ok.error, null);
		assert.equal(ok.status?.lastOkAt, "t");
		stub({ "POST /api/sync/run": { status: 500, json: { error: "boom" } } });
		assert.deepEqual(await runSyncRound(), { status: null, error: "boom" });
	});

	it("compares, and runs the setup on exactly that comparison", async () => {
		const seen = stub({ "POST /api/sync/setup": { json: { comparison: { fingerprint: "f" }, status: { configured: true }, changed: false, error: null } } });
		assert.equal((await compareSync()).comparison?.fingerprint, "f");
		assert.equal((await runSetup("combine", { a: "repo" }, "f")).status?.configured, true);
		assert.deepEqual(seen.map((s) => s.body), [{ action: "compare" }, { action: "run", mode: "combine", choices: { a: "repo" }, fingerprint: "f" }]);
	});

	it("hands back the server's reason, and that something had changed", async () => {
		stub({ "POST /api/sync/setup": { json: { comparison: null, status: {}, changed: true, error: { code: "changed", message: "Look again." } } } });
		assert.deepEqual(await compareSync(), { comparison: null, error: "Look again." });
		const r = await runSetup("repo", {}, "f");
		assert.equal(r.changed, true);
		assert.equal(r.error, "Look again.");
	});

	it("answers for exactly the versions shown, sends what was left out, and restores by id", async () => {
		const seen = stub({ "POST /api/sync/answer": { json: {} }, "POST /api/sync/left-out": { json: {} }, "POST /api/sync/backups": { json: { status: {}, error: "gone" } }, "GET /api/sync/backups": { json: { backups: [] } } });
		await answerHeld("matte", "repo", "x:y");
		await sendLeftOut("mine");
		assert.equal((await restoreBackup("b1")).error, "gone");
		assert.deepEqual(await loadBackups(), []);
		assert.deepEqual(seen.map((s) => s.body), [{ key: "matte", side: "repo", stamp: "x:y" }, { key: "mine" }, { id: "b1" }, undefined]);
	});

	it("never throws when the network is down", async () => {
		stub({ "PUT /api/settings/sync": "down", "POST /api/sync/run": "down", "GET /api/sync": "down", "GET /api/settings": "down" });
		assert.equal(await saveSyncRepo("me/sync"), "Could not save the repository");
		assert.deepEqual(await runSyncRound(), { status: null, error: "Sync failed" });
		assert.deepEqual(await loadSyncState(), { status: null, repo: null, sources: false });
		stub({ "POST /api/sync/setup": "down", "DELETE /api/sync": "down", "GET /api/sync/backups": "down" });
		assert.deepEqual(await compareSync(), { comparison: null, error: "Could not compare this device with the repo" });
		assert.deepEqual(await runSetup("repo", {}, "f"), { status: null, changed: false, error: "The setup did not finish" });
		assert.equal(await disconnectSync(), "Could not stop the sync");
		assert.deepEqual(await loadBackups(), []);
	});
});
