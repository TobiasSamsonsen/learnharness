import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test, type TestContext } from "node:test";
import { createPluginHost, isPluginHostError, type PluginHostDependencies } from "../src/server/plugin-host.ts";
import type { PluginAgentService } from "../src/core/plugin-agents.ts";
import type { PluginInference, PluginLearningData } from "../src/core/plugins.ts";
import type { PluginWorkerService } from "../src/core/plugin-workers.ts";

function expectedRevision(files: [string, Buffer | string][]): string {
	const hash = createHash("sha256");
	for (const [file, content] of files) {
		const bytes = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
		hash.update(`${file.length}:${file}:${bytes.length}:`);
		hash.update(bytes);
	}
	return hash.digest("hex");
}

function fixture(t: TestContext, coreIds?: readonly string[]) {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-plugin-snapshot-"));
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	const directory = path.join(root, "data", "plugins");
	fs.mkdirSync(directory, { recursive: true });
	const core = coreIds
		? { directory: path.join(root, "app", "core-plugins"), dataDirectory: path.join(root, "data", "core-plugin-data"), ids: coreIds }
		: undefined;
	if (core) fs.mkdirSync(core.directory, { recursive: true });
	const deps: PluginHostDependencies = {
		directory,
		...(core ? { core } : {}),
		appVersion: "0.9.2",
		createServices() {
			return {
				learning: {} as PluginLearningData,
				inference: {} as PluginInference,
				agents: { dispose() {} } as PluginAgentService,
				workers: { dispose() {} } as PluginWorkerService,
				createBackgroundTool() { throw new Error("Unexpected background tool"); },
			};
		},
	};
	const host = createPluginHost(deps);
	t.after(() => host.dispose());

	function writePackage(
		id: string,
		origin: "core" | "community",
		options: {
			manifest?: Record<string, unknown>;
			files?: Record<string, string | Buffer>;
		} = {},
	): string {
		const code = origin === "core" ? path.join(core!.directory, id) : path.join(directory, id, "dist");
		fs.mkdirSync(code, { recursive: true });
		const manifest = {
			apiVersion: 1,
			id,
			name: id,
			version: "1.0.0",
			minAppVersion: "0.9.0",
			main: "main.js",
			styles: "styles.css",
			...options.manifest,
		};
		fs.writeFileSync(path.join(code, "manifest.json"), JSON.stringify(manifest));
		const defaults: Record<string, string | Buffer> = {
			"main.js": "export const version = 1;",
			"styles.css": "body { color: inherit; }",
			...options.files,
		};
		for (const [relative, content] of Object.entries(defaults)) {
			const target = path.join(code, ...relative.split("/"));
			fs.mkdirSync(path.dirname(target), { recursive: true });
			fs.writeFileSync(target, content);
		}
		return code;
	}

	return { root, directory, core, deps, host, writePackage };
}

const status = (expected: number) => (error: unknown) => isPluginHostError(error) && error.status === expected;

function trySymlink(target: string, linkPath: string, type: fs.symlink.Type): boolean {
	try {
		fs.symlinkSync(target, linkPath, type);
		return true;
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code;
		if (code === "EPERM" || code === "EACCES") return false;
		throw error;
	}
}

