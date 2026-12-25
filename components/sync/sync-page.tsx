"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { syncNotes, syncStatusLine, type HeldItem, type SyncBackup, type SyncSide, type SyncStatus } from "@/src/core";
import { notifySettingsSaved } from "@/components/settings-signal";
import { SettingsRow, Toggle } from "@/components/settings/controls";
import { answerHeld, loadBackups, loadSyncState, disconnectSync, restoreBackup, runSyncRound, saveSyncSources, sendLeftOut } from "@/components/settings/sync-client";
import { PlacePage } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Card, SyncSetup } from "./sync-setup.tsx";
import { noteSyncStatus } from "./sync-signal.ts";
import { VersionPair, dayTime, factLine } from "./versions.tsx";

/** The Sync page (owner, 2026-12-26): the guided setup until it is finished, and afterwards how sync is doing, what waits
 *  for an answer, what stays on this device, and the backups. */
export function SyncPage() {
	const [status, setStatus] = useState<SyncStatus | null>(null);
	const [repo, setRepo] = useState<string | null>(null);
	const [sources, setSources] = useState(false);
	const [failed, setFailed] = useState(false);
	/** The guided setup is open. Decided once, when the page has loaded: finishing it must not make its last step vanish. */
	const [setup, setSetup] = useState<boolean | null>(null);
	const [toBackups, setToBackups] = useState(false);

	const show = useCallback((next: SyncStatus) => {
		setStatus(next);
		noteSyncStatus(next);
	}, []);
	const load = useCallback(async () => {
		const s = await loadSyncState();
		setFailed(!s.status);
		if (s.repo !== null) setRepo(s.repo);
		setSources(s.sources);
		if (s.status) {
			show(s.status);
			setSetup((was) => was ?? (!s.status!.configured || s.status!.setupNeeded));
		}
	}, [show]);
	useEffect(() => void load(), [load]);
	useEffect(() => {
		if (!status?.running) return;
		const id = setInterval(() => void load(), 2000);
		return () => clearInterval(id);
	}, [status?.running, load]);

	const ready = status !== null && setup !== null;
	return (
		<PlacePage title={setup ? "Set up sync" : "Sync"} testid="sync-page">
			{!ready && <p role="status" className="text-sm text-muted-foreground">{failed ? "Could not load the sync status." : "Loading…"}</p>}
			{ready && setup && (
				<SyncSetup
					savedRepo={repo ?? ""}
					sources={sources}
					hasToken={status.hasToken}
					onCancel={status.configured && !status.setupNeeded ? () => setSetup(false) : undefined}
					onDone={(next, open) => {
						if (next) show(next);
						setToBackups(open === "backups");
						setSetup(false);
						void load();
					}}
				/>
			)}
			{ready && !setup && <Overview status={status} repo={repo ?? ""} sources={sources} toBackups={toBackups} onStatus={show} onReload={load} onSetup={() => setSetup(true)} />}
		</PlacePage>
	);
}

