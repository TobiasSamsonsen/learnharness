import * as fs from "node:fs";
import * as path from "node:path";
import type { SetupChoices, SetupComparison, SetupMode, SyncBackup, SyncSide } from "../../core/sync-setup.ts";
import type { SyncStatus, SyncSummary } from "../../core/sync-status.ts";
import { readChoices, writeChoices } from "./choices.ts";
import { ReplaceRefused, SidesChanged, runReplace, runSync, type AppliedChange, type SyncDeps, type SyncReport } from "./engine.ts";
import { GitHubError, GitHubRepo, type RemoteRepo } from "./github.ts";
import { hasManifest, quickFingerprint, removeManifest } from "./local.ts";
import { compareSides, listBackups, restoreBackup, runCombine, settleHeld } from "./setup.ts";

/**
 * GitHub sync, the service (fork addition, 2026-11-02): one object per server
 * process that runs the engine (engine.ts) when the learner asks, when the
 * server starts, every few minutes, and shortly after local data stops
 * changing. It owns nothing durable: the manifest and the conflict copies
 * live in the sync dir, the token and repo name come from `readConfig`.
 *
 * Rules it keeps:
 *   - NO round before the learner has finished the setup for this repo (owner,
 *     2026-12-26): saving a repo and a token starts nothing. Which side wins a
 *     first meeting is theirs to say (setup.ts).
 *   - ONE round at a time; a second request joins the one in flight.
 *   - Never throws: a failed round becomes `status().error`.
 *   - A bad token, a missing repo or a public repo stops the AUTOMATIC rounds
 *     until the configuration changes (retrying every few minutes would only
 *     hammer GitHub); the manual button always tries.
 *   - A rate limit pauses automatic rounds until GitHub says it lifts.
 *   - It refuses a PUBLIC repo: chats are personal (owner decision,
 *     2026-11-02: a private repo, no encryption).
 */

export interface SyncConfig {
	/** "owner/repo" as typed, or null when sync is off. */
	repo: string | null;
	token: string | null;
	/** This device also syncs the original files of lesson and course sources (owner, 2026-11-18). */
	sources?: boolean;
}

export type { SyncStatus, SyncSummary };

/** How something the learner started went. `changed`: a side was not what they had been shown, so nothing was done. */
export interface Outcome {
	status: SyncStatus;
	changed: boolean;
	error: { code: string; message: string } | null;
}

export interface SyncServiceDeps {
	dataDir: string;
	syncDir: string;
	readConfig: () => SyncConfig;
	makeRemote?: (owner: string, repo: string, token: string) => RemoteRepo;
	isBusy?: (rel: string) => boolean;
	onApplied?: (changes: AppliedChange[]) => void;
	now?: () => Date;
	/** Pull cadence (default 5 minutes). */
	pullEveryMs?: number;
	/** Push after the data has been still this long (default 30 seconds). */
	quietMs?: number;
	/** How often the loop looks (default 10 seconds). */
	tickMs?: number;
}

export interface SyncService {
	status(): SyncStatus;
	/** Run a round now (or join the running one). Never rejects. */
	syncNow(): Promise<SyncStatus>;
	/** This device and the repo, item by item (read-only). None of these reject; they refuse while a round runs. */
	compare(): Promise<{ comparison: SetupComparison | null; error: { code: string; message: string } | null }>;
	/** Finish the setup the way the learner chose, on exactly the versions compared. */
	setUp(mode: SetupMode, choices: SetupChoices, fingerprint: string): Promise<Outcome>;
	/** Answer for an item a round held back. */
	answer(key: string, side: SyncSide, stamp: string): Promise<Outcome>;
	/** Start syncing an item the learner had left out. */
	sendLeftOut(key: string): Promise<SyncStatus>;
	/** Stop syncing on this device. Deletes no course or session; connecting again starts with the setup. */
	disconnect(): Promise<SyncStatus>;
	backups(): SyncBackup[];
	/** Bring a backup back on this device, then sync it. */
	restore(id: string): Promise<{ status: SyncStatus; error: string | null }>;
	/** Resolves when no round is running (at once when none is). */
	whenIdle(): Promise<void>;
	/** One look at whether an automatic round is due. Exposed for tests. */
	tick(): void;
	start(): void;
	stop(): void;
}

class Refused extends Error {
	readonly code = "public-repo";
}

class Busy extends Error {
	readonly code = "busy";
}

