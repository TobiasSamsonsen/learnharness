import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { buildCorePlugins, buildCorePluginsAsync, validateCorePackages } from "../scripts/build-core-plugins.mjs";
import {
	AUTHORING_DOCS,
	AUTHORING_EXAMPLES,
	AUTHORING_PROJECTS,
	AUTHORING_ZIP,
	buildPluginAuthoring,
} from "../scripts/build-plugin-authoring.mjs";

function writeFile(file: string, content: string) {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, content, "utf8");
}

function createCorePluginFixture(ids: string[]) {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-core-build-cache-"));
	writeFile(path.join(root, "package.json"), JSON.stringify({ name: "fixture", version: "0.9.2" }) + "\n");
	writeFile(path.join(root, "core-plugins.json"), JSON.stringify(ids) + "\n");
	for (const id of ids) {
		const dir = path.join(root, "plugins", id);
		writeFile(path.join(dir, "manifest.json"), JSON.stringify({
			id,
			name: `Plugin ${id}`,
			version: "0.1.0",
			apiVersion: 1,
			minAppVersion: "0.9.2",
			main: "main.js",
		}) + "\n");
		writeFile(path.join(dir, "src", "main.js"), `export const pluginId = ${JSON.stringify(id)};\n`);
	}
	const fakeBuild = (_args: string[], cwd: string) => {
		const dist = path.join(cwd, "dist");
		fs.rmSync(dist, { recursive: true, force: true });
		fs.mkdirSync(dist, { recursive: true });
		fs.copyFileSync(path.join(cwd, "manifest.json"), path.join(dist, "manifest.json"));
		fs.copyFileSync(path.join(cwd, "src", "main.js"), path.join(dist, "main.js"));
	};
	return { root, fakeBuild };
}

function createAuthoringFixture() {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-authoring-cache-"));
	const typeRunsFile = path.join(root, ".type-runs.log");
	writeFile(path.join(root, "package.json"), JSON.stringify({
		name: "fixture",
		version: "0.9.2",
		dependencies: {
			"@earendil-works/pi-agent-core": "1.0.0",
			"@earendil-works/pi-ai": "1.0.0",
			typebox: "1.0.0",
		},
	}) + "\n");
	writeFile(path.join(root, "LICENSE"), "AGPL-3.0-only\n");
	writeFile(path.join(root, "scripts", "install-plugin-local.mjs"), "// installer\n");
	writeFile(path.join(root, "scripts", "build-plugin-authoring.mjs"), "// script\n");
	writeFile(path.join(root, "scripts", "build-plugin-types.mjs"), `
import * as fs from "node:fs";
import * as path from "node:path";
const out = process.argv[2];
fs.appendFileSync(${JSON.stringify(typeRunsFile)}, "run\\n");
fs.mkdirSync(path.join(out, "src", "core"), { recursive: true });
for (const name of ["plugins", "plugin-agents", "plugin-ui", "plugin-questions", "plugin-submissions", "plugin-problems", "plugin-view-context", "plugin-tree"]) {
	fs.writeFileSync(path.join(out, "src", "core", name + ".d.ts"), "export type X = string;\\n");
}
fs.writeFileSync(path.join(out, "index.d.ts"), 'export type * from "./src/core/plugins.ts";\\n');
fs.writeFileSync(path.join(out, "package.json"), JSON.stringify({ name: "learnharness-plugin-api", version: "1.0.0" }) + "\\n");
`);
	writeFile(path.join(root, "scripts", "build-plugin-api-reference.mjs"), `
import * as fs from "node:fs";
import * as path from "node:path";
const out = process.argv[3];
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "README.md"), "# API Reference\\n");
`);
	for (const doc of AUTHORING_DOCS) {
		writeFile(path.join(root, "docs", doc), `# ${doc}\n`);
	}
	for (const id of AUTHORING_EXAMPLES) {
		const dir = path.join(root, "examples", "plugins", id);
		writeFile(path.join(dir, "README.md"), `# ${id}\n`);
		writeFile(path.join(dir, "dist", "manifest.json"), JSON.stringify({
			id, name: id, version: "0.1.0", apiVersion: 1, minAppVersion: "0.9.0", main: "main.js",
		}) + "\n");
		writeFile(path.join(dir, "dist", "main.js"), "export default {};\n");
	}
	for (const id of AUTHORING_PROJECTS) {
		const dir = path.join(root, "plugins", id);
		writeFile(path.join(dir, "README.md"), `# ${id}\n`);
		writeFile(path.join(dir, "LICENSE"), "AGPL\n");
		writeFile(path.join(dir, "manifest.json"), JSON.stringify({ id, apiVersion: 1 }) + "\n");
		writeFile(path.join(dir, "package.json"), JSON.stringify({ name: id }) + "\n");
		writeFile(path.join(dir, "package-lock.json"), "{}\n");
		writeFile(path.join(dir, "src", "main.ts"), `export const id = ${JSON.stringify(id)};\n`);
	}
	writeFile(path.join(root, "skills", "learnharness-plugins", "SKILL.md"), "See ../../docs/plugin-authoring.md\n");
	writeFile(path.join(root, "skills", "learnharness-plugins", "README.md"), "# Skill\n");
	for (const name of ["plugins", "plugin-agents", "plugin-ui", "plugin-questions", "plugin-submissions", "plugin-problems", "plugin-view-context", "plugin-tree"]) {
		writeFile(path.join(root, "src", "core", `${name}.ts`), `export type ${name.replace(/-/g, "_")} = string;\n`);
	}
	const countTypeRuns = () => fs.existsSync(typeRunsFile) ? fs.readFileSync(typeRunsFile, "utf8").trim().split("\n").filter(Boolean).length : 0;
	return { root, countTypeRuns };
}

