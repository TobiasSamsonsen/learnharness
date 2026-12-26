/** Build app-owned packages only. Never installs into a learning-data profile. */
import * as fs from "node:fs";
import * as path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// Keep top-level pattern inline so warm `--if-stale` skips do not pay to parse
// `src/core/plugins.ts` and its transitive TypeScript graph. Full manifest
// validation (`parsePluginManifest`) is loaded lazily when building/validating.
const CORE_ID_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const localRequire = createRequire(import.meta.url);
let syncManifestParser = null;
function loadManifestParserSync() {
	if (!syncManifestParser) {
		syncManifestParser = localRequire("../src/core/plugins.ts").parsePluginManifest;
	}
	return syncManifestParser;
}
async function loadManifestParser() {
	if (!syncManifestParser) {
		syncManifestParser = (await import("../src/core/plugins.ts")).parsePluginManifest;
	}
	return syncManifestParser;
}

const exists = filename => { try { fs.lstatSync(filename); return true; } catch (error) { if (error.code === "ENOENT") return false; throw error; } };
function directory(filename) {
	const stat = fs.lstatSync(filename);
	if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`Unsafe Core plugin directory: ${filename}`);
}
export function readCoreCatalog(root) {
	const filename = path.join(root, "core-plugins.json");
	if (!fs.lstatSync(filename).isFile() || fs.lstatSync(filename).isSymbolicLink()) throw new Error("Unsafe Core plugin catalog");
	const ids = JSON.parse(fs.readFileSync(filename, "utf8"));
	if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== "string" || !CORE_ID_PATTERN.test(id)) || new Set(ids).size !== ids.length) throw new Error("Invalid Core plugin catalog");
	return ids;
}
function safeTree(root) {
	directory(root);
	function visit(current) {
		for (const name of fs.readdirSync(current)) {
			if (/^(data|core-plugin-data|node_modules|src|tests|\.sdk|\.git)$/.test(name) || /^(\.env($|\.)|auth\.json($|\.)|(chatgpt|github-copilot|xai)-credentials\.json)/.test(name) || /\.(ts|tsx)$/.test(name) || /^(package|package-lock)\.json$/.test(name)) throw new Error(`Refusing unsafe Core package content: ${path.join(current, name)}`);
			const filename = path.join(current, name), stat = fs.lstatSync(filename);
			if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile())) throw new Error(`Unsafe Core package file: ${filename}`);
			if (stat.isDirectory()) visit(filename);
		}
	}
	visit(root);
}
function validatePackageWithParser(root, code, id, parsePluginManifest) {
	safeTree(code);
	const appVersion = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
	const manifest = parsePluginManifest(JSON.parse(fs.readFileSync(path.join(code, "manifest.json"), "utf8")), id, appVersion);
	for (const entry of [manifest.main, manifest.backend, manifest.styles].filter(Boolean)) {
		if (!fs.lstatSync(path.join(code, entry)).isFile()) throw new Error(`Missing Core package entry: ${id}/${entry}`);
	}
}
export function validateCorePackages(root, packages) {
	directory(packages);
	const ids = readCoreCatalog(root);
	if (JSON.stringify(fs.readdirSync(packages).sort()) !== JSON.stringify([...ids].sort())) throw new Error("Core package directories do not match the catalog");
	const parsePluginManifest = loadManifestParserSync();
	for (const id of ids) validatePackageWithParser(root, path.join(packages, id), id, parsePluginManifest);
}
function publicCodePermissions(root) {
	// A mkdtemp staging root is 0700; app code must also be readable by users
	// other than the build account. Never apply these modes to learner data.
	fs.chmodSync(root, 0o755);
	for (const name of fs.readdirSync(root)) {
		const file = path.join(root, name), stat = fs.lstatSync(file);
		if (stat.isDirectory()) publicCodePermissions(file);
		else fs.chmodSync(file, stat.mode & 0o111 ? 0o755 : 0o644);
	}
}
const BUILD_SCRIPT_PATH = fileURLToPath(import.meta.url);
const IGNORED_PROJECT_ENTRIES = new Set(["dist", ".sdk", "tests", ".git", "data", "core-plugin-data", "node_modules"]);
const CORE_STAMP_VERSION = 1;

