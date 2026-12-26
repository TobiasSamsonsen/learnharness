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