function Overview({ status, repo, sources, toBackups, onStatus, onReload, onSetup }: {
	status: SyncStatus;
	repo: string;
	sources: boolean;
	toBackups: boolean;
	onStatus: (s: SyncStatus) => void;
	onReload: () => Promise<void>;
	onSetup: () => void;
}) {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [backups, setBackups] = useState<SyncBackup[] | null>(null);
	const loadList = useCallback(async () => setBackups(await loadBackups()), []);
	useEffect(() => void loadList(), [loadList]);
	const list = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (toBackups && backups) list.current?.scrollIntoView?.({ block: "start" });
	}, [toBackups, backups]);

	/** One action at a time; each ends with the new status, or an error line. */
	async function act(request: () => Promise<{ status: SyncStatus | null; error: string | null }>): Promise<void> {
		setBusy(true);
		setError(null);
		try {
			const r = await request();
			if (r.status) onStatus(r.status);
			else await onReload();
			setError(r.error);
			await loadList();
		} finally {
			setBusy(false);
		}
	}
	const setting = async (request: () => Promise<string | null>, signal: "sync" | "keys"): Promise<{ status: null; error: string | null }> => {
		const failed = await request();
		if (!failed) notifySettingsSaved(signal);
		return { status: null, error: failed };
	};
	const locked = busy || status.running;

	return (
		<div className="flex flex-col gap-4">
			{error && <p role="alert" data-testid="sync-error" className="rounded-xl bg-error-container p-3 text-sm text-on-error-container">{error}</p>}

			{status.held.length > 0 && (
				<section className="flex flex-col gap-3" data-testid="sync-held">
					<h2 className="font-title text-xl">Waiting for your answer</h2>
					{status.held.map((h) => <Held key={`${h.key}:${h.stamp}`} item={h} busy={locked} onAnswer={(side) => void act(() => answerHeld(h.key, side, h.stamp))} />)}
				</section>
			)}

			<Card>
				<p role="status" data-testid="sync-status" className={status.error || !status.configured ? "text-sm text-error" : "text-sm"}>{syncStatusLine(status)}</p>
				{syncNotes(status).map((line) => <p key={line} className="text-sm leading-relaxed text-muted-foreground">{line}</p>)}
				<div className="flex flex-wrap gap-2">
					<Button type="button" size="sm" data-testid="sync-run" disabled={locked || !status.configured || status.setupNeeded} onClick={() => void act(runSyncRound)}>Sync now</Button>
					<Button type="button" size="sm" variant="outline" data-testid="sync-setup-open" disabled={locked} onClick={onSetup}>{status.configured && !status.setupNeeded ? "Compare and set up again" : "Set up sync"}</Button>
				</div>
			</Card>

			{status.leftOut.length > 0 && (
				<Card testid="sync-left-out">
					<h2 className="text-base font-semibold">Only on this device</h2>
					<p className="text-sm text-muted-foreground">You left these out of the sync.</p>
					<ul className="flex flex-col divide-y divide-border/50">
						{status.leftOut.map((i) => (
							<li key={i.key} className="flex items-center justify-between gap-4 py-2">
								<span className="min-w-0 text-sm font-medium">{i.title}</span>
								<Button type="button" size="sm" variant="secondary" disabled={locked} onClick={() => void act(async () => sendLeftOut(i.key))}>Send to repo</Button>
							</li>
						))}
					</ul>
				</Card>
			)}

			<Card>
				<h2 className="text-base font-semibold">Connection</h2>
				<SettingsRow label="Repo" testid="sync-repo-row"><span className="min-w-0 truncate font-mono text-sm">{repo || "None"}</span></SettingsRow>
				<SettingsRow label="Token" hint={status.hasToken ? "Saved on this device. Removing it stops the sync here and deletes nothing." : "Not saved"} testid="sync-token-row">
					{status.hasToken && <Button type="button" size="sm" variant="secondary" data-testid="sync-token-remove" disabled={locked} onClick={() => void act(() => setting(disconnectSync, "keys"))}>Remove</Button>}
				</SettingsRow>
				<SettingsRow label="Sync source files" hint="Also sync the original slides, PDFs and notes. Off, only their text travels and the originals stay on the device that added them." testid="sync-sources-row">
					<Toggle label="Sync source files" checked={sources} disabled={locked} onChange={(on) => void act(() => setting(() => saveSyncSources(repo, on), "sync"))} />
				</SettingsRow>
			</Card>

			<div ref={list} className="scroll-mt-4">
				<Card testid="sync-backups">
					<h2 className="text-base font-semibold">Backups</h2>
					<p className="text-sm text-muted-foreground">Courses and sessions that sync replaced or removed on this device or in the repo. Restoring one also puts it on your other devices.</p>
					{backups === null ? <p className="text-sm text-muted-foreground">Loading…</p> : backups.length === 0 ? <p className="text-sm text-muted-foreground">Nothing has been replaced yet.</p> : (
						<ul className="flex flex-col divide-y divide-border/50">
							{backups.map((b) => <Backup key={b.id} backup={b} busy={locked} onRestore={() => void act(() => restoreBackup(b.id))} />)}
						</ul>
					)}
				</Card>
			</div>
		</div>
	);
}

/** What the button does, for the picked side. A side without the item means deleting it. */
function answerLabel(h: HeldItem, side: SyncSide): string {
	const both = h.device !== null && h.repo !== null;
	if (both) return side === "device" ? "Use this device's version everywhere" : "Use the repo's version here";
	return h[side] === null ? "Delete it in both places" : "Keep it in both places";
}

function Held({ item, busy, onAnswer }: { item: HeldItem; busy: boolean; onAnswer: (side: SyncSide) => void }) {
	const [side, setSide] = useState<SyncSide | null>(null);
	return (
		<Card testid="sync-held-item">
			<h3 className="text-base font-semibold">{item.title}</h3>
			<p className="text-sm text-muted-foreground">{item.reason} Nothing has been changed. The version you don&apos;t choose goes to Backups.</p>
			<VersionPair kind={item.kind} title={item.title} device={item.device} repo={item.repo} recommended={item.recommended} value={side} onChange={setSide} disabled={busy} />
			<div className="flex justify-end">
				<Button type="button" size="sm" data-testid="sync-answer" variant={side && item[side] === null ? "destructive" : "default"} disabled={busy || !side} onClick={() => side && onAnswer(side)}>
					{side ? answerLabel(item, side) : "Choose a version"}
				</Button>
			</div>
		</Card>
	);
}

function Backup({ backup: b, busy, onRestore }: { backup: SyncBackup; busy: boolean; onRestore: () => void }) {
	const [asking, setAsking] = useState(false);
	return (
		<li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5" data-testid="sync-backup">
			<span className="min-w-0 flex-1 basis-48 text-sm">
				<span className="font-medium">{b.facts.title}</span>
				<span className="block text-muted-foreground">{b.kind === "course" ? "Course" : "Session"}, {factLine(b.kind, b.facts)}. Replaced {dayTime(b.at)}.</span>
				{asking && <span role="status" className="mt-1 block">{b.present ? "This replaces the version you have now, which then goes to Backups." : "This puts it back on this device and in the repo."}</span>}
			</span>
			{asking ? (
				<span className="flex gap-2">
					<Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setAsking(false)}>Cancel</Button>
					<Button type="button" size="sm" data-testid="sync-restore-run" disabled={busy} onClick={() => { setAsking(false); onRestore(); }}>Restore it</Button>
				</span>
			) : (
				<Button type="button" size="sm" variant="secondary" data-testid="sync-restore" disabled={busy} onClick={() => setAsking(true)}>Restore</Button>
			)}
		</li>
	);
}
