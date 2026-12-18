"use client";

import { useEffect, useState } from "react";
import { CLAUDE_SIGNED_OUT_EVENT, NOT_SIGNED_IN } from "@/components/claude-signin-popup";
import type { ChatSettings, FallbackTarget } from "@/src/core";
import { turnErrorDisplay } from "@/src/core";

/**
 * The chat banner's text for a failed turn (owner, 2026-11-13). A provider failure used to show as its raw JSON; a
 * recognised cause (out of credit, quota, a rejected key, the provider down, a timeout) reads as a phrase, with the
 * provider's own words one click away. Anything else is shown as before.
 */
export function TurnErrorText({ message }: { message: string }) {
	const { phrase, detail } = turnErrorDisplay(message);
	// a logged-out Claude CLI: the Android app's sign-in popup (components/claude-signin-popup.tsx) takes it from here
	useEffect(() => {
		if (message === NOT_SIGNED_IN) window.dispatchEvent(new Event(CLAUDE_SIGNED_OUT_EVENT));
	}, [message]);
	if (!phrase) return <span>Something went wrong: {message}</span>;
	return (
		<span data-testid="turn-error-text">
			Something went wrong: the model provider reports {phrase}.
			<details className="mt-1 text-xs text-muted-foreground">
				<summary className="cursor-pointer">Details</summary>
				<span className="[overflow-wrap:anywhere]">{detail}</span>
			</details>
		</span>
	);
}

/** "Retry on <model>": moves this session to the fallback model (the rest of its settings kept), then retries. Never
 *  automatic (src/core/turn-fallback.ts). */
export function RetryOnFallback({ chatId, target, onSwitched }: { chatId: string; target: FallbackTarget; onSwitched: (model: string) => void }) {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const press = async () => {
		if (busy) return;
		setBusy(true);
		setError(null);
		try {
			const view = (await (await fetch(`/api/chats/${encodeURIComponent(chatId)}`, { cache: "no-store" })).json()) as { settings?: ChatSettings };
			const next: ChatSettings = { ...(view.settings ?? {}), model: { provider: target.provider, id: target.id } };
			const res = await fetch(`/api/chats/${encodeURIComponent(chatId)}/settings`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next) });
			if (!res.ok) {
				setError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `rejected (${res.status})`);
				return;
			}
			onSwitched(`${target.provider}:${target.id}`);
		} catch {
			setError("Could not reach the server — try again.");
		} finally {
			setBusy(false);
		}
	};
	return (
		<>
			<button type="button" data-testid="retry-on-fallback" disabled={busy} onClick={() => void press()} className="lh-press m3-button m3-label m3-target min-w-0 max-w-full truncate border border-border bg-transparent px-4 text-foreground hover:bg-accent disabled:opacity-40">
				Retry on {target.id}
			</button>
			{error && <span role="alert" className="text-xs text-destructive">{error}</span>}
		</>
	);
}
