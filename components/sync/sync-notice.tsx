"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { XIcon } from "lucide-react";
import type { HeldItem, SyncStatus } from "@/src/core";
import { Leave } from "@/components/motion/leave";
import { onSyncStatus } from "./sync-signal.ts";

/**
 * Sync held something back (owner, 2026-12-26): a small card beside the other
 * notices that leads to the Sync page, where the question is. Closing it hides
 * it until something else is held. Not shown on the Sync page itself.
 */

/** The background loop runs every five minutes; a minute is soon enough to hear of it. */
const POLL_MS = 60_000;

/** Which questions these are: a new one, or a new version of one, is news again. Pure. */
export const heldId = (held: readonly HeldItem[]): string => held.map((h) => `${h.key}:${h.stamp}`).sort().join(" ");

export function noticeText(held: readonly HeldItem[]): string {
	const first = held[0]?.title ?? "";
	return held.length === 1 ? `${first}: which version?` : `${first} and ${held.length - 1} more: which version?`;
}

export function SyncNotice() {
	const path = usePathname();
	const [held, setHeld] = useState<readonly HeldItem[]>([]);
	const [closed, setClosed] = useState("");
	useEffect(() => {
		const look = async () => {
			if (document.visibilityState === "hidden") return;
			try {
				const res = await fetch("/api/sync", { cache: "no-store" });
				if (res.ok) setHeld(((await res.json()) as SyncStatus).held);
			} catch {
				/* the next look */
			}
		};
		void look();
		const id = setInterval(() => void look(), POLL_MS);
		const off = onSyncStatus((s) => setHeld(s.held));
		return () => {
			clearInterval(id);
			off();
		};
	}, []);

	return (
		<Leave>{held.length > 0 && path !== "/sync" && closed !== heldId(held) && (
			<div data-motion="notice" className="max-w-full">
				<div data-testid="sync-notice" className="pointer-events-auto w-[min(22rem,calc(100vw-2rem))] rounded-lg border border-border bg-popover px-4 py-3 text-sm shadow-lg">
					<div className="flex items-start justify-between gap-3">
						<p><span className="block text-xs text-muted-foreground">Sync is waiting</span><span className="font-semibold">{noticeText(held)}</span></p>
						<button type="button" aria-label="Close" onClick={() => setClosed(heldId(held))} className="lh-hit shrink-0 text-muted-foreground transition-colors hover:text-foreground">
							<XIcon className="size-4" />
						</button>
					</div>
					<Link href="/sync" data-testid="sync-notice-open" className="lh-press mt-2.5 inline-flex h-9 items-center rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground">Choose</Link>
				</div>
			</div>
		)}</Leave>
	);
}
