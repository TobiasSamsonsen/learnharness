import type { SetupChoices, SetupComparison, SetupMode, SyncBackup, SyncSide, SyncStatus, UserSettings } from "../../src/core/index.ts";

/**
 * The Sync page's requests (fork addition, 2026-11-02), apart from
 * the component so they are tested without a DOM. Each answers `null` (or a
 * value) on success and an error sentence on failure; none throws.
 */

export const SYNC_TOKEN_ID = "LH_GITHUB_SYNC_TOKEN";

async function problem(res: Response, fallback: string): Promise<string> {
	const body = (await res.json().catch(() => ({}))) as { error?: string };
	return body.error ?? `${fallback} (${res.status})`;
}

async function send(method: string, url: string, body: unknown, fallback: string): Promise<string | null> {
	try {
		const res = await fetch(url, {
			method,
			headers: body === undefined ? undefined : { "content-type": "application/json" },
			body: body === undefined ? undefined : JSON.stringify(body),
		});
		return res.ok ? null : await problem(res, fallback);
	} catch {
		return fallback;
	}
}

/** The sync status, the repo saved on this device and whether this device syncs source files. Status and repo are null when they could not be read. */
export async function loadSyncState(): Promise<{ status: SyncStatus | null; repo: string | null; sources: boolean }> {
	const [s, r] = await Promise.all([
		fetch("/api/sync", { cache: "no-store" }).catch(() => null),
		fetch("/api/settings", { cache: "no-store" }).catch(() => null),
	]);
	const status = s?.ok ? ((await s.json().catch(() => null)) as SyncStatus | null) : null;
	let repo: string | null = null;
	let sources = false;
	if (r?.ok) {
		const body = (await r.json().catch(() => null)) as { settings: UserSettings | null } | null;
		repo = body ? (body.settings?.sync?.repo ?? "") : null;
		sources = body?.settings?.sync?.sources === true;
	}
	return { status, repo, sources };
}

/** Save the repo (empty turns sync off). The section is replaced whole, so the sources switch rides along. */
export const saveSyncRepo = (repo: string, sources = false): Promise<string | null> => send("PUT", "/api/settings/sync", { repo, sources }, "Could not save the repository");

/** Turn the syncing of source files on or off, keeping the repo saved on this device. */
export const saveSyncSources = (savedRepo: string, sources: boolean): Promise<string | null> => send("PUT", "/api/settings/sync", { repo: savedRepo, sources }, "Could not save the setting");

/** Store the token in the key store. It is never read back. */
export const saveSyncToken = (value: string): Promise<string | null> => send("PUT", `/api/keys/${SYNC_TOKEN_ID}`, { value }, "Could not save the token");

/** Stop syncing on this device: first forget the last sync, so connecting again starts with the setup, then the token. */
export async function disconnectSync(): Promise<string | null> {
	return (await send("DELETE", "/api/sync", undefined, "Could not stop the sync")) ?? (await send("DELETE", `/api/keys/${SYNC_TOKEN_ID}`, undefined, "Could not remove the token"));
}

/** POST and read the answer, whatever happens. */
async function ask<T>(url: string, body: unknown, fallback: string): Promise<{ value: T | null; error: string | null }> {
	try {
		const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
		if (!res.ok) return { value: null, error: await problem(res, fallback) };
		return { value: (await res.json()) as T, error: null };
	} catch {
		return { value: null, error: fallback };
	}
}

type Failure = { code: string; message: string } | null;

/** This device and the repo, item by item (changes nothing). */
export async function compareSync(): Promise<{ comparison: SetupComparison | null; error: string | null }> {
	const r = await ask<{ comparison: SetupComparison | null; error: Failure }>("/api/sync/setup", { action: "compare" }, "Could not compare this device with the repo");
	return { comparison: r.value?.comparison ?? null, error: r.error ?? r.value?.error?.message ?? null };
}

export interface SyncOutcome {
	status: SyncStatus | null;
	/** Something was no longer what had been shown, so nothing was done. */
	changed: boolean;
	error: string | null;
}

async function outcome(url: string, body: unknown, fallback: string): Promise<SyncOutcome> {
	const r = await ask<{ status: SyncStatus; changed: boolean; error: Failure }>(url, body, fallback);
	return { status: r.value?.status ?? null, changed: r.value?.changed === true, error: r.error ?? r.value?.error?.message ?? null };
}

/** Finish the setup, on exactly the versions of the comparison `fingerprint` names. */
export const runSetup = (mode: SetupMode, choices: SetupChoices, fingerprint: string): Promise<SyncOutcome> =>
	outcome("/api/sync/setup", { action: "run", mode, choices, fingerprint }, "The setup did not finish");

/** Answer for an item a round held back. */
export const answerHeld = (key: string, side: SyncSide, stamp: string): Promise<SyncOutcome> => outcome("/api/sync/answer", { key, side, stamp }, "Could not save the answer");

/** Start syncing something that was left out. */
export async function sendLeftOut(key: string): Promise<{ status: SyncStatus | null; error: string | null }> {
	const r = await ask<SyncStatus>("/api/sync/left-out", { key }, "Could not send it");
	return { status: r.value, error: r.error };
}

/** The kept courses and sessions, newest first; empty when they could not be read. */
export async function loadBackups(): Promise<SyncBackup[]> {
	const res = await fetch("/api/sync/backups", { cache: "no-store" }).catch(() => null);
	const body = res?.ok ? ((await res.json().catch(() => null)) as { backups?: SyncBackup[] } | null) : null;
	return body?.backups ?? [];
}

export async function restoreBackup(id: string): Promise<{ status: SyncStatus | null; error: string | null }> {
	const r = await ask<{ status: SyncStatus; error: string | null }>("/api/sync/backups", { id }, "Could not restore it");
	return { status: r.value?.status ?? null, error: r.error ?? r.value?.error ?? null };
}

/** Run a round now; resolves when it has finished. */
export async function runSyncRound(): Promise<{ status: SyncStatus | null; error: string | null }> {
	try {
		const res = await fetch("/api/sync/run", { method: "POST" });
		if (!res.ok) return { status: null, error: await problem(res, "Sync failed") };
		return { status: (await res.json()) as SyncStatus, error: null };
	} catch {
		return { status: null, error: "Sync failed" };
	}
}
