"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCwIcon, Undo2Icon } from "lucide-react";
import { syncStatusLine, type HeldItem, type SyncBackup, type SyncSide, type SyncStatus } from "@/src/core";
import { notifySettingsSaved } from "@/components/settings-signal";
import { SettingsRow, Toggle } from "@/components/settings/controls";
import { answerHeld, disconnectSync, loadBackups, loadSyncState, restoreBackup, runSyncRound, saveSyncSources, sendLeftOut } from "@/components/settings/sync-client";
import { PlacePage } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { SyncPicture, ToBackups, type Line } from "./picture.tsx";
import { Fold, SyncSetup, kindIcon } from "./sync-setup.tsx";
import { noteSyncStatus } from "./sync-signal.ts";
import { VersionPair, day, sizeOf } from "./versions.tsx";

/** The Sync page (owner, 2026-12-26): the guided setup until it is finished, and afterwards the same picture with how sync
 *  is doing, what waits for an answer, and the backups. */
export function SyncPage() {
	const [status, setStatus] = useState<SyncStatus | null>(null);
	const [repo, setRepo] = useState<string | null>(null);
	const [sources, setSources] = useState(false);
	const [failed, setFailed] = useState(false);
	/** The guided setup is open. Decided once, when the page has loaded: finishing it must not make its last step vanish. */
	const [setup, setSetup] = useState<boolean | null>(null);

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
		<PlacePage title="Sync" testid="sync-page">
			{!ready && <p role="status" className="text-center text-sm text-muted-foreground">{failed ? "Could not load the sync status." : "Loading…"}</p>}
			{ready && setup && (
				<SyncSetup
					savedRepo={repo ?? ""}
					sources={sources}
					hasToken={status.hasToken}
					onCancel={status.configured && !status.setupNeeded ? () => setSetup(false) : undefined}
					onDone={(next) => {
						if (next) show(next);
						setSetup(false);
						void load();
					}}
				/>
			)}
			{ready && !setup && <Overview status={status} repo={repo ?? ""} sources={sources} onStatus={show} onReload={load} onSetup={() => setSetup(true)} />}
		</PlacePage>
	);
}

/** How many backups show before "All". */
const FEW = 4;

