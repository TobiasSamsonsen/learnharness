import type { SyncStatus } from "@/src/core";

/** The Sync page knows the newest status first; the notice beside the app listens, so an answered question leaves at once. */
const EVENT = "lh:sync-status";

export function noteSyncStatus(status: SyncStatus): void {
	window.dispatchEvent(new CustomEvent<SyncStatus>(EVENT, { detail: status }));
}

export function onSyncStatus(cb: (status: SyncStatus) => void): () => void {
	const listen = (e: Event) => cb((e as CustomEvent<SyncStatus>).detail);
	window.addEventListener(EVENT, listen);
	return () => window.removeEventListener(EVENT, listen);
}