/** "owner/repo", tolerating a pasted GitHub URL and a trailing .git. null when it is neither. */
export function parseRepo(input: string | null | undefined): { owner: string; repo: string } | null {
	const t = (input ?? "").trim().replace(/^https?:\/\/github\.com\//i, "").replace(/\.git$/i, "").replace(/\/+$/, "");
	const m = /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})$/.exec(t);
	return m ? { owner: m[1] as string, repo: m[2] as string } : null;
}

function explain(err: unknown): { code: string; message: string } {
	if (err instanceof Refused) {
		return { code: err.code, message: "That repo is public. Sync would publish your chats; use a private repo." };
	}
	if (err instanceof ReplaceRefused) return { code: err.code, message: err.message };
	if (err instanceof SidesChanged) return { code: err.code, message: "Something changed on this device or in the repo while you were choosing, so nothing was done. Look at it again." };
	if (err instanceof Busy) return { code: err.code, message: "A sync round is running. Try again when it has finished." };
	if (err instanceof GitHubError) {
		switch (err.code) {
			case "auth":
				return { code: err.code, message: "GitHub refused the token. It may have expired, or it lacks Contents read and write access to this repo." };
			case "not-found":
				return { code: err.code, message: "GitHub cannot find that repo, or the token cannot see it." };
			case "rate-limit": {
				const at = err.resetAt ? new Date(err.resetAt) : null;
				return { code: err.code, message: `GitHub's rate limit is reached${at ? `; sync resumes around ${at.toTimeString().slice(0, 5)}` : ""}.` };
			}
			case "network":
				return { code: err.code, message: "Cannot reach GitHub right now." };
			case "conflict":
				return { code: err.code, message: "The repo kept changing while syncing; it will try again." };
			case "truncated":
				return { code: err.code, message: "The repo has too many files to list; it is not meant to hold anything but the sync." };
			default:
				return { code: err.code, message: err.message };
		}
	}
	return { code: "error", message: err instanceof Error ? err.message : String(err) };
}

function summarize(report: SyncReport, at: string): SyncSummary {
	return {
		at,
		idle: report.idle,
		pulled: report.pulled.length,
		pushed: report.pushed.length,
		merged: report.merged.length,
		deleted: report.deletedLocal.length + report.deletedRemote.length,
		conflicts: report.conflicts.length,
		skipped: report.skipped.length,
		notes: report.notes.slice(0, 20),
	};
}

function countFiles(dir: string, cap = 1000): number {
	let n = 0;
	const walk = (d: string) => {
		let entries: fs.Dirent[];
		try {
			entries = fs.readdirSync(/* turbopackIgnore: true */ d, { withFileTypes: true });
		} catch {
			return;
		}
		for (const e of entries) {
			if (n >= cap) return;
			if (e.isDirectory()) walk(path.join(d, e.name));
			else n++;
		}
	};
	walk(dir);
	return n;
}

