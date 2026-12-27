import * as fs from "node:fs";
import * as path from "node:path";
import { mergeFile } from "../../core/sync-merge.ts";
import { ownedByApp } from "../../core/sync-plan.ts";
import {
	courseOfChat,
	factsOf,
	itemKeyOf,
	mainItem,
	mainPath,
	moreComplete,
	openChoices,
	type CompareItem,
	type LeftOutItem,
	type SetupChoices,
	type SetupComparison,
	type SyncBackup,
	type SyncSide,
} from "../../core/sync-setup.ts";
import { readChoices, writeChoices } from "./choices.ts";
import { SidesChanged, emptyReport, removeFile, sidesFingerprint, text, unfinishedOn, writeFileAtomic, type AppliedChange, type SyncDeps, type SyncReport } from "./engine.ts";
import { GitHubError, type PushChange, type RepoHead } from "./github.ts";
import { stampOf } from "./guard.ts";
import { applyProjection, gitBlobSha, projectionOf, readManifest, readSyncedFile, scanLocal, writeManifest } from "./local.ts";

/**
 * GitHub sync, what the learner decides (owner, 2026-12-26): comparing this
 * device with the repo, combining the two by their choices, answering for an
 * item a round held back, and bringing a backup back.
 *
 * Kept throughout:
 *   - comparing changes nothing;
 *   - a choice is carried out only on the versions it was made for (SidesChanged);
 *   - the replaced version is saved under `<syncDir>/replaced-<time>/` first;
 *   - the repo is changed before this device, so a push that fails leaves
 *     this device as it was;
 *   - combining never deletes anything from the repo.
 */

interface Sides {
	head: RepoHead | null;
	local: Record<string, string>;
	remote: Record<string, string>;
}

async function readSides(deps: SyncDeps): Promise<Sides> {
	const head = await deps.remote.head(deps.branch);
	const remote: Record<string, string> = {};
	if (head) for (const [p, e] of Object.entries(ownedByApp(await deps.remote.tree(head.tree), deps.scope))) remote[p] = e.sha;
	// the scan comes last: nothing on this device can change between it and the caller's next step
	return { head, local: { ...scanLocal(deps.dataDir, deps.scope) }, remote };
}

const readLocalText = (dataDir: string, rel: string): string | null => {
	try {
		return fs.readFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ dataDir, rel), "utf8");
	} catch {
		return null;
	}
};

const isGraph = (p: string): boolean => p.startsWith("graph/");

/** Both sides, item by item. Reads only. */
export async function compareSides(deps: SyncDeps): Promise<SetupComparison> {
	const sides = await readSides(deps);
	const { head, local, remote } = sides;
	const mains = [...new Set([...Object.keys(local), ...Object.keys(remote)])].filter((p) => mainItem(p)).sort();
	const localText: Record<string, string> = {};
	for (const p of mains) {
		const t = local[p] === undefined ? null : readLocalText(deps.dataDir, p);
		if (t !== null) localText[p] = t;
	}
	const blobs = await deps.remote.blobs(mains.flatMap((p) => (remote[p] && remote[p] !== local[p] ? [remote[p] as string] : [])));
	const remoteText = (p: string): string | null => {
		const sha = remote[p];
		if (!sha) return null;
		if (sha === local[p]) return localText[p] ?? null;
		const b = blobs[sha];
		return b ? text(b) : null;
	};
	const deleted = await deps.remote.deletedAt(deps.branch, head ? mains.filter((p) => !remote[p]) : []);

	const lastUsed = (read: (p: string) => string | null): Record<string, string> => {
		const out: Record<string, string> = {};
		for (const p of mains) {
			if (mainItem(p)?.kind !== "chat") continue;
			const t = read(p);
			const course = t === null ? null : courseOfChat(t);
			const at = t === null ? null : factsOf("chat", t).updatedAt;
			if (course && at && at > (out[course] ?? "")) out[course] = at;
		}
		return out;
	};
	const usedHere = lastUsed((p) => localText[p] ?? null);
	const usedThere = lastUsed(remoteText);

	const items = mains.map((p): CompareItem => {
		const { key, kind } = mainItem(p) as { key: string; kind: "course" | "chat" };
		const l = localText[p] ?? null;
		const r = remoteText(p);
		const course = kind === "course";
		const device = local[p] === undefined ? null : { ...factsOf(kind, l ?? ""), ...(course ? { lastSession: usedHere[key] ?? null } : {}) };
		const repo = remote[p] === undefined ? null : { ...factsOf(kind, r ?? ""), ...(course ? { lastSession: usedThere[key] ?? null } : {}) };
		const state = !repo ? "device" : !device ? "repo" : local[p] === remote[p] ? "same" : "differs";
		return {
			key,
			kind,
			title: (device ?? repo)?.title ?? key,
			state,
			device,
			repo,
			recommended: state === "differs" && device && repo ? moreComplete(kind, device, repo) : null,
			deletedAt: state === "device" ? (deleted[p] ?? null) : null,
		};
	});

	const stateOf = new Map(items.map((i) => [i.key, i.state]));
	const relation = (paths: readonly string[]): SetupComparison["graph"] => {
		const here = paths.some((p) => local[p] !== undefined);
		const there = paths.some((p) => remote[p] !== undefined);
		if (!here && !there) return "none";
		if (!there) return "device";
		if (!here) return "repo";
		return paths.every((p) => local[p] === remote[p]) ? "same" : "differs";
	};
	const all = [...new Set([...Object.keys(local), ...Object.keys(remote)])];
	const files = { device: 0, repo: 0, differs: 0 };
	for (const p of all) {
		if (mainItem(p) || isGraph(p) || p === "settings.json" || local[p] === remote[p]) continue;
		const owner = stateOf.get(itemKeyOf(p) ?? "");
		if (owner === "device" || owner === "repo") continue; // counted with its course or session
		if (local[p] === undefined) files.repo++;
		else if (remote[p] === undefined) files.device++;
		else files.differs++;
	}
	return {
		repo: deps.repoName,
		fingerprint: sidesFingerprint(local, head),
		emptyRepo: Object.keys(remote).length === 0,
		items,
		settings: relation(["settings.json"]),
		graph: relation(all.filter(isGraph)),
		files,
	};
}

