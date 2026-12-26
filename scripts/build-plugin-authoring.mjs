/** Build the complete offline authoring skill. No runtime/plugin discovery or learner data. */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { crc32 } from "node:zlib";

export const AUTHORING_DOCS = [
	"plugin-authoring.md", "plugin-architecture.md", "plugin-question-contract.md",
	"plugin-problem-contract.md", "plugin-session-extension-contract.md", "plugin-tree-contract.md",
	"plugin-view-context.md", "dialog-overlay-contract.md", "plugin-examples.md",
];
export const AUTHORING_EXAMPLES = ["hello-plugin", "managed-agent", "teaching-extension"];
export const AUTHORING_PROJECTS = ["flashcards", "coding-questions", "drawing-pad", "rich-code-blocks", "session-notes", "ui-showcase"];
const PROJECT_FILES = [".gitignore", "README.md", "LICENSE", "THIRD-PARTY.md", "FSRS-LICENSE.txt", "manifest.json", "package.json", "package-lock.json", "tsconfig.json"];
const PROJECT_DIRECTORIES = ["src", "scripts", "tests", "licenses"];
export const AUTHORING_ZIP = "learnharness-plugins.zip";

/** Admit every component below the intended source root before dereferencing it.
 * Final-component checks alone miss linked parent directories. */
function sourcePath(root, source, kind) {
	root = path.resolve(root);
	const filename = path.resolve(source), relative = path.relative(root, filename);
	if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) throw Error(`Refusing authoring source outside root: ${filename}`);
	let current = root;
	const components = relative ? ["", ...relative.split(path.sep)] : [""];
	for (let index = 0; index < components.length; index++) {
		current = path.join(current, components[index]);
		const stat = fs.lstatSync(current);
		if (stat.isSymbolicLink()) throw Error(`Refusing authoring source symlink: ${current}`);
		const directory = index < components.length - 1 || kind === "directory";
		if (directory ? !stat.isDirectory() : !stat.isFile()) throw Error(`Refusing non-${directory ? "directory" : "file"} authoring source: ${current}`);
	}
	return filename;
}
function files(directory, prefix = "", root = directory) {
	return fs.readdirSync(sourcePath(root, directory, "directory"), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, "en")).flatMap(entry => {
		const relative = prefix + entry.name, filename = path.join(directory, entry.name);
		if (entry.isSymbolicLink()) throw Error(`Refusing authoring symlink: ${filename}`);
		if (entry.isDirectory()) {
			if (["data", "node_modules", ".git"].includes(entry.name)) throw Error(`Refusing non-authoring directory: ${filename}`);
			return files(filename, relative + "/", root);
		}
		if (!entry.isFile() || /^(?:\.env(?:\..*)?|auth\.json|.*-credentials\.json.*)$/.test(entry.name)) throw Error(`Refusing non-authoring file: ${filename}`);
		return [{ name: relative, data: fs.readFileSync(sourcePath(root, filename, "file")) }];
	});
}

/** Deterministic ZIP32, stored entries: the offline kit contains documentation and canonical source references.
 * Fixed DOS date, UTF-8 names and regular-file attributes; no platform zip executable. */
export function createAuthoringZip(entries) {
	if (entries.length > 65535) throw Error("Too many authoring ZIP entries");
	const local = [], central = [], names = new Set();
	let offset = 0;
	for (const { name, data } of entries) {
		if (!name.startsWith("learnharness-plugins/") || name.includes("\\") || name.split("/").some(part => !part || part === "." || part === "..") || names.has(name)) throw Error(`Invalid authoring ZIP path: ${name}`);
		names.add(name);
		const filename = Buffer.from(name), bytes = Buffer.from(data);
		if (filename.length > 65535 || bytes.length >= 0xffffffff || offset >= 0xffffffff) throw Error("Authoring ZIP32 limit exceeded");
		const checksum = crc32(bytes);
		const header = Buffer.alloc(30);
		header.writeUInt32LE(0x04034b50, 0); header.writeUInt16LE(20, 4); header.writeUInt16LE(0x800, 6);
		header.writeUInt16LE(33, 12); // 1980-01-01, 00:00:00
		header.writeUInt32LE(checksum, 14); header.writeUInt32LE(bytes.length, 18); header.writeUInt32LE(bytes.length, 22); header.writeUInt16LE(filename.length, 26);
		local.push(header, filename, bytes);
		const record = Buffer.alloc(46);
		record.writeUInt32LE(0x02014b50, 0); record.writeUInt16LE(0x314, 4); record.writeUInt16LE(20, 6); record.writeUInt16LE(0x800, 8); record.writeUInt16LE(33, 14);
		record.writeUInt32LE(checksum, 16); record.writeUInt32LE(bytes.length, 20); record.writeUInt32LE(bytes.length, 24); record.writeUInt16LE(filename.length, 28);
		record.writeUInt32LE(0o100644 * 65536, 38); record.writeUInt32LE(offset, 42);
		central.push(record, filename);
		offset += header.length + filename.length + bytes.length;
	}
	const directory = Buffer.concat(central), end = Buffer.alloc(22);
	if (offset + directory.length >= 0xffffffff) throw Error("Authoring ZIP32 limit exceeded");
	end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
	end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
	return Buffer.concat([...local, directory, end]);
}

