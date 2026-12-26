/**
 * Boot optimization guards:
 * - remote-model-catalog skips loading @earendil-works/pi-ai/providers/all when no snapshot exists,
 *   and restores saved models into the global overlay when data/model-catalog.json is present.
 * - instrumentation.ts register() returns immediately without blocking on plugin initialization
 *   or importing remote-model-catalog / lecture-note-reading on an empty data dir.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { pathToFileURL } from "node:url";

const ROOT = path.resolve(import.meta.dirname, "..");
const TSX_CLI = path.join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "lh-boot-opt-"));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

function runChild(script: string, extraEnv: Record<string, string> = {}) {
	const file = path.join(TMP, `probe-${Math.random().toString(36).slice(2)}.mts`);
	fs.writeFileSync(file, script, "utf8");
	const res = spawnSync(process.execPath, [TSX_CLI, file], {
		cwd: ROOT,
		env: { ...process.env, ...extraEnv },
		encoding: "utf8",
		timeout: 30_000,
	});
	assert.equal(res.status, 0, `child failed (status=${res.status}):\nstdout: ${res.stdout}\nstderr: ${res.stderr}`);
	return JSON.parse(res.stdout.trim()) as Record<string, unknown>;
}

describe("remote-model-catalog lazy loading", () => {
	it("skips @earendil-works/pi-ai/providers/all when model-catalog.json is absent", () => {
		const dataDir = path.join(TMP, "empty-catalog");
		fs.mkdirSync(dataDir, { recursive: true });
		const out = runChild(
			`
import { registerHooks } from "node:module";
const loaded: string[] = [];
registerHooks({
	resolve(specifier, context, next) {
		if (specifier.includes("pi-ai/providers/all")) loaded.push(specifier);
		return next(specifier, context);
	},
});
const { initializeModelCatalog } = await import(${JSON.stringify(pathToFileURL(path.join(ROOT, "src", "server", "remote-model-catalog.ts")).href)});
await initializeModelCatalog();
const overlay = (globalThis as Record<symbol, ReadonlyMap<string, unknown[]> | undefined>)[Symbol.for("lh.model-catalog-overlay")];
console.log(JSON.stringify({ loaded, overlaySize: overlay?.size ?? -1 }));
`,
			{ LH_DATA_DIR: dataDir, LH_AUTH_FILE: path.join(dataDir, "auth.json") },
		);
		assert.deepEqual(out.loaded, []);
		assert.equal(out.overlaySize, 0);
	});

	it("restores valid models from model-catalog.json into the global overlay", async () => {
		const dataDir = path.join(TMP, "populated-catalog");
		fs.mkdirSync(dataDir, { recursive: true });
		const { builtinProviders } = await import("@earendil-works/pi-ai/providers/all");
		const openai = builtinProviders().find((p) => p.id === "openai");
		const sample = openai!.getModels()[0]!;
		const extra = {
			id: "gpt-boot-opt-test-model",
			name: "Boot Opt Test Model",
			api: sample.api,
			baseUrl: sample.baseUrl,
			reasoning: false,
			input: ["text"],
			cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 },
			contextWindow: 128000,
			maxTokens: 4096,
		};
		fs.writeFileSync(path.join(dataDir, "model-catalog.json"), JSON.stringify({ version: 1, providers: { openai: [extra] } }), "utf8");
		const out = runChild(
			`
const { initializeModelCatalog } = await import(${JSON.stringify(pathToFileURL(path.join(ROOT, "src", "server", "remote-model-catalog.ts")).href)});
await initializeModelCatalog();
const overlay = (globalThis as Record<symbol, ReadonlyMap<string, { id: string }[]> | undefined>)[Symbol.for("lh.model-catalog-overlay")];
console.log(JSON.stringify({ ids: overlay?.get("openai")?.map((m) => m.id) ?? [] }));
`,
			{ LH_DATA_DIR: dataDir, LH_AUTH_FILE: path.join(dataDir, "auth.json") },
		);
		assert.deepEqual(out.ids, ["gpt-boot-opt-test-model"]);
	});
});

describe("instrumentation register()", () => {
	it("returns without blocking on plugins or loading unused catalog/lecture-note modules", () => {
		const dataDir = path.join(TMP, "empty-boot");
		fs.mkdirSync(dataDir, { recursive: true });
		const out = runChild(
			`
import { registerHooks } from "node:module";
const imported: string[] = [];
registerHooks({
	resolve(specifier, context, next) {
		if (
			specifier.includes("remote-model-catalog")
			|| specifier.includes("lecture-note-reading")
			|| specifier.includes("src/server/plugins")
			|| specifier.includes("sync-service")
		) {
			imported.push(specifier);
		}
		return next(specifier, context);
	},
});
const { register } = await import(${JSON.stringify(pathToFileURL(path.join(ROOT, "instrumentation.ts")).href)});
await register();
// Immediately after register() resolves, none of the deferred/conditional modules have blocked it.
console.log(JSON.stringify({ importedAtResolve: imported.slice(), pluginsGlobalAtResolve: Boolean((globalThis as Record<string, unknown>).__lhPlugins) }));
process.exit(0);
`,
			{
				NEXT_RUNTIME: "nodejs",
				NODE_ENV: "production",
				LH_SYNC: "0",
				LH_DATA_DIR: dataDir,
				LH_AUTH_FILE: path.join(dataDir, "auth.json"),
			},
		);
		assert.deepEqual(out.importedAtResolve, []);
		assert.equal(out.pluginsGlobalAtResolve, false);
	});
});

describe("Wave 2A: lightweight home SSR & single-pass chat scan", () => {
	it("today-overview.ts and firstComposerModel load zero pi-ai / undici / stores / keys / courses modules", () => {
		const dataDir = path.join(TMP, "clean-today");
		fs.mkdirSync(dataDir, { recursive: true });
		const out = runChild(
			`
import { registerHooks } from "node:module";
const forbidden: string[] = [];
registerHooks({
	resolve(specifier, context, next) {
		if (/pi-ai|pi-agent-core|undici|ajv|openai|src\\/server\\/(?:stores|keys|courses|model-catalog|study|custom-provider)/.test(specifier)) {
			forbidden.push(specifier);
		}
		return next(specifier, context);
	},
});
const { todayOverview, todayOverviewAsync, firstComposerModel } = await import(${JSON.stringify(pathToFileURL(path.join(ROOT, "src", "server", "today-overview.ts")).href)});
const seed = firstComposerModel({ strong: { model: { provider: "openai", id: "gpt-5" }, thinkingLevel: "medium" } });
const syncRes = todayOverview();
const asyncRes = await todayOverviewAsync();
console.log(JSON.stringify({
	forbidden,
	seed,
	parity: JSON.stringify(syncRes) === JSON.stringify(asyncRes),
	totalActive: syncRes.totalActive,
}));
`,
			{ LH_DATA_DIR: dataDir, LH_AUTH_FILE: path.join(dataDir, "auth.json") },
		);
		assert.deepEqual(out.forbidden, []);
		assert.deepEqual(out.seed, { model: { provider: "openai", id: "gpt-5" }, thinkingLevel: "medium" });
		assert.equal(out.parity, true);
		assert.equal(out.totalActive, 0);
	});

	it("importing src/server/stores.ts does not eagerly load pi-ai/providers/all or custom-provider", () => {
		const dataDir = path.join(TMP, "clean-stores");
		fs.mkdirSync(dataDir, { recursive: true });
		const out = runChild(
			`
import { registerHooks } from "node:module";
const loaded: string[] = [];
registerHooks({
	resolve(specifier, context, next) {
		if (/pi-ai\\/providers\\/all|custom-provider/.test(specifier)) loaded.push(specifier);
		return next(specifier, context);
	},
});
const { stores } = await import(${JSON.stringify(pathToFileURL(path.join(ROOT, "src", "server", "stores.ts")).href)});
console.log(JSON.stringify({ loaded, hasChatStore: Boolean(stores.chatStore) }));
`,
			{ LH_DATA_DIR: dataDir, LH_AUTH_FILE: path.join(dataDir, "auth.json") },
		);
		assert.deepEqual(out.loaded, []);
		assert.equal(out.hasChatStore, true);
	});

	it("todayOverviewAsync scans each chat file once (stat once, read once cold, 0 reads warm) and matches sync output", () => {
		const dataDir = path.join(TMP, "single-pass-today");
		fs.mkdirSync(dataDir, { recursive: true });
		const out = runChild(
			`
import { createRequire, syncBuiltinESMExports } from "node:module";
const require = createRequire(import.meta.url);
const fs = require("node:fs") as typeof import("node:fs");
const { seed } = await import(${JSON.stringify(pathToFileURL(path.join(ROOT, "scripts", "perf", "seed.mjs")).href)});
seed(process.env.LH_DATA_DIR!, { chats: 20, nodes: 10, longTurns: 3 });

let statSync = 0, statAsync = 0, readSync = 0, readAsync = 0;
const oStatSync = fs.statSync, oStatAsync = fs.promises.stat, oReadSync = fs.readFileSync, oReadAsync = fs.promises.readFile;
fs.statSync = ((...a: Parameters<typeof oStatSync>) => { statSync++; return oStatSync.apply(fs, a); }) as typeof oStatSync;
fs.promises.stat = ((...a: Parameters<typeof oStatAsync>) => { statAsync++; return oStatAsync.apply(fs.promises, a); }) as typeof oStatAsync;
fs.readFileSync = ((...a: Parameters<typeof oReadSync>) => { readSync++; return oReadSync.apply(fs, a); }) as typeof oReadSync;
fs.promises.readFile = ((...a: Parameters<typeof oReadAsync>) => { readAsync++; return oReadAsync.apply(fs.promises, a); }) as typeof oReadAsync;
syncBuiltinESMExports();

const { todayOverview, todayOverviewAsync } = await import(${JSON.stringify(pathToFileURL(path.join(ROOT, "src", "server", "today-overview.ts")).href)});
const totalChats = fs.readdirSync(process.env.LH_DATA_DIR! + "/chats").filter((f) => f.endsWith(".json")).length;

const fixedNow = Date.now();
const realNow = Date.now;
Date.now = () => fixedNow;
try {
	statSync = statAsync = readSync = readAsync = 0;
	const coldAsync = await todayOverviewAsync();
	const coldCounts = { statSync, statAsync, readSync, readAsync };

	statSync = statAsync = readSync = readAsync = 0;
	const warmAsync = await todayOverviewAsync();
	const warmCounts = { statSync, statAsync, readSync, readAsync };

	statSync = statAsync = readSync = readAsync = 0;
	const warmSync = todayOverview();
	const warmSyncCounts = { statSync, statAsync, readSync, readAsync };

	console.log(JSON.stringify({
		totalChats,
		coldCounts,
		warmCounts,
		warmSyncCounts,
		parity: JSON.stringify(coldAsync) === JSON.stringify(warmAsync) && JSON.stringify(warmAsync) === JSON.stringify(warmSync),
	}));
} finally {
	Date.now = realNow;
}
`,
			{ LH_DATA_DIR: dataDir, LH_AUTH_FILE: path.join(dataDir, "auth.json") },
		);
		const totalChats = out.totalChats as number;
		const coldCounts = out.coldCounts as { statSync: number; statAsync: number; readSync: number; readAsync: number };
		const warmCounts = out.warmCounts as { statSync: number; statAsync: number; readSync: number; readAsync: number };
		const warmSyncCounts = out.warmSyncCounts as { statSync: number; statAsync: number; readSync: number; readAsync: number };
		assert.equal(out.parity, true);
		assert.equal(coldCounts.statSync, 0);
		assert.equal(coldCounts.statAsync, totalChats, "cold async must stat each chat file exactly once");
		assert.equal(coldCounts.readAsync, totalChats, "cold async must read each chat file exactly once (no duplicate course-chat reads)");
		assert.equal(warmCounts.statSync, 0);
		assert.equal(warmCounts.statAsync, totalChats, "warm async must stat each chat file once");
		assert.equal(warmCounts.readAsync, 0, "warm async must not re-read any unchanged chat file");
		assert.equal(warmSyncCounts.statSync, totalChats, "warm sync must stat each chat file once");
	});
});