/** One file to settle. `push`/`write`: undefined leaves that side alone, null deletes. */
interface Step {
	path: string;
	push?: Uint8Array | null;
	write?: Uint8Array | null;
	/** The repo's version, to keep because it is replaced or removed there. This device's own is kept whenever `write` is set. */
	keepRemote?: Uint8Array;
	kind: "sent" | "received" | "combined";
}

/**
 * Carry out decided steps: back up, push ONE commit, then write here. Files
 * without a step that are equal on both sides are remembered as in step.
 * Throws SidesChanged when the repo moved; this device is then untouched.
 */
async function carryOut(deps: SyncDeps, sides: Sides, base: Readonly<Record<string, string>>, steps: readonly Step[], message: string): Promise<SyncReport & { backup: string | null }> {
	const { dataDir, syncDir } = deps;
	const report = { ...emptyReport(), backup: null as string | null };
	const next: Record<string, string> = { ...base };
	const dir = `replaced-${(deps.now ?? (() => new Date()))().toISOString().replace(/[:.]/g, "-")}`;
	let kept = 0;
	const keep = (rel: string, bytes: Uint8Array) => {
		writeFileAtomic(syncDir, path.posix.join(dir, rel), bytes);
		kept++;
	};
	const skip = (rel: string, reason: string) => report.skipped.push({ path: rel, reason });

	const todo = steps.filter((s) => {
		if (s.write !== undefined && deps.isBusy?.(s.path)) skip(s.path, "in use on this device right now");
		else return true;
		return false;
	});
	for (const s of todo) {
		if (s.keepRemote) keep(s.path, s.keepRemote);
		else if (s.write !== undefined) {
			const own = path.join(/* turbopackIgnore: true */ dataDir, s.path);
			if (fs.existsSync(/* turbopackIgnore: true */ own)) keep(s.path, fs.readFileSync(/* turbopackIgnore: true */ own));
		}
	}

	const changes: PushChange[] = todo.flatMap((s) => (s.push === undefined ? [] : [{ path: s.path, content: s.push }]));
	let tip = sides.head;
	if (changes.length > 0) {
		try {
			tip = await deps.remote.push(deps.branch, sides.head, changes, message);
		} catch (err) {
			// nothing was replaced, so there is nothing to keep: the folder is this call's own
			if (kept > 0) fs.rmSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ syncDir, dir), { recursive: true, force: true });
			if (err instanceof GitHubError && err.code === "conflict") throw new SidesChanged("the repo moved");
			throw err;
		}
	}

	// ── SYNC from here: the stores share this thread, nothing can interleave ──
	const applied: AppliedChange[] = [];
	for (const s of todo) {
		const sent = s.push === undefined ? sides.remote[s.path] : s.push === null ? undefined : gitBlobSha(s.push);
		if (s.write !== undefined) {
			const nowLocal = readSyncedFile(dataDir, s.path);
			if ((nowLocal ? gitBlobSha(nowLocal) : undefined) !== sides.local[s.path] || deps.isBusy?.(s.path)) {
				skip(s.path, "changed on this device meanwhile");
				// this device's copy is newer than what was decided on: the next round sees it as a change of this device
				if (sides.local[s.path] === undefined) delete next[s.path];
				else next[s.path] = sides.local[s.path] as string;
				continue;
			}
			if (s.write === null) {
				removeFile(dataDir, s.path);
				applied.push({ path: s.path, kind: "removed" });
			} else {
				const whole = applyProjection(s.path, readLocalText(dataDir, s.path), text(s.write));
				writeFileAtomic(dataDir, s.path, whole === null ? s.write : Buffer.from(whole, "utf8"));
				applied.push({ path: s.path, kind: "written" });
			}
		}
		if (sent === undefined) delete next[s.path];
		else next[s.path] = sent;
		if (s.kind === "combined") report.merged.push(s.path);
		else if (s.kind === "sent") (s.push === null ? report.deletedRemote : report.pushed).push(s.path);
		else (s.write === null ? report.deletedLocal : report.pulled).push(s.path);
	}
	if (applied.length > 0) deps.onApplied?.(applied);
	writeManifest(syncDir, { version: 1, repo: deps.repoName, branch: deps.branch, commit: tip?.commit ?? null, files: next });
	report.commit = tip?.commit ?? null;
	report.backup = kept > 0 ? dir : null;
	return report;
}