function copyFile(root, source, destination) {
	const admitted = sourcePath(root, source, "file");
	fs.mkdirSync(path.dirname(destination), { recursive: true });
	fs.copyFileSync(admitted, destination);
}
function copyDirectory(root, source, destination) {
	for (const entry of files(source, "", root)) {
		const filename = path.join(destination, entry.name);
		fs.mkdirSync(path.dirname(filename), { recursive: true }); fs.writeFileSync(filename, entry.data);
	}
}
function ownedOutput(root, destination) {
	const relative = path.relative(root, destination);
	if (relative.startsWith("..") || path.isAbsolute(relative) || !relative || !["dist", ".next", "public"].includes(relative.split(path.sep)[0]) || relative.split(path.sep).length < 2) throw Error(`Refusing unsafe authoring output: ${destination}`);
	let current = root;
	for (const part of relative.split(path.sep)) {
		current = path.join(current, part);
		if (fs.lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) throw Error(`Refusing symlinked authoring output: ${current}`);
	}
}

const AUTHORING_STAMP_VERSION = 1;
const TYPE_ENTRYPOINTS = [
	"src/core/plugins.ts", "src/core/plugin-agents.ts", "src/core/plugin-ui.ts",
	"src/core/plugin-questions.ts", "src/core/plugin-submissions.ts",
	"src/core/plugin-problems.ts", "src/core/plugin-view-context.ts",
];