function stampPath(root) {
	return path.join(root, ".next", "cache", "lh-core-plugins.stamp");
}
function ensureSafeStampParent(root, file) {
	const relative = path.relative(root, file);
	if (relative.startsWith("..") || path.isAbsolute(relative)) throw new Error(`Refusing stamp outside root: ${file}`);
	let current = root;
	const parts = relative.split(path.sep);
	for (let i = 0; i < parts.length - 1; i++) {
		current = path.join(current, parts[i]);
		const stat = fs.lstatSync(current, { throwIfNoEntry: false });
		if (stat) {
			if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`Refusing unsafe stamp directory: ${current}`);
		} else {
			fs.mkdirSync(current);
		}
	}
	const existing = fs.lstatSync(file, { throwIfNoEntry: false });
	if (existing && (existing.isSymbolicLink() || !existing.isFile())) throw new Error(`Refusing unsafe stamp file: ${file}`);
}
function readStamp(root) {
	const file = stampPath(root);
	try {
		let current = root;
		for (const part of path.relative(root, file).split(path.sep)) {
			current = path.join(current, part);
			const stat = fs.lstatSync(current);
			if (stat.isSymbolicLink()) return null;
		}
		if (!fs.lstatSync(file).isFile()) return null;
		const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
		return parsed?.version === CORE_STAMP_VERSION ? parsed : null;
	} catch {
		return null;
	}
}
function writeStamp(root, data) {
	const file = stampPath(root);
	ensureSafeStampParent(root, file);
	const tmp = `${file}.${randomUUID()}.tmp`;
	fs.writeFileSync(tmp, JSON.stringify({ version: CORE_STAMP_VERSION, ...data }, null, "\t") + "\n");
	fs.renameSync(tmp, file);
}
export function corePluginsInputHash(root) {
	const hash = createHash("sha256");
	hash.update(`core-plugins-v${CORE_STAMP_VERSION}\0`);
	const ids = readCoreCatalog(root);
	const catalogPath = path.join(root, "core-plugins.json");
	hash.update("core-plugins.json\0").update(fs.readFileSync(catalogPath)).update("\0");
	const pkgPath = path.join(root, "package.json");
	const pkgStat = fs.lstatSync(pkgPath);
	if (pkgStat.isSymbolicLink() || !pkgStat.isFile()) throw new Error("Unsafe package.json");
	const appVersion = JSON.parse(fs.readFileSync(pkgPath, "utf8")).version;
	hash.update(`appVersion:${String(appVersion)}\0`);
	const scriptStat = fs.lstatSync(BUILD_SCRIPT_PATH);
	if (!scriptStat.isSymbolicLink() && scriptStat.isFile()) {
		hash.update(`build-core-plugins.mjs:${scriptStat.size}:${scriptStat.mtimeMs}\0`);
	}
	const source = path.join(root, "plugins");
	directory(source);
	for (const id of [...ids].sort((a, b) => a.localeCompare(b, "en"))) {
		const project = path.join(source, id);
		directory(project);
		hash.update(`plugin:${id}\0`);
		// Track installed dependencies via node_modules/.package-lock.json when present without walking node_modules.
		const nmLock = path.join(project, "node_modules", ".package-lock.json");
		const nmLockStat = fs.lstatSync(nmLock, { throwIfNoEntry: false });
		if (nmLockStat && !nmLockStat.isSymbolicLink() && nmLockStat.isFile()) {
			hash.update(`nm-lock:${nmLockStat.size}:${nmLockStat.mtimeMs}\0`);
		} else {
			hash.update("nm-lock:absent\0");
		}
		function walk(current, prefix) {
			const entries = fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, "en"));
			for (const entry of entries) {
				if (!prefix && IGNORED_PROJECT_ENTRIES.has(entry.name)) continue;
				const full = path.join(current, entry.name);
				const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
				if (entry.isSymbolicLink()) throw new Error(`Unsafe Core plugin source symlink: ${full}`);
				if (entry.isDirectory()) {
					hash.update(`d:${rel}\0`);
					walk(full, rel);
				} else {
					const stat = fs.lstatSync(full);
					if (stat.isSymbolicLink()) throw new Error(`Unsafe Core plugin source symlink: ${full}`);
					if (stat.isDirectory()) {
						hash.update(`d:${rel}\0`);
						walk(full, rel);
					} else if (stat.isFile()) {
						hash.update(`f:${rel}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}\0`);
					} else {
						throw new Error(`Unsafe Core plugin source entry: ${full}`);
					}
				}
			}
		}
		walk(project, "");
	}
	return hash.digest("hex");
}
function corePluginsOutputDigest(root, ids, out) {
	directory(out);
	const names = fs.readdirSync(out).sort((a, b) => a.localeCompare(b, "en"));
	if (JSON.stringify(names) !== JSON.stringify([...ids].sort((a, b) => a.localeCompare(b, "en")))) {
		throw new Error("Core package directories do not match the catalog");
	}
	const hash = createHash("sha256");
	for (const id of names) {
		const pkgDir = path.join(out, id);
		directory(pkgDir);
		const top = fs.readdirSync(pkgDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, "en"));
		hash.update(`pkg:${id}\0`);
		for (const entry of top) {
			if (/^(data|core-plugin-data|node_modules|src|tests|\.sdk|\.git)$/.test(entry.name) || entry.isSymbolicLink()) {
				throw new Error(`Unsafe Core package entry: ${path.join(pkgDir, entry.name)}`);
			}
			hash.update(`e:${entry.name}:${entry.isDirectory() ? "d" : "f"}\0`);
		}
		const manifestPath = path.join(pkgDir, "manifest.json");
		const manifestStat = fs.lstatSync(manifestPath);
		if (manifestStat.isSymbolicLink() || !manifestStat.isFile()) throw new Error(`Missing Core manifest: ${id}`);
		hash.update(`m:${manifestStat.size}:${manifestStat.mtimeMs}\0`);
		const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
		for (const entry of [manifest.main, manifest.backend, manifest.styles].filter(Boolean)) {
			const entryPath = path.join(pkgDir, entry);
			const stat = fs.lstatSync(entryPath);
			if (stat.isSymbolicLink() || !stat.isFile()) throw new Error(`Missing Core package entry: ${id}/${entry}`);
			hash.update(`o:${entry}:${stat.size}:${stat.mtimeMs}\0`);
		}
	}
	return hash.digest("hex");
}
function checkUpToDate(root, ids, out) {
	const inputHash = corePluginsInputHash(root);
	const stamp = readStamp(root);
	if (stamp && stamp.inputHash === inputHash && exists(out)) {
		try {
			const outputDigest = corePluginsOutputDigest(root, ids, out);
			if (stamp.outputDigest === outputDigest) {
				console.log(`[core-plugins] up to date (${ids.join(", ")})`);
				return { upToDate: true, inputHash };
			}
		} catch {
			/* invalid or incomplete output — rebuild */
		}
	}
	return { upToDate: false, inputHash };
}
function commitStaged(root, ids, staged, out, inputHash, parsePluginManifest) {
	directory(staged);
	if (JSON.stringify(fs.readdirSync(staged).sort()) !== JSON.stringify([...ids].sort())) throw new Error("Core package directories do not match the catalog");
	for (const id of ids) validatePackageWithParser(root, path.join(staged, id), id, parsePluginManifest);
	publicCodePermissions(staged);
	const previous = path.join(root, `.core-plugins-backup-${randomUUID()}`);
	const hadPrevious = exists(out);
	if (hadPrevious) fs.renameSync(out, previous);
	try { fs.renameSync(staged, out); }
	catch (error) { if (hadPrevious) fs.renameSync(previous, out); throw error; }
	if (hadPrevious) fs.rmSync(previous, { recursive: true });
	const outputDigest = corePluginsOutputDigest(root, ids, out);
	writeStamp(root, { inputHash, outputDigest });
	console.log(`[core-plugins] built ${ids.join(", ")} into ${out}`);
}
function runNpm(args, cwd) {
	if (!process.env.npm_execpath) throw new Error("Run through npm run plugins:build-core; run npm run plugins:setup first on a fresh checkout");
	const result = spawnSync(process.execPath, [process.env.npm_execpath, ...args], { cwd, stdio: "inherit" });
	if (result.error) throw result.error;
	if (result.status !== 0) throw new Error(`${path.basename(cwd)} build failed (${result.signal ?? result.status})`);
}
function runNpmAsync(args, cwd) {
	if (!process.env.npm_execpath) return Promise.reject(new Error("Run through npm run plugins:build-core; run npm run plugins:setup first on a fresh checkout"));
	return new Promise((resolve, reject) => {
		const child = spawn(process.execPath, [process.env.npm_execpath, ...args], { cwd, stdio: "inherit" });
		child.on("error", reject);
		child.on("close", (status, signal) => {
			if (status === 0) resolve();
			else reject(new Error(`${path.basename(cwd)} build failed (${signal ?? status})`));
		});
	});
}
export function buildCorePlugins(root, { run = runNpm, ifStale = false } = {}) {
	const ids = readCoreCatalog(root), source = path.join(root, "plugins"), out = path.join(root, "core-plugins");
	directory(source);
	const { upToDate, inputHash } = ifStale ? checkUpToDate(root, ids, out) : { upToDate: false, inputHash: corePluginsInputHash(root) };
	if (upToDate) return { skipped: true, ids, out };
	if (exists(out)) safeTree(out); // Never clean away accidentally misplaced data or linked files.
	const parsePluginManifest = loadManifestParserSync();
	const staged = fs.mkdtempSync(path.join(root, ".core-plugins-build-"));
	try {
		for (const id of ids) {
			const project = path.join(source, id), code = path.join(project, "dist");
			directory(project); if (exists(code)) safeTree(code);
			run(["run", "build"], project);
			validatePackageWithParser(root, code, id, parsePluginManifest);
			fs.cpSync(code, path.join(staged, id), { recursive: true });
		}
		commitStaged(root, ids, staged, out, inputHash, parsePluginManifest);
		return { skipped: false, ids, out };
	} finally { if (exists(staged)) fs.rmSync(staged, { recursive: true, force: true }); }
}
export async function buildCorePluginsAsync(root, { run = runNpmAsync, ifStale = false } = {}) {
	const ids = readCoreCatalog(root), source = path.join(root, "plugins"), out = path.join(root, "core-plugins");
	directory(source);
	const { upToDate, inputHash } = ifStale ? checkUpToDate(root, ids, out) : { upToDate: false, inputHash: corePluginsInputHash(root) };
	if (upToDate) return { skipped: true, ids, out };
	if (exists(out)) safeTree(out); // Never clean away accidentally misplaced data or linked files.
	for (const id of ids) {
		const project = path.join(source, id), code = path.join(project, "dist");
		directory(project); if (exists(code)) safeTree(code);
	}
	const parsePluginManifest = await loadManifestParser();
	const staged = fs.mkdtempSync(path.join(root, ".core-plugins-build-"));
	try {
		await Promise.all(ids.map(async (id) => {
			const project = path.join(source, id), code = path.join(project, "dist");
			await run(["run", "build"], project);
			validatePackageWithParser(root, code, id, parsePluginManifest);
			fs.cpSync(code, path.join(staged, id), { recursive: true });
		}));
		commitStaged(root, ids, staged, out, inputHash, parsePluginManifest);
		return { skipped: false, ids, out };
	} finally { if (exists(staged)) fs.rmSync(staged, { recursive: true, force: true }); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === BUILD_SCRIPT_PATH) {
	const args = process.argv.slice(2);
	if (args.some(arg => arg !== "--if-stale")) {
		console.error("Usage: node scripts/build-core-plugins.mjs [--if-stale]");
		process.exitCode = 1;
	} else {
		buildCorePluginsAsync(path.resolve(import.meta.dirname, ".."), { ifStale: args.includes("--if-stale") })
			.catch(error => { console.error("[core-plugins]", error); process.exitCode = 1; });
	}
}