/** The files two devices can both add to: combined by the merge rules, not picked from one side. */
const COMBINED = /^(?:graph\/|study-plan\.json$|exam-setup\.json$|paper-attempts\/|cards\/|card-reviews\/|materials\/[^/]+\/index\.json$)/;

export class ChoicesMissing extends Error {
	readonly code = "choices-missing";
}

/**
 * Combine this device and the repo by the learner's choices, for the versions
 * in `expect`. A course or session is taken whole from the chosen side: two
 * versions are never mixed. Afterwards the ordinary rounds take over.
 */
export async function runCombine(deps: SyncDeps, choices: SetupChoices, expect: string): Promise<SyncReport & { backup: string | null }> {
	const comparison = await compareSides(deps);
	if (comparison.fingerprint !== expect) throw new SidesChanged("changed since it was compared");
	const open = openChoices(comparison, choices);
	if (open.length > 0) throw new ChoicesMissing(`Choose what to do with ${open.map((i) => i.title).join(", ")} first.`);

	const sides = await readSides(deps);
	if (sidesFingerprint(sides.local, sides.head) !== expect) throw new SidesChanged("changed since it was compared");
	const { local, remote } = sides;
	const items = new Map(comparison.items.map((i) => [i.key, i]));
	const paths = [...new Set([...Object.keys(local), ...Object.keys(remote)])].sort();
	const mine: Record<string, Buffer | null> = {};
	for (const p of paths) if (local[p] !== undefined && local[p] !== remote[p]) mine[p] = readSyncedFile(deps.dataDir, p);
	const blobs = await deps.remote.blobs(paths.flatMap((p) => (remote[p] !== undefined && remote[p] !== local[p] ? [remote[p] as string] : [])));

	const base: Record<string, string> = {};
	const steps: Step[] = [];
	const leftOut: LeftOutItem[] = [];
	const held: { path: string; reason: string }[] = [];
	for (const i of comparison.items) if (i.state === "device" && choices[i.key] === "leave") leftOut.push({ key: i.key, kind: i.kind, title: i.title });
	const out = new Set(leftOut.map((i) => i.key));

	for (const p of paths) {
		const key = itemKeyOf(p) ?? "";
		if (out.has(key)) continue;
		const l = local[p];
		const r = remote[p];
		if (l !== undefined && l === r) {
			base[p] = l;
			continue;
		}
		const here = mine[p] ?? null;
		const there = r === undefined ? null : (blobs[r] ?? null);
		const unfinished = unfinishedOn(p, { kind: "merge" }, here, there ?? undefined);
		if (unfinished || (l !== undefined && !here) || (r !== undefined && !there)) {
			held.push({ path: p, reason: unfinished ?? "a copy could not be read" });
			continue;
		}
		if (!there) steps.push({ path: p, push: here, kind: "sent" });
		else if (!here) steps.push({ path: p, write: there, kind: "received" });
		else {
			const side: SyncSide = items.get(key)?.state === "differs" && choices[key] === "device" ? "device" : "repo";
			if (COMBINED.test(p)) {
				const m = mergeFile({ path: p, base: null, local: text(here), remote: text(there), prefer: side === "device" ? "local" : "remote" });
				if (m.skipped || m.content === null) {
					held.push({ path: p, reason: m.skipped ?? "a copy could not be read" });
					continue;
				}
				const bytes = Buffer.from(projectionOf(p)?.(m.content) ?? m.content, "utf8");
				const sha = gitBlobSha(bytes);
				steps.push({ path: p, kind: "combined", ...(sha === r ? {} : { push: bytes }), ...(sha === l ? {} : { write: bytes }), ...(m.loser !== null && m.loser === text(there) ? { keepRemote: there } : {}) });
			} else if (side === "device") steps.push({ path: p, push: here, keepRemote: there, kind: "sent" });
			else steps.push({ path: p, write: there, kind: "received" });
		}
	}
	const report = await carryOut(deps, sides, base, steps, `LearnHarness sync setup (${steps.filter((s) => s.push !== undefined).length} files)`);
	report.skipped.push(...held);
	writeChoices(deps.syncDir, { version: 1, repo: deps.repoName, leftOut, held: [], allowed: {} });
	return report;
}