function authoringStampPath(root, standalone) {
	return path.join(root, ".next", "cache", standalone ? "lh-plugin-authoring-standalone.stamp" : "lh-plugin-authoring.stamp");
}
function ensureSafeStampParent(root, file) {
	const relative = path.relative(root, file);
	if (relative.startsWith("..") || path.isAbsolute(relative)) throw Error(`Refusing authoring stamp outside root: ${file}`);
	let current = root;
	const parts = relative.split(path.sep);
	for (let i = 0; i < parts.length - 1; i++) {
		current = path.join(current, parts[i]);
		const stat = fs.lstatSync(current, { throwIfNoEntry: false });
		if (stat) {
			if (stat.isSymbolicLink() || !stat.isDirectory()) throw Error(`Refusing unsafe authoring stamp directory: ${current}`);
		} else {
			fs.mkdirSync(current);
		}
	}
	const existing = fs.lstatSync(file, { throwIfNoEntry: false });
	if (existing && (existing.isSymbolicLink() || !existing.isFile())) throw Error(`Refusing unsafe authoring stamp file: ${file}`);
}
function readAuthoringStamp(root, standalone) {
	const file = authoringStampPath(root, standalone);
	try {
		let current = root;
		for (const part of path.relative(root, file).split(path.sep)) {
			current = path.join(current, part);
			if (fs.lstatSync(current).isSymbolicLink()) return null;
		}
		if (!fs.lstatSync(file).isFile()) return null;
		const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
		if (parsed?.version !== AUTHORING_STAMP_VERSION || parsed.standalone !== standalone) return null;
		if (!Array.isArray(parsed.typeSources) || !TYPE_ENTRYPOINTS.every(entry => parsed.typeSources.includes(entry))) return null;
		return parsed;
	} catch {
		return null;
	}
}
function writeAuthoringStamp(root, standalone, data) {
	const file = authoringStampPath(root, standalone);
	ensureSafeStampParent(root, file);
	const tmp = `${file}.${randomUUID()}.tmp`;
	fs.writeFileSync(tmp, JSON.stringify({ version: AUTHORING_STAMP_VERSION, standalone, ...data }, null, "\t") + "\n");
	fs.renameSync(tmp, file);
}
function collectTypeSources(root, typesDir) {
	const sources = [];
	const srcRoot = path.join(typesDir, "src");
	function walk(current, prefix) {
		for (const entry of fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, "en"))) {
			if (entry.isSymbolicLink()) throw Error(`Refusing symlinked type declaration: ${path.join(current, entry.name)}`);
			const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
			const full = path.join(current, entry.name);
			if (entry.isDirectory()) walk(full, rel);
			else if (entry.isFile() && entry.name.endsWith(".d.ts")) {
				const tsRel = `src/${rel.slice(0, -".d.ts".length)}.ts`;
				sourcePath(root, path.join(root, tsRel), "file");
				sources.push(tsRel);
			}
		}
	}
	if (fs.lstatSync(srcRoot, { throwIfNoEntry: false })?.isDirectory()) walk(srcRoot, "");
	for (const entry of TYPE_ENTRYPOINTS) {
		sourcePath(root, path.join(root, entry), "file");
		if (!sources.includes(entry)) sources.push(entry);
	}
	return sources.sort((a, b) => a.localeCompare(b, "en"));
}
export function authoringInputHash(root, typeSources) {
	const resolvedRoot = path.resolve(root);
	const verifiedDirs = new Set();
	const verifyDir = (dir) => {
		const resolved = path.resolve(dir);
		if (verifiedDirs.has(resolved)) return resolved;
		const relative = path.relative(resolvedRoot, resolved);
		if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) throw Error(`Refusing authoring source outside root: ${resolved}`);
		let current = resolvedRoot;
		const parts = relative ? ["", ...relative.split(path.sep)] : [""];
		for (const part of parts) {
			current = path.join(current, part);
			if (verifiedDirs.has(current)) continue;
			const stat = fs.lstatSync(current);
			if (stat.isSymbolicLink()) throw Error(`Refusing authoring source symlink: ${current}`);
			if (!stat.isDirectory()) throw Error(`Refusing non-directory authoring source: ${current}`);
			verifiedDirs.add(current);
		}
		return resolved;
	};
	const hash = createHash("sha256");
	hash.update(`plugin-authoring-v${AUTHORING_STAMP_VERSION}\0`);
	const addFile = (label, file) => {
		const resolved = path.resolve(file);
		verifyDir(path.dirname(resolved));
		const stat = fs.lstatSync(resolved);
		if (stat.isSymbolicLink()) throw Error(`Refusing authoring source symlink: ${resolved}`);
		if (!stat.isFile()) throw Error(`Refusing non-file authoring source: ${resolved}`);
		hash.update(`f:${label}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}\0`);
	};
	const addDir = (label, dir) => {
		const base = verifyDir(dir);
		function walk(current, prefix) {
			for (const entry of fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, "en"))) {
				const filename = path.join(current, entry.name);
				const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
				if (entry.isSymbolicLink()) throw Error(`Refusing authoring symlink: ${filename}`);
				if (entry.isDirectory()) {
					if (["data", "node_modules", ".git"].includes(entry.name)) throw Error(`Refusing non-authoring directory: ${filename}`);
					hash.update(`d:${label}/${rel}\0`);
					walk(filename, rel);
				} else {
					if (/^(?:\.env(?:\..*)?|auth\.json|.*-credentials\.json.*)$/.test(entry.name)) throw Error(`Refusing non-authoring file: ${filename}`);
					const stat = fs.lstatSync(filename);
					if (stat.isSymbolicLink()) throw Error(`Refusing authoring symlink: ${filename}`);
					if (stat.isDirectory()) {
						if (["data", "node_modules", ".git"].includes(entry.name)) throw Error(`Refusing non-authoring directory: ${filename}`);
						hash.update(`d:${label}/${rel}\0`);
						walk(filename, rel);
					} else if (stat.isFile()) {
						hash.update(`f:${label}/${rel}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}\0`);
					} else {
						throw Error(`Refusing non-authoring file: ${filename}`);
					}
				}
			}
		}
		walk(base, "");
	};
	addFile("package.json", path.join(resolvedRoot, "package.json"));
	addFile("LICENSE", path.join(resolvedRoot, "LICENSE"));
	addFile("scripts/install-plugin-local.mjs", path.join(resolvedRoot, "scripts", "install-plugin-local.mjs"));
	addFile("scripts/build-plugin-authoring.mjs", path.join(resolvedRoot, "scripts", "build-plugin-authoring.mjs"));
	addFile("scripts/build-plugin-types.mjs", path.join(resolvedRoot, "scripts", "build-plugin-types.mjs"));
	addFile("scripts/build-plugin-api-reference.mjs", path.join(resolvedRoot, "scripts", "build-plugin-api-reference.mjs"));
	for (const filename of AUTHORING_DOCS) addFile(`docs/${filename}`, path.join(resolvedRoot, "docs", filename));
	for (const id of AUTHORING_EXAMPLES) {
		const source = path.join(resolvedRoot, "examples", "plugins", id);
		addFile(`examples/plugins/${id}/README.md`, path.join(source, "README.md"));
		addDir(`examples/plugins/${id}/dist`, path.join(source, "dist"));
	}
	for (const id of AUTHORING_PROJECTS) {
		const source = verifyDir(path.join(resolvedRoot, "plugins", id));
		for (const filename of PROJECT_FILES) {
			const candidate = path.join(source, filename);
			if (fs.lstatSync(candidate, { throwIfNoEntry: false })) addFile(`plugins/${id}/${filename}`, candidate);
		}
		for (const dirname of PROJECT_DIRECTORIES) {
			const candidate = path.join(source, dirname);
			if (fs.lstatSync(candidate, { throwIfNoEntry: false })) addDir(`plugins/${id}/${dirname}`, candidate);
		}
	}
	addFile("skills/learnharness-plugins/SKILL.md", path.join(resolvedRoot, "skills", "learnharness-plugins", "SKILL.md"));
	addFile("skills/learnharness-plugins/README.md", path.join(resolvedRoot, "skills", "learnharness-plugins", "README.md"));
	for (const rel of [...typeSources].sort((a, b) => a.localeCompare(b, "en"))) {
		addFile(rel, path.join(resolvedRoot, rel));
	}
	return hash.digest("hex");
}
function authoringOutputDigest(root, directory, archive) {
	ownedOutput(root, directory);
	ownedOutput(root, path.dirname(archive));
	const archiveStat = fs.lstatSync(archive);
	if (archiveStat.isSymbolicLink() || !archiveStat.isFile()) throw Error(`Missing or invalid authoring archive: ${archive}`);
	const dirStat = fs.lstatSync(directory);
	if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) throw Error(`Missing or invalid authoring directory: ${directory}`);
	const hash = createHash("sha256");
	hash.update(`zip:${archiveStat.size}:${archiveStat.mtimeMs}\0`);
	for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, "en"))) {
		if (entry.isSymbolicLink()) throw Error(`Refusing symlinked authoring output: ${path.join(directory, entry.name)}`);
		hash.update(`top:${entry.name}:${entry.isDirectory() ? "d" : "f"}\0`);
	}
	for (const sentinel of ["bundle.json", "SKILL.md", "README.md", path.join("types", "index.d.ts"), path.join("docs", "plugin-api", "README.md")]) {
		const full = path.join(directory, sentinel);
		const stat = fs.lstatSync(full);
		if (stat.isSymbolicLink() || !stat.isFile()) throw Error(`Missing authoring output: ${full}`);
		hash.update(`s:${sentinel}:${stat.size}:${stat.mtimeMs}\0`);
	}
	return hash.digest("hex");
}