test("snapshotAsync computes the exact canonical SHA-256 revision and matches sync catalog snapshot", async t => {
	const f = fixture(t, ["core-one"]);
	const manifest = JSON.stringify({
		apiVersion: 1, id: "core-one", name: "core-one", version: "1.0.0", minAppVersion: "0.9.0", main: "main.js", styles: "styles.css",
	});
	const code = f.writePackage("core-one", "core", {
		files: {
			"manifest.json": manifest,
			"main.js": "export const version = 1;",
			"styles.css": "body{}",
			"assets/a/chunk.js": "export const a = 1;",
			"assets/b.svg": "<svg/>",
			"licenses/MIT.txt": "ignored non-asset subdir",
			"data/private.json": "ignored data subdir",
			".env": "ignored hidden file",
		},
	});
	await f.host.initialize();
	const info = f.host.list().find(p => p.id === "core-one")!;
	assert.equal(info.status, "disabled");
	assert.equal(
		info.revision,
		expectedRevision([
			["assets/a/chunk.js", "export const a = 1;"],
			["assets/b.svg", "<svg/>"],
			["main.js", "export const version = 1;"],
			["manifest.json", manifest],
			["styles.css", "body{}"],
		]),
	);

	// Catalog install uses sync snapshot() on staged files; after restart, discover()
	// uses snapshotAsync() and must match the persisted revision bit-for-bit.
	await f.host.setCommunityEnabled(true);
	const catalogManifest = JSON.stringify({
		apiVersion: 1, id: "cat-one", name: "cat-one", version: "1.0.0", minAppVersion: "0.9.0", main: "main.js",
	});
	const files = new Map<string, Buffer>([
		["manifest.json", Buffer.from(catalogManifest)],
		["main.js", Buffer.from("export const ok = true;")],
		["assets/nested/mod.js", Buffer.from("export const n = 2;")],
	]);
	const listing = { id: "cat-one", name: "cat-one", author: "test", description: "test", repository: "owner/repo", releases: [] };
	const release = { version: "1.0.0", apiVersion: 1 as const, minAppVersion: "0.9.0", tag: "v1.0.0", asset: "cat-one.zip", sha256: "a".repeat(64), publishedAt: "2026-01-01T00:00:00Z" };
	await f.host.installFromCatalog(listing, release, "Install", files, new AbortController().signal);
	const installedRevision = f.host.list().find(p => p.id === "cat-one")!.revision;
	assert.equal(
		installedRevision,
		expectedRevision([
			["assets/nested/mod.js", "export const n = 2;"],
			["main.js", "export const ok = true;"],
			["manifest.json", catalogManifest],
		]),
	);
	await f.host.dispose();

	const restarted = createPluginHost(f.deps);
	t.after(() => restarted.dispose());
	await restarted.initialize();
	const reloaded = restarted.list().find(p => p.id === "cat-one")!;
	assert.equal(reloaded.revision, installedRevision);
	assert.equal(reloaded.repository, "owner/repo");
	assert.ok(fs.existsSync(code));
});

test("disabled plugins detect same-size tampering before enable and hydrate pinned assets on enable", async t => {
	const f = fixture(t, ["clean-core", "tampered-core"]);
	const cleanCode = f.writePackage("clean-core", "core", {
		files: {
			"main.js": "export const version = 1;",
			"assets/sub/chunk.js": "export const chunk = 1;",
		},
	});
	const tamperedCode = f.writePackage("tampered-core", "core", {
		files: {
			"main.js": "export const version = 1;",
			"assets/sub/chunk.js": "export const chunk = 1;",
		},
	});

	await f.host.initialize();
	assert.throws(() => f.host.asset("clean-core", ["main.js"]), status(409));

	// Tamper with a nested asset using the exact same byte length before enabling.
	fs.writeFileSync(path.join(tamperedCode, "assets", "sub", "chunk.js"), "export const chunk = 2;");
	await f.host.setEnabled("tampered-core", true);
	const tampered = f.host.list().find(p => p.id === "tampered-core")!;
	assert.equal(tampered.status, "error");
	assert.match(tampered.error!, /Restart required/);
	assert.throws(() => f.host.asset("tampered-core", ["main.js"]), status(409));

	// Untampered plugin hydrates pinned files on enable and serves them even after on-disk edits.
	await f.host.setEnabled("clean-core", true);
	const active = f.host.list().find(p => p.id === "clean-core")!;
	assert.equal(active.status, "active");
	const originalRevision = active.revision;
	assert.equal(Buffer.from(f.host.asset("clean-core", ["main.js"]).bytes).toString(), "export const version = 1;");
	assert.equal(Buffer.from(f.host.asset("clean-core", ["assets", "sub", "chunk.js"]).bytes).toString(), "export const chunk = 1;");
	assert.throws(() => f.host.asset("clean-core", ["manifest.json"]), status(404));
	assert.throws(() => f.host.asset("clean-core", ["assets", "..", "main.js"]), status(400));

	fs.writeFileSync(path.join(cleanCode, "main.js"), "export const version = 2;");
	fs.writeFileSync(path.join(cleanCode, "assets", "sub", "chunk.js"), "export const chunk = 2;");
	await f.host.refresh();
	const changed = f.host.list().find(p => p.id === "clean-core")!;
	assert.equal(changed.revision, originalRevision);
	assert.match(changed.error!, /Restart required/);
	assert.equal(Buffer.from(f.host.asset("clean-core", ["main.js"]).bytes).toString(), "export const version = 1;");
	assert.equal(Buffer.from(f.host.asset("clean-core", ["assets", "sub", "chunk.js"]).bytes).toString(), "export const chunk = 1;");
});