export function createSyncService(deps: SyncServiceDeps): SyncService {
	const now = deps.now ?? (() => new Date());
	const pullEveryMs = deps.pullEveryMs ?? 5 * 60_000;
	const quietMs = deps.quietMs ?? 30_000;
	const tickMs = deps.tickMs ?? 10_000;
	const makeRemote = deps.makeRemote ?? ((owner, repo, token) => new GitHubRepo({ owner, repo, token, userAgent: "learnharness-sync" }));

	let inFlight: Promise<SyncStatus> | null = null;
	let timer: ReturnType<typeof setInterval> | null = null;
	let lastRunAt: string | null = null;
	let lastOkAt: string | null = null;
	let error: SyncStatus["error"] = null;
	let last: SyncSummary | null = null;
	let skipped: SyncStatus["skipped"] = [];
	/** The configuration a failure stopped the automatic rounds for. */
	let blockedKey: string | null = null;
	let pausedUntil = 0;
	let lastRoundAt: number | null = null;
	let verified: { key: string; defaultBranch: string } | null = null;
	/** Change detection for the quiet-period push. */
	let syncedFp: string | null = null;
	let seenFp: string | null = null;
	let seenAt = 0;

	/** What this device syncs besides the basics, read when a round starts. */
	const scopeOf = (): { sources: boolean } => ({ sources: deps.readConfig().sources === true });
	const keyOf = (c: SyncConfig): string => `${c.repo ?? ""}\0${c.token ?? ""}`;
	const configured = (c: SyncConfig): boolean => parseRepo(c.repo) !== null && !!c.token;
	const repoNameOf = (c: SyncConfig): string | null => {
		const t = parseRepo(c.repo);
		return t ? `${t.owner}/${t.repo}` : null;
	};
	/** A repo and a token, but the learner has not chosen how to start with it. */
	const setupNeeded = (c: SyncConfig): boolean => configured(c) && !hasManifest(deps.syncDir, repoNameOf(c) as string);
	const depsFor = (c: { remote: RemoteRepo; branch: string; repoName: string }): SyncDeps => ({
		dataDir: deps.dataDir,
		syncDir: deps.syncDir,
		remote: c.remote,
		repoName: c.repoName,
		branch: c.branch,
		now,
		isBusy: deps.isBusy,
		scope: scopeOf(),
		onApplied: deps.onApplied,
	});

	function status(): SyncStatus {
		const c = deps.readConfig();
		const repo = repoNameOf(c);
		let choices: { held: SyncStatus["held"]; leftOut: SyncStatus["leftOut"] } = { held: [], leftOut: [] };
		try {
			if (repo !== null) choices = readChoices(deps.syncDir, repo);
		} catch {
			/* the next round says so */
		}
		return {
			configured: configured(c),
			setupNeeded: setupNeeded(c),
			held: choices.held,
			leftOut: choices.leftOut,
			repo: c.repo,
			hasToken: !!c.token,
			running: inFlight !== null,
			lastRunAt,
			lastOkAt,
			error,
			last,
			skipped,
			conflictCopies: countFiles(path.join(deps.syncDir, "conflicts")),
		};
	}

	function syncNow(): Promise<SyncStatus> {
		if (inFlight) return inFlight;
		const cfg = deps.readConfig();
		const target = parseRepo(cfg.repo);
		if (!target || !cfg.token || setupNeeded(cfg)) {
			error = null;
			return Promise.resolve(status());
		}
		const key = keyOf(cfg);
		const token = cfg.token;
		inFlight = (async () => {
			const started = now();
			lastRunAt = started.toISOString();
			const before = quickFingerprint(deps.dataDir, scopeOf());
			try {
				const remote = makeRemote(target.owner, target.repo, token);
				if (verified?.key !== key) {
					const info = await remote.info();
					if (!info.private) throw new Refused("public repo");
					verified = { key, defaultBranch: info.defaultBranch };
				}
				const report = await runSync(depsFor({ remote, repoName: `${target.owner}/${target.repo}`, branch: verified.defaultBranch }));
				last = summarize(report, started.toISOString());
				skipped = report.skipped.slice(0, 20);
				lastOkAt = started.toISOString();
				error = null;
				blockedKey = null;
				pausedUntil = 0;
				const wroteLocal = report.pulled.length + report.merged.length + report.deletedLocal.length > 0;
				syncedFp = seenFp = wroteLocal ? quickFingerprint(deps.dataDir, scopeOf()) : before;
				seenAt = now().getTime();
			} catch (err) {
				error = explain(err);
				verified = err instanceof Refused ? null : verified;
				if (err instanceof Refused || (err instanceof GitHubError && (err.code === "auth" || err.code === "not-found"))) {
					blockedKey = key;
				}
				if (err instanceof GitHubError && err.code === "rate-limit") pausedUntil = err.resetAt ?? now().getTime() + 15 * 60_000;
			} finally {
				lastRoundAt = now().getTime();
				inFlight = null;
			}
			return status();
		})();
		return inFlight;
	}

	/** The configured repo, verified private, ready to use. Throws like a round would. */
	async function connect(): Promise<{ remote: RemoteRepo; branch: string; repoName: string; key: string }> {
		const cfg = deps.readConfig();
		const target = parseRepo(cfg.repo);
		if (!target || !cfg.token) throw new Error("Set a repo and a token first.");
		const key = keyOf(cfg);
		const remote = makeRemote(target.owner, target.repo, cfg.token);
		if (verified?.key !== key) {
			const info = await remote.info();
			if (!info.private) throw new Refused("public repo");
			verified = { key, defaultBranch: info.defaultBranch };
		}
		return { remote, branch: verified.defaultBranch, repoName: `${target.owner}/${target.repo}`, key };
	}

	/**
	 * Run one job that the learner started (the setup, an answer, a restore's
	 * send-off) as the only thing running. `done` turns its report into the
	 * summary; a failure becomes `status().error`, as for a round.
	 */
	async function exclusive(job: (d: SyncDeps) => Promise<SyncReport & { backup: string | null }>, replaced = false): Promise<Outcome> {
		if (inFlight) return { status: status(), changed: false, error: explain(new Busy("a round is running")) };
		let failure: unknown = null;
		inFlight = (async () => {
			const started = now();
			lastRunAt = started.toISOString();
			let key = "";
			try {
				const c = await connect();
				key = c.key;
				const report = await job(depsFor(c));
				last = {
					...summarize(report, started.toISOString()),
					...(replaced ? { replaced: { written: report.pulled.length, removed: report.deletedLocal.length, backup: report.backup } } : {}),
				};
				skipped = report.skipped.slice(0, 20);
				lastOkAt = started.toISOString();
				error = null;
				blockedKey = null;
				pausedUntil = 0;
				syncedFp = seenFp = quickFingerprint(deps.dataDir, scopeOf());
				seenAt = now().getTime();
			} catch (err) {
				failure = err;
				verified = err instanceof Refused ? null : verified;
				if (key && (err instanceof Refused || (err instanceof GitHubError && (err.code === "auth" || err.code === "not-found")))) blockedKey = key;
			} finally {
				lastRoundAt = now().getTime();
				inFlight = null;
			}
			return status();
		})();
		const after = await inFlight;
		return { status: after, changed: failure instanceof SidesChanged, error: failure === null ? null : explain(failure) };
	}

	async function compare(): Promise<{ comparison: SetupComparison | null; error: SyncStatus["error"] }> {
		if (inFlight) return { comparison: null, error: explain(new Busy("a round is running")) };
		try {
			verified = null; // the setup always checks for itself that the repo is private
			return { comparison: await compareSides(depsFor(await connect())), error: null };
		} catch (err) {
			return { comparison: null, error: explain(err) };
		}
	}

	const setUp = (mode: SetupMode, choices: SetupChoices, fingerprint: string): Promise<Outcome> =>
		mode === "repo" ? exclusive((d) => runReplace(d, { expect: fingerprint }), true) : exclusive((d) => runCombine(d, choices, fingerprint));

	async function answer(key: string, side: SyncSide, stamp: string): Promise<Outcome> {
		const result = await exclusive((d) => settleHeld(d, key, side, stamp));
		// the item is not what was shown: look again, so the page can show what it is now
		return result.changed ? { ...result, status: await syncNow() } : result;
	}

	async function sendLeftOut(key: string): Promise<SyncStatus> {
		if (inFlight) await inFlight;
		const repo = repoNameOf(deps.readConfig());
		if (repo !== null) {
			const choices = readChoices(deps.syncDir, repo);
			writeChoices(deps.syncDir, { ...choices, leftOut: choices.leftOut.filter((i) => i.key !== key) });
		}
		return syncNow();
	}

	async function restore(id: string): Promise<{ status: SyncStatus; error: string | null }> {
		if (inFlight) await inFlight;
		try {
			restoreBackup({ dataDir: deps.dataDir, syncDir: deps.syncDir, repoName: repoNameOf(deps.readConfig()), now, isBusy: deps.isBusy, onApplied: deps.onApplied }, id);
		} catch (err) {
			return { status: status(), error: err instanceof Error ? err.message : String(err) };
		}
		return { status: await syncNow(), error: null };
	}

	function tick(): void {
		try {
			if (inFlight) return;
			const cfg = deps.readConfig();
			if (!configured(cfg) || setupNeeded(cfg) || blockedKey === keyOf(cfg)) return;
			const t = now().getTime();
			if (t < pausedUntil) return;
			if (lastRoundAt === null || t - lastRoundAt >= pullEveryMs) {
				void syncNow();
				return;
			}
			const fp = quickFingerprint(deps.dataDir, scopeOf());
			if (fp !== seenFp) {
				seenFp = fp;
				seenAt = t;
			} else if (fp !== syncedFp && t - seenAt >= quietMs) {
				void syncNow();
			}
		} catch {
			/* a failed look must never break the loop */
		}
	}

	return {
		status,
		syncNow,
		compare,
		setUp,
		answer,
		sendLeftOut,
		async disconnect() {
			if (inFlight) await inFlight;
			removeManifest(deps.syncDir);
			return status();
		},
		backups: () => listBackups(deps.dataDir, deps.syncDir),
		restore,
		async whenIdle() {
			await inFlight;
		},
		tick,
		start() {
			if (timer) return;
			timer = setInterval(tick, tickMs);
			timer.unref?.();
			tick(); // pull on start
		},
		stop() {
			if (timer) clearInterval(timer);
			timer = null;
		},
	};
}
