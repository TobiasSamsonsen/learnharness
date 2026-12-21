/**
 * Cross-platform test runner (replaces shell globs that overflow on Windows).
 *
 * Usage:
 *   npm test                         Run fast tests (skips slow subprocess/timer suites)
 *   npm run test:slow                Run only the slow core suites
 *   npm run test:all                 Run all root tests (used by CI)
 *   npm test -- sync courses         Run tests whose filename matches any filter (includes slow)
 *   npm run test:changed             Run only tests affected by local git changes (includes slow)
 *   node scripts/run-tests.mjs --changed --base origin/main
 */
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const TESTS_DIR = path.join(ROOT, "tests");
const TSX_CLI = path.join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");

// Subprocess/timer-heavy core suites (~30-70s each); run via `npm run test:slow`, `npm run test:all`,
// `npm run test:changed`, or by naming them explicitly in `npm test -- <filter>`.
const SLOW_TESTS = new Set([
	"tests/claude-code-stream.test.ts",
	"tests/jobs.test.ts",
	"tests/session-core.test.ts",
]);

function listAllTestFiles() {
	if (!fs.existsSync(TESTS_DIR)) return [];
	return fs
		.readdirSync(TESTS_DIR, { withFileTypes: true })
		.filter((entry) => entry.isFile() && /\.test\.tsx?$/.test(entry.name))
		.map((entry) => `tests/${entry.name}`)
		.sort();
}

function gitLines(args) {
	const result = spawnSync("git", args, { cwd: ROOT, encoding: "utf8" });
	if (result.status !== 0 || !result.stdout) return [];
	return result.stdout
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter(Boolean);
}

function getChangedFiles(baseRef) {
	if (baseRef) {
		return gitLines(["diff", "--name-only", `${baseRef}...HEAD`]);
	}
	const changed = new Set([
		...gitLines(["diff", "--name-only"]),
		...gitLines(["diff", "--cached", "--name-only"]),
		...gitLines(["ls-files", "--others", "--exclude-standard"]),
	]);
	if (changed.size > 0) return [...changed];
	// Clean working tree: fall back to commits since origin/main, or HEAD~1.
	const againstOrigin = gitLines(["diff", "--name-only", "origin/main...HEAD"]);
	if (againstOrigin.length > 0) return againstOrigin;
	return gitLines(["diff", "--name-only", "HEAD~1..HEAD"]);
}

function selectTestsForChangedFiles(allTests, changedFiles) {
	if (changedFiles.length === 0) return [];
	const allSet = new Set(allTests);
	const matched = new Set();
	const sourceNeedles = new Set();

	for (const raw of changedFiles) {
		const rel = raw.replace(/\\/g, "/");
		if (allSet.has(rel)) {
			matched.add(rel);
			continue;
		}
		if (/^(src|components|app|electron|scripts|lib)\//.test(rel) || rel === "config.ts" || rel === "proxy.ts") {
			const noExt = rel.replace(/\.(tsx?|mjs|cjs|js)$/, "");
			const base = path.posix.basename(noExt);
			sourceNeedles.add(noExt);
			if (base !== "index" && base !== "page" && base !== "route" && base !== "layout" && base.length >= 4) {
				sourceNeedles.add(base);
			}
		}
	}

	if (sourceNeedles.size > 0) {
		const needles = [...sourceNeedles];
		for (const testRel of allTests) {
			if (matched.has(testRel)) continue;
			const testBase = path.posix.basename(testRel).replace(/\.test\.tsx?$/, "");
			if (needles.some((n) => !n.includes("/") && testBase.includes(n))) {
				matched.add(testRel);
				continue;
			}
			const content = fs.readFileSync(path.join(ROOT, testRel), "utf8");
			if (needles.some((n) => content.includes(n))) {
				matched.add(testRel);
			}
		}
	}

	return [...matched].sort();
}

const rawArgs = process.argv.slice(2);
let changedOnly = false;
let slowOnly = false;
let includeAll = false;
let baseRef = null;
const filters = [];
const passthroughFlags = [];

for (let i = 0; i < rawArgs.length; i++) {
	const arg = rawArgs[i];
	if (arg === "--changed") {
		changedOnly = true;
	} else if (arg === "--slow") {
		slowOnly = true;
	} else if (arg === "--all") {
		includeAll = true;
	} else if (arg === "--base" && rawArgs[i + 1]) {
		baseRef = rawArgs[++i];
	} else if (arg.startsWith("-")) {
		passthroughFlags.push(arg);
		if (
			(arg === "--test-name-pattern" || arg === "--test-reporter" || arg === "--test-concurrency") &&
			rawArgs[i + 1] &&
			!rawArgs[i + 1].startsWith("-")
		) {
			passthroughFlags.push(rawArgs[++i]);
		}
	} else {
		filters.push(arg.replace(/\\/g, "/"));
	}
}

const allTests = listAllTestFiles();
let selected = allTests;

if (changedOnly) {
	const changed = getChangedFiles(baseRef);
	selected = selectTestsForChangedFiles(allTests, changed);
	if (selected.length === 0) {
		console.log(`[test:changed] No matching tests for ${changed.length} changed file(s).`);
		process.exit(0);
	}
	console.log(`[test:changed] Running ${selected.length} test file(s) for ${changed.length} changed file(s):`);
	for (const file of selected) console.log(`  - ${file}`);
} else if (slowOnly) {
	selected = allTests.filter((file) => SLOW_TESTS.has(file));
} else if (filters.length > 0) {
	selected = allTests.filter((file) =>
		filters.some((f) => file === f || file.toLowerCase().includes(f.toLowerCase())),
	);
	if (selected.length === 0) {
		console.error(`[test] No test files matched: ${filters.join(", ")}`);
		process.exit(1);
	}
} else if (!includeAll) {
	const skipped = allTests.filter((file) => SLOW_TESTS.has(file));
	selected = allTests.filter((file) => !SLOW_TESTS.has(file));
	if (skipped.length > 0) {
		console.log(`[test] Skipping ${skipped.length} slow suite(s) (run npm run test:slow or npm run test:all to include them).`);
	}
}

if (selected.length === 0) {
	console.log("[test] No test files found in tests/.");
	process.exit(0);
}

// Isolate tests from any real local `data/` directory unless LH_DATA_DIR is explicitly set.
const ownedDataDir = process.env.LH_DATA_DIR ? null : fs.mkdtempSync(path.join(os.tmpdir(), "lh-test-data-"));
const env = {
	...process.env,
	NODE_ENV: "test",
	...(ownedDataDir ? { LH_DATA_DIR: ownedDataDir } : {}),
};

// Node's test runner handles all selected files directly via tsx without shell globbing.
let status = 1;
try {
	const result = spawnSync(
		process.execPath,
		[TSX_CLI, "--test", ...passthroughFlags, ...selected],
		{
			cwd: ROOT,
			stdio: "inherit",
			env,
		},
	);

	if (result.error) {
		console.error("[test] Failed to launch tsx:", result.error.message);
		status = 1;
	} else {
		status = result.status ?? 1;
	}
} finally {
	if (ownedDataDir) {
		try {
			fs.rmSync(ownedDataDir, { recursive: true, force: true });
		} catch {
			// Best-effort temp cleanup on Windows.
		}
	}
}
process.exit(status);