function Overview({ status, repo, sources, onStatus, onReload, onSetup }: {
	status: SyncStatus;
	repo: string;
	sources: boolean;
	onStatus: (s: SyncStatus) => void;
	onReload: () => Promise<void>;
	onSetup: () => void;
}) {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [backups, setBackups] = useState<SyncBackup[]>([]);
	const [all, setAll] = useState(false);
	const loadList = useCallback(async () => setBackups(await loadBackups()), []);
	useEffect(() => void loadList(), [loadList]);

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
	const on = status.configured && !status.setupNeeded;
	const line: Line = !on ? "off" : locked ? "both" : status.error ? "error" : status.held.length > 0 ? "ask" : "ok";
	const time = status.lastOkAt && new Date(status.lastOkAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
	const says = !on || status.error || !time ? syncStatusLine(status) : locked ? "Syncing…" : status.held.length > 0 ? `${status.held.length} to answer` : `In sync · ${time}`;

	return (
		<div className="mx-auto flex max-w-xl flex-col gap-8">
			{error && <p role="alert" data-testid="sync-error" className="rounded-2xl bg-error-container p-3 text-center text-sm text-on-error-container">{error}</p>}

			<section className="flex flex-col items-center gap-4">
				<SyncPicture line={line} repo={repo} />
				<p role="status" data-testid="sync-status" className={status.error ? "text-center text-sm text-error" : "text-center text-lg font-semibold"}>{says}</p>
				{on ? <Button type="button" data-testid="sync-run" disabled={locked} onClick={() => void act(runSyncRound)}><RefreshCwIcon aria-hidden /> Sync now</Button> : <Button type="button" size="lg" data-testid="sync-setup-open" onClick={onSetup}>Set up</Button>}
			</section>

			{status.held.length > 0 && (
				<section className="flex flex-col gap-8" data-testid="sync-held">
					{status.held.map((h) => <Held key={`${h.key}:${h.stamp}`} item={h} busy={locked} onAnswer={(side) => void act(() => answerHeld(h.key, side, h.stamp))} />)}
				</section>
			)}

			{status.leftOut.length > 0 && (
				<List title="Only on this device" testid="sync-left-out">
					{status.leftOut.map((i) => (
						<Row key={i.key} kind={i.kind} title={i.title}>
							<Button type="button" size="sm" variant="secondary" disabled={locked} onClick={() => void act(() => sendLeftOut(i.key))}>Send</Button>
						</Row>
					))}
				</List>
			)}

			{backups.length > 0 && (
				<List title="Backups" testid="sync-backups">
					{(all ? backups : backups.slice(0, FEW)).map((b) => <Backup key={b.id} backup={b} busy={locked} onRestore={() => void act(() => restoreBackup(b.id))} />)}
					{!all && backups.length > FEW && <li className="flex justify-center"><Button type="button" size="sm" variant="ghost" onClick={() => setAll(true)}>All {backups.length}</Button></li>}
				</List>
			)}

			{on && (
				<Fold label="Options" testid="sync-options">
					<div className="flex flex-col gap-3">
						<SettingsRow label="Also sync original files" hint="Slides and PDFs, not only their text" testid="sync-sources-row">
							<Toggle label="Also sync original files" checked={sources} disabled={locked} onChange={(next) => void act(() => setting(() => saveSyncSources(repo, next), "sync"))} />
						</SettingsRow>
						<SettingsRow label="Set up again" hint="Compare both sides" testid="sync-again-row">
							<Button type="button" size="sm" variant="secondary" data-testid="sync-setup-open" disabled={locked} onClick={onSetup}>Compare</Button>
						</SettingsRow>
						<SettingsRow label="Disconnect" hint="Stops sync here. Deletes nothing." testid="sync-token-row">
							<Button type="button" size="sm" variant="secondary" data-testid="sync-token-remove" disabled={locked} onClick={() => void act(() => setting(disconnectSync, "keys"))}>Disconnect</Button>
						</SettingsRow>
					</div>
				</Fold>
			)}
		</div>
	);
}

function List({ title, testid, children }: { title: string; testid: string; children: React.ReactNode }) {
	return (
		<section data-testid={testid} className="flex flex-col gap-2.5">
			<h2 className="text-base font-semibold">{title}</h2>
			<ul className="flex flex-col gap-2">{children}</ul>
		</section>
	);
}

function Row({ kind, title, note, children }: { kind: SyncBackup["kind"]; title: string; note?: string; children: React.ReactNode }) {
	const Icon = kindIcon(kind);
	return (
		<li className="flex min-h-16 items-center gap-3 rounded-3xl bg-container-low py-2.5 pr-3 pl-4">
			<Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
			<span className="min-w-0 flex-1">
				<span className="line-clamp-2 text-sm font-semibold">{title}</span>
				{note && <span className="block text-xs text-muted-foreground">{note}</span>}
			</span>
			{children}
		</li>
	);
}

/** What the button does, for the picked side. A side without the item means deleting it. */
function answerLabel(h: HeldItem, side: SyncSide): string {
	if (h.device && h.repo) return side === "device" ? "Use this device's everywhere" : "Use the repo's";
	return h[side] === null ? "Delete in both places" : "Keep in both places";
}

function Held({ item, busy, onAnswer }: { item: HeldItem; busy: boolean; onAnswer: (side: SyncSide) => void }) {
	const [side, setSide] = useState<SyncSide | null>(null);
	const gone = item.device === null || item.repo === null;
	return (
		<div data-testid="sync-held-item" className="flex flex-col gap-6">
			<div className="text-center">
				<h2 className="font-title text-2xl leading-tight font-bold">{item.title}</h2>
				<p className="text-sm text-muted-foreground">{gone ? "Keep it or delete it?" : "Which one do you want?"}</p>
			</div>
			<VersionPair kind={item.kind} title={item.title} device={item.device} repo={item.repo} recommended={item.recommended} value={side} onChange={setSide} disabled={busy} />
			<Button type="button" size="lg" data-testid="sync-answer" variant={side && item[side] === null ? "destructive" : "default"} disabled={busy || !side} onClick={() => side && onAnswer(side)}>
				{side ? answerLabel(item, side) : "Pick one"}
			</Button>
			<ToBackups />
		</div>
	);
}

function Backup({ backup: b, busy, onRestore }: { backup: SyncBackup; busy: boolean; onRestore: () => void }) {
	const [asking, setAsking] = useState(false);
	return (
		<Row kind={b.kind} title={b.facts.title} note={asking ? (b.present ? "Swaps with the one you have now" : "Puts it back everywhere") : `${sizeOf(b.kind, b.facts)} · ${day(b.at)}`}>
			{asking ? (
				<span className="flex shrink-0 gap-1">
					<Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setAsking(false)}>No</Button>
					<Button type="button" size="sm" data-testid="sync-restore-run" disabled={busy} onClick={() => { setAsking(false); onRestore(); }}>Restore</Button>
				</span>
			) : (
				<Button type="button" size="sm" variant="secondary" data-testid="sync-restore" aria-label={`Restore ${b.facts.title}`} disabled={busy} onClick={() => setAsking(true)}><Undo2Icon aria-hidden /> Restore</Button>
			)}
		</Row>
	);
}
