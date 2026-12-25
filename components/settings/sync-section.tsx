"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { syncStatusLine, type SyncStatus } from "@/src/core";
import { Button } from "@/components/ui/button";
import { SettingsRow } from "./controls";
import { hasAndroidCompanionBridge } from "@/components/companion-client";
import { useCompanion } from "@/components/companion-provider";
import { loadSyncState } from "./sync-client.ts";

/**
 * Settings → Sync: how GitHub sync is doing, and the way to its own page
 * (owner, 2026-12-26: components/sync/sync-page.tsx), where it is set up,
 * questions are answered and backups are restored. The tablet connection is
 * here too.
 */
export function SyncSection({ onLeave }: { onLeave?: () => void }) {
	const [status, setStatus] = useState<SyncStatus | null>(null);
	const [error, setError] = useState(false);
	const companion = useCompanion();
	/** The Android app connects to a computer; everything else lets a tablet in. */
	const [inApp, setInApp] = useState(false);
	useEffect(() => setInApp(hasAndroidCompanionBridge()), []);
	useEffect(() => {
		void loadSyncState().then((s) => {
			setStatus(s.status);
			setError(!s.status);
		});
	}, []);
	const ready = status?.configured === true && !status.setupNeeded;

	return (
		<div className="flex flex-col gap-3" data-testid="sync-section">
			<p className="text-xs leading-relaxed text-muted-foreground">Keeps your courses, sessions, sketches and knowledge graph the same on all your devices, through a private GitHub repo.</p>
			<p role="status" data-testid="sync-status" className={`text-sm ${status?.error ? "text-error" : ""}`}>{error ? "Could not load the sync status." : syncStatusLine(status)}</p>
			<div>
				<Button asChild size="sm"><Link href="/sync" onClick={onLeave} data-testid="sync-open">{ready ? "Open sync" : "Set up sync"}</Link></Button>
			</div>
			<div className="border-t border-border/50 pt-3">
				{companion.tablet ? (
					<SettingsRow label="Connected to your computer" hint={companion.status?.hostName ?? "These are the computer's settings."} testid="companion-row">
						<Button type="button" variant="secondary" size="sm" onClick={companion.disconnect}>Disconnect</Button>
					</SettingsRow>
				) : (
					<SettingsRow
						label={inApp ? "Connect to your computer" : "Connect a tablet"}
						hint={companion.hasTablet ? "A tablet is connected." : companion.status?.active ? "Pairing is on. Scan the code with the tablet, or type the PIN there." : "Type on the computer and draw on the tablet, on the same problem."}
						testid="companion-row"
					>
						<Button type="button" variant="secondary" size="sm" data-testid="companion-open" onClick={companion.openPairing}>{companion.status?.active ? "Manage" : "Connect"}</Button>
					</SettingsRow>
				)}
			</div>
		</div>
	);
}