/** Answer for one item a round held back: `side`'s version (or its absence) becomes both sides'. */
export async function settleHeld(deps: SyncDeps, key: string, side: SyncSide, stamp: string): Promise<SyncReport & { backup: string | null }> {
	const choices = readChoices(deps.syncDir, deps.repoName);
	const item = choices.held.find((h) => h.key === key);
	if (!item || item.stamp !== stamp) throw new SidesChanged("not what was shown");
	const main = mainPath(item.kind, key);
	const first = await readSides(deps);
	if (stampOf(first.local[main], first.remote[main]) !== stamp) throw new SidesChanged("not what was shown");
	// a deletion takes what belongs to the item with it; two versions of a course concern the course file alone
	const whole = first.local[main] === undefined || first.remote[main] === undefined;
	const mineOf = (s: Sides) => [...new Set([...Object.keys(s.local), ...Object.keys(s.remote)])].filter((p) => (whole ? itemKeyOf(p) === key : p === main) && s.local[p] !== s.remote[p]).sort();
	const blobs = await deps.remote.blobs(mineOf(first).flatMap((p) => (first.remote[p] ? [first.remote[p] as string] : [])));

	// after the last wait: read this device again, and refuse if the item is not the one answered for
	const sides: Sides = { ...first, local: { ...scanLocal(deps.dataDir, deps.scope) } };
	if (stampOf(sides.local[main], sides.remote[main]) !== stamp) throw new SidesChanged("not what was shown");
	const steps = mineOf(sides).map((p): Step => {
		const here = sides.local[p] === undefined ? null : readSyncedFile(deps.dataDir, p);
		const there = sides.remote[p] === undefined ? null : blobs[sides.remote[p] as string];
		if (there === undefined || (sides.local[p] !== undefined && !here)) throw new SidesChanged("a copy could not be read");
		return side === "device" ? { path: p, push: here, ...(there ? { keepRemote: there } : {}), kind: "sent" } : { path: p, write: there, kind: "received" };
	});
	const busy = steps.find((s) => s.write !== undefined && deps.isBusy?.(s.path));
	if (busy) throw new Error(`${item.title} is in use on this device right now. Try again in a moment.`);
	const manifest = readManifest(deps.syncDir, deps.repoName, deps.branch);
	const report = await carryOut(deps, sides, manifest.files, steps, `LearnHarness sync (your answer for ${main})`);
	const after = readChoices(deps.syncDir, deps.repoName);
	writeChoices(deps.syncDir, { ...after, held: after.held.filter((h) => h.key !== key) });
	return report;
}

// ─── Backups ───────────────────────────────────────────────────────────────

const STAMP = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/;
const isoOf = (stamp: string): string | null => {
	const m = STAMP.exec(stamp);
	return m ? `${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z` : null;
};

const names = (dir: string): string[] => {
	try {
		return fs.readdirSync(/* turbopackIgnore: true */ dir);
	} catch {
		return [];
	}
};

interface BackupFile {
	id: string;
	at: string;
	/** Repo path of the course or session file. */
	rel: string;
	/** Where the copy is, below the sync dir. */
	file: string;
	/** The folder holding what belongs to the item; null for a conflict copy, which is one file. */
	folder: string | null;
}