test("missing builds, missing declared entries, and first valid build discovery preserve error semantics", async t => {
	const f = fixture(t);
	fs.mkdirSync(path.join(f.directory, "unbuilt", "src"), { recursive: true });
	const missingEntry = path.join(f.directory, "missing-entry", "dist");
	fs.mkdirSync(missingEntry, { recursive: true });
	fs.writeFileSync(path.join(missingEntry, "manifest.json"), JSON.stringify({
		apiVersion: 1, id: "missing-entry", name: "missing-entry", version: "1.0.0", minAppVersion: "0.9.0", main: "main.js",
	}));

	await f.host.initialize();
	const unbuilt = f.host.list().find(p => p.id === "unbuilt")!;
	assert.equal(unbuilt.status, "error");
	assert.match(unbuilt.error!, /dist\/manifest\.json/);
	const missing = f.host.list().find(p => p.id === "missing-entry")!;
	assert.equal(missing.status, "error");
	assert.match(missing.error!, /Missing plugin entry: main\.js/);

	// First valid build of a previously unbuilt package is ordinary discovery, not Restart required.
	f.writePackage("unbuilt", "community");
	await f.host.refresh();
	const built = f.host.list().find(p => p.id === "unbuilt")!;
	assert.equal(built.status, "disabled");
	assert.equal(built.error, undefined);
	await f.host.setCommunityEnabled(true);
	await f.host.setEnabled("unbuilt", true);
	assert.equal(f.host.list().find(p => p.id === "unbuilt")!.status, "active");
});

test("parallel discovery preserves core conflict isolation and deterministic sorted listing", async t => {
	const f = fixture(t, ["z-core", "a-core"]);
	f.writePackage("z-core", "core");
	f.writePackage("a-core", "core");
	f.writePackage("a-core", "community");
	f.writePackage("m-community", "community");

	await f.host.initialize();
	assert.deepEqual(
		f.host.list().map(p => [p.id, p.origin, p.status]),
		[
			["a-core", "core", "disabled"],
			["m-community", "community", "disabled"],
			["z-core", "core", "disabled"],
		],
	);
	assert.equal(f.host.conflicts().length, 1);
	assert.equal(f.host.conflicts()[0]!.id, "a-core");
	assert.match(f.host.conflicts()[0]!.error, /reserved/i);
});

test("symlinked package trees and post-activation symlinks fail closed", async t => {
	const f = fixture(t, ["sym-core"]);
	const outside = path.join(f.root, "outside");
	fs.mkdirSync(outside, { recursive: true });
	fs.writeFileSync(path.join(outside, "leak.js"), "export const leak = true;");
	const probeLink = path.join(f.root, "probe-link");
	const dirLinkType: fs.symlink.Type = process.platform === "win32" ? "junction" : "dir";
	if (!trySymlink(outside, probeLink, dirLinkType)) {
		t.skip("Directory symlinks/junctions are not permitted in this environment");
		return;
	}
	fs.rmSync(probeLink, { recursive: true, force: true });

	const code = f.writePackage("sym-core", "core");
	fs.symlinkSync(outside, path.join(code, "assets"), dirLinkType);
	await f.host.initialize();
	const discovered = f.host.list().find(p => p.id === "sym-core")!;
	assert.equal(discovered.status, "error");
	assert.match(discovered.error!, /Symlinks/i);

	// Verify post-activation symlink swap revokes asset() immediately.
	fs.rmSync(path.join(code, "assets"), { recursive: true, force: true });
	fs.mkdirSync(path.join(code, "assets"), { recursive: true });
	fs.writeFileSync(path.join(code, "assets", "ok.js"), "export const ok = 1;");
	const host2 = createPluginHost(f.deps);
	t.after(() => host2.dispose());
	await host2.initialize();
	await host2.setEnabled("sym-core", true);
	assert.equal(Buffer.from(host2.asset("sym-core", ["assets", "ok.js"]).bytes).toString(), "export const ok = 1;");
	fs.rmSync(path.join(code, "assets"), { recursive: true, force: true });
	fs.symlinkSync(outside, path.join(code, "assets"), dirLinkType);
	assert.throws(() => host2.asset("sym-core", ["assets", "ok.js"]), status(404));
});