export function buildPluginAuthoring({ root = path.resolve(import.meta.dirname, ".."), standalone = false, ifStale = false } = {}) {
	const base = standalone ? path.join(root, ".next", "standalone") : root;
	const directory = path.join(base, standalone ? "plugin-authoring" : "dist/plugin-authoring");
	const publicDirectory = path.join(base, "public", "plugin-authoring");
	const output = path.join(publicDirectory, AUTHORING_ZIP);
	ownedOutput(root, directory); ownedOutput(root, publicDirectory);
	if (ifStale) {
		const stamp = readAuthoringStamp(root, standalone);
		if (stamp) {
			try {
				const inputHash = authoringInputHash(root, stamp.typeSources);
				if (inputHash === stamp.inputHash && authoringOutputDigest(root, directory, output) === stamp.outputDigest) {
					console.log("[plugin-authoring] up to date:", output);
					return { directory, archive: output, metadata: stamp.metadata, entries: stamp.entries, skipped: true };
				}
			} catch {
				/* invalid or incomplete outputs/inputs — fall through to full build */
			}
		}
	}
	const app = JSON.parse(fs.readFileSync(sourcePath(root, path.join(root, "package.json"), "file"), "utf8"));
	if (!/^\d+\.\d+\.\d+$/.test(app.version)) throw Error("Authoring requires a numeric app version");
	const stage = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lh-authoring-")));
	try {
		copyFile(root, path.join(root, "LICENSE"), path.join(stage, "LICENSE"));
		copyFile(root, path.join(root, "scripts", "install-plugin-local.mjs"), path.join(stage, "tools", "install-plugin-local.mjs"));
		for (const filename of AUTHORING_DOCS) copyFile(root, path.join(root, "docs", filename), path.join(stage, "docs", filename));
		for (const id of AUTHORING_EXAMPLES) {
			const source = path.join(root, "examples", "plugins", id), destination = path.join(stage, "examples", "plugins", id);
			copyFile(root, path.join(source, "README.md"), path.join(destination, "README.md"));
			copyDirectory(root, path.join(source, "dist"), path.join(destination, "dist"));
			const manifestPath = path.join(destination, "dist", "manifest.json"), manifest = JSON.parse(fs.readFileSync(sourcePath(stage, manifestPath, "file"), "utf8"));
			if (manifest.id !== id || manifest.apiVersion !== 1) throw Error(`Invalid authoring example: ${id}`);
			manifest.minAppVersion = app.version;
			fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, "\t") + "\n");
		}
		// Export canonical source references, never local builds, SDKs, dependencies or learner data.
		for (const id of AUTHORING_PROJECTS) {
			const source = sourcePath(root, path.join(root, "plugins", id), "directory"), destination = path.join(stage, "plugins", id);
			for (const filename of PROJECT_FILES) if (fs.lstatSync(path.join(source, filename), { throwIfNoEntry: false })) copyFile(root, path.join(source, filename), path.join(destination, filename));
			for (const dirname of PROJECT_DIRECTORIES) if (fs.lstatSync(path.join(source, dirname), { throwIfNoEntry: false })) copyDirectory(root, path.join(source, dirname), path.join(destination, dirname));
			for (const filename of ["README.md", "LICENSE", "manifest.json", "package.json", "package-lock.json"]) sourcePath(stage, path.join(destination, filename), "file");
		}
		const skill = fs.readFileSync(sourcePath(root, path.join(root, "skills", "learnharness-plugins", "SKILL.md"), "file"), "utf8").replaceAll("../../docs/", "./docs/").replaceAll("../../examples/", "./examples/");
		fs.writeFileSync(path.join(stage, "SKILL.md"), skill);
		copyFile(root, path.join(root, "skills", "learnharness-plugins", "README.md"), path.join(stage, "README.md"));
		const types = spawnSync(process.execPath, [sourcePath(root, path.join(root, "scripts", "build-plugin-types.mjs"), "file"), path.join(stage, "types")], { cwd: root, stdio: "inherit" });
		if (types.error || types.status !== 0) throw Error(`Authoring API declaration emission failed: ${types.error ?? types.status}`);
		const reference = spawnSync(process.execPath, [sourcePath(root, path.join(root, "scripts", "build-plugin-api-reference.mjs"), "file"), path.join(stage, "types"), path.join(stage, "docs", "plugin-api")], { cwd: root, stdio: "inherit" });
		if (reference.error || reference.status !== 0) throw Error(`Authoring API reference generation failed: ${reference.error ?? reference.status}`);
		const sdk = JSON.parse(fs.readFileSync(sourcePath(stage, path.join(stage, "types", "package.json"), "file"), "utf8"));
		const metadata = { appVersion: app.version, pluginApiVersion: 1, sdkVersion: sdk.version };
		fs.writeFileSync(path.join(stage, "bundle.json"), JSON.stringify(metadata, null, "\t") + "\n");
		const entries = files(stage).map(entry => ({ ...entry, name: "learnharness-plugins/" + entry.name }));
		const archive = createAuthoringZip(entries);
		fs.rmSync(directory, { recursive: true, force: true }); fs.mkdirSync(directory, { recursive: true });
		fs.cpSync(stage, directory, { recursive: true });
		fs.mkdirSync(publicDirectory, { recursive: true });
		if (fs.lstatSync(output, { throwIfNoEntry: false })?.isSymbolicLink()) throw Error(`Refusing symlinked authoring ZIP: ${output}`);
		fs.writeFileSync(output, archive);
		const typeSources = collectTypeSources(root, path.join(directory, "types"));
		writeAuthoringStamp(root, standalone, {
			typeSources,
			inputHash: authoringInputHash(root, typeSources),
			outputDigest: authoringOutputDigest(root, directory, output),
			metadata,
			entries: entries.length,
		});
		console.log("[plugin-authoring] complete skill ready:", output);
		return { directory, archive: output, metadata, entries: entries.length, skipped: false };
	} finally { fs.rmSync(stage, { recursive: true, force: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
	const args = process.argv.slice(2);
	if (args.some(argument => argument !== "--standalone" && argument !== "--if-stale")) throw Error("Usage: node scripts/build-plugin-authoring.mjs [--standalone] [--if-stale]");
	buildPluginAuthoring({ standalone: args.includes("--standalone"), ifStale: args.includes("--if-stale") });
}