describe("build-core-plugins --if-stale and parallel execution", () => {
	it("skips when fresh, stores stamp outside core-plugins, and rebuilds on input or output changes", () => {
		const { root, fakeBuild } = createCorePluginFixture(["alpha", "beta"]);
		try {
			let runs = 0;
			const run = (args: string[], cwd: string) => { runs++; fakeBuild(args, cwd); };

			const first = buildCorePlugins(root, { run, ifStale: true });
			assert.equal(first.skipped, false);
			assert.equal(runs, 2);
			validateCorePackages(root, path.join(root, "core-plugins"));
			assert.equal(fs.existsSync(path.join(root, ".next", "cache", "lh-core-plugins.stamp")), true);
			assert.deepEqual(fs.readdirSync(path.join(root, "core-plugins")).sort(), ["alpha", "beta"]);

			// Up to date: skips without running builds
			const second = buildCorePlugins(root, { run, ifStale: true });
			assert.equal(second.skipped, true);
			assert.equal(runs, 2);

			// Unconditional build (default) always rebuilds
			const unconditional = buildCorePlugins(root, { run });
			assert.equal(unconditional.skipped, false);
			assert.equal(runs, 4);

			// Immediately fresh again after unconditional build
			assert.equal(buildCorePlugins(root, { run, ifStale: true }).skipped, true);
			assert.equal(runs, 4);

			// Editing a plugin source file invalidates the stamp
			writeFile(path.join(root, "plugins", "alpha", "src", "main.js"), 'export const pluginId = "alpha-v2";\n');
			const afterInputEdit = buildCorePlugins(root, { run, ifStale: true });
			assert.equal(afterInputEdit.skipped, false);
			assert.equal(runs, 6);
			assert.ok(fs.readFileSync(path.join(root, "core-plugins", "alpha", "main.js"), "utf8").includes("alpha-v2"));

			// Tampering with built output invalidates the stamp
			fs.rmSync(path.join(root, "core-plugins", "beta", "main.js"));
			const afterOutputDelete = buildCorePlugins(root, { run, ifStale: true });
			assert.equal(afterOutputDelete.skipped, false);
			assert.equal(runs, 8);
			assert.equal(fs.existsSync(path.join(root, "core-plugins", "beta", "main.js")), true);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	it("runs plugin builds in parallel via buildCorePluginsAsync", async () => {
		const { root, fakeBuild } = createCorePluginFixture(["alpha", "beta", "gamma"]);
		try {
			let active = 0;
			let peak = 0;
			const result = await buildCorePluginsAsync(root, {
				ifStale: true,
				run: async (args: string[], cwd: string) => {
					active++;
					peak = Math.max(peak, active);
					await new Promise(resolve => setTimeout(resolve, 25));
					fakeBuild(args, cwd);
					active--;
				},
			});
			assert.equal(result.skipped, false);
			assert.equal(peak, 3, "all three plugin builds should run concurrently");
			assert.equal((await buildCorePluginsAsync(root, { ifStale: true, run: async () => { throw new Error("should skip"); } })).skipped, true);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});
});

describe("build-plugin-authoring --if-stale", () => {
	it("skips when fresh and rebuilds when docs, transitive type sources, or outputs change", () => {
		const { root, countTypeRuns } = createAuthoringFixture();
		try {
			const first = buildPluginAuthoring({ root, ifStale: true });
			assert.equal(first.skipped, false);
			assert.equal(countTypeRuns(), 1);
			assert.equal(fs.existsSync(path.join(root, "public", "plugin-authoring", AUTHORING_ZIP)), true);
			assert.equal(fs.existsSync(path.join(root, ".next", "cache", "lh-plugin-authoring.stamp")), true);

			// Fresh skip avoids spawning tsc / API reference generation
			const second = buildPluginAuthoring({ root, ifStale: true });
			assert.equal(second.skipped, true);
			assert.equal(countTypeRuns(), 1);

			// Unconditional build always runs
			const forced = buildPluginAuthoring({ root });
			assert.equal(forced.skipped, false);
			assert.equal(countTypeRuns(), 2);

			// Editing a transitive type dependency (plugin-tree.ts) invalidates the stamp
			writeFile(path.join(root, "src", "core", "plugin-tree.ts"), "export type plugin_tree = number;\n");
			const afterTypeEdit = buildPluginAuthoring({ root, ifStale: true });
			assert.equal(afterTypeEdit.skipped, false);
			assert.equal(countTypeRuns(), 3);

			// Editing a doc invalidates the stamp
			writeFile(path.join(root, "docs", AUTHORING_DOCS[0]!), "# Updated doc\n");
			const afterDocEdit = buildPluginAuthoring({ root, ifStale: true });
			assert.equal(afterDocEdit.skipped, false);
			assert.equal(countTypeRuns(), 4);

			// Deleting the public ZIP invalidates the stamp
			fs.rmSync(path.join(root, "public", "plugin-authoring", AUTHORING_ZIP));
			const afterZipDelete = buildPluginAuthoring({ root, ifStale: true });
			assert.equal(afterZipDelete.skipped, false);
			assert.equal(countTypeRuns(), 5);
			assert.equal(fs.existsSync(path.join(root, "public", "plugin-authoring", AUTHORING_ZIP)), true);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});
});

describe("package.json dev vs build plugin scripts", () => {
	it("uses --if-stale for dev scripts while keeping build and standalone plugin scripts unconditional", () => {
		const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
		assert.ok(pkg.scripts.dev.includes("build-core-plugins.mjs --if-stale"));
		assert.ok(pkg.scripts.dev.includes("build-plugin-authoring.mjs --if-stale"));
		assert.ok(pkg.scripts["dev:fake"].includes("build-core-plugins.mjs --if-stale"));
		assert.ok(pkg.scripts["dev:fake"].includes("build-plugin-authoring.mjs --if-stale"));
		assert.equal(pkg.scripts["plugins:build-core"].includes("--if-stale"), false);
		assert.equal(pkg.scripts["plugins:build-authoring"].includes("--if-stale"), false);
		assert.equal(pkg.scripts.build.includes("--if-stale"), false);
	});
});