function backupFiles(syncDir: string): BackupFile[] {
	const out: BackupFile[] = [];
	for (const dir of names(syncDir)) {
		const at = dir.startsWith("replaced-") ? isoOf(dir.slice("replaced-".length)) : null;
		if (!at) continue;
		for (const top of ["courses", "chats"]) {
			for (const name of names(path.join(/* turbopackIgnore: true */ syncDir, dir, top))) {
				const rel = `${top}/${name}`;
				if (mainItem(rel)) out.push({ id: `${dir}/${rel}`, at, rel, file: `${dir}/${rel}`, folder: dir });
			}
		}
	}
	for (const stamp of names(path.join(/* turbopackIgnore: true */ syncDir, "conflicts"))) {
		const at = isoOf(stamp);
		if (!at) continue;
		for (const name of names(path.join(/* turbopackIgnore: true */ syncDir, "conflicts", stamp))) {
			const rel = name.replace(/^(courses|chats)__/, "$1/");
			if (mainItem(rel)) out.push({ id: `conflicts/${stamp}/${name}`, at, rel, file: `conflicts/${stamp}/${name}`, folder: null });
		}
	}
	return out.sort((a, b) => (a.at === b.at ? a.id.localeCompare(b.id) : b.at.localeCompare(a.at)));
}

/** Every replaced or removed course and session still kept, newest first. */
export function listBackups(dataDir: string, syncDir: string): SyncBackup[] {
	return backupFiles(syncDir).flatMap((b) => {
		const item = mainItem(b.rel);
		const json = readLocalText(syncDir, b.file);
		if (!item || json === null) return [];
		return [{ id: b.id, at: b.at, ...item, facts: factsOf(item.kind, json), present: fs.existsSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ dataDir, b.rel)) }];
	});
}

export interface RestoreDeps {
	dataDir: string;
	syncDir: string;
	/** The repo this device syncs with, or null. */
	repoName: string | null;
	now: () => Date;
	isBusy?: (rel: string) => boolean;
	onApplied?: (changes: AppliedChange[]) => void;
}

/**
 * Put a backed-up course or session back on this device, with what belongs to
 * it. The version here now is backed up first, and the backup itself stays.
 * The restored version is marked as approved, so the next round sends it to
 * the repo without asking again. Synchronous: nothing can interleave.
 */
export function restoreBackup(deps: RestoreDeps, id: string): SyncBackup {
	const b = backupFiles(deps.syncDir).find((x) => x.id === id);
	const listed = listBackups(deps.dataDir, deps.syncDir).find((x) => x.id === id);
	if (!b || !listed) throw new Error("That backup is no longer there.");
	if (deps.isBusy?.(b.rel)) throw new Error(`${listed.facts.title} is in use right now. Try again in a moment.`);
	const choices = deps.repoName === null ? null : readChoices(deps.syncDir, deps.repoName);
	const kept = `replaced-${deps.now().toISOString().replace(/[:.]/g, "-")}`;
	const read = (dir: string, rel: string): Buffer | null => {
		try {
			return fs.readFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ dir, rel));
		} catch {
			return null;
		}
	};
	const applied: AppliedChange[] = [];
	const put = (rel: string, bytes: Uint8Array) => {
		const current = read(deps.dataDir, rel);
		if (current?.equals(bytes)) return;
		if (current) writeFileAtomic(deps.syncDir, `${kept}/${rel}`, current);
		writeFileAtomic(deps.dataDir, rel, bytes);
		applied.push({ path: rel, kind: "written" });
	};

	const parts: string[] = [];
	if (b.folder !== null) {
		const walk = (rel: string) => {
			for (const name of names(path.join(/* turbopackIgnore: true */ deps.syncDir, b.folder as string, rel))) {
				const child = `${rel}/${name}`;
				if (fs.statSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ deps.syncDir, b.folder as string, child)).isDirectory()) walk(child);
				else parts.push(child);
			}
		};
		for (const top of ["sketches", "materials", "lecture-notes", "papers", "paper-attempts", "cards", "card-reviews"]) walk(`${top}/${listed.key}`);
	}
	for (const rel of parts) {
		const saved = read(deps.syncDir, `${b.folder}/${rel}`);
		const current = read(deps.dataDir, rel);
		if (!saved) continue;
		if (!current) put(rel, saved);
		else if (projectionOf(rel)) {
			// the list of sources: add back what is missing, keep what is here now
			const m = mergeFile({ path: rel, base: null, local: text(current), remote: projectionOf(rel)?.(text(saved)) ?? text(saved), prefer: "local" });
			if (m.content !== null && !m.skipped) put(rel, Buffer.from(m.content, "utf8"));
		}
	}
	const main = read(deps.syncDir, b.file) as Buffer;
	put(b.rel, main);
	if (choices) writeChoices(deps.syncDir, { ...choices, allowed: { ...choices.allowed, [b.rel]: gitBlobSha(main) } });
	if (applied.length > 0) deps.onApplied?.(applied);
	return listed;
}
