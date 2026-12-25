"use client";

import { useEffect, useState, type ReactNode } from "react";
import { CLAUDE_SIGNED_OUT_EVENT, NOT_SIGNED_IN } from "@/components/claude-signin-popup";
import type { ChatSettings, FallbackTarget } from "@/src/core";
import { PLAN_LIMIT_REASON, turnErrorDisplay } from "@/src/core";

/**
 * The chat banner's text for a failed turn (owner, 2026-11-13). A provider failure used to show as its raw JSON; a
 * recognised cause (out of credit, quota, a rejected key, the provider down, a timeout) reads as a phrase, with the
 * provider's own words one click away. Anything else is shown as before.
 */
export function TurnErrorText({ message }: { message: string }) {
	const { phrase, detail, resets } = turnErrorDisplay(message);
	// a logged-out Claude CLI: the Android app's sign-in popup (components/claude-signin-popup.tsx) takes it from here
	useEffect(() => {
		if (message === NOT_SIGNED_IN) window.dispatchEvent(new Event(CLAUDE_SIGNED_OUT_EVENT));
	}, [message]);
	const said = phrase ? null : providerMessage(message);
	if (!phrase && said === null) return <span>Something went wrong: {message}</span>;
	return (
		<span data-testid="turn-error-text">
			{phrase === PLAN_LIMIT_REASON
				? `Your model plan’s limit is used up${resets ? `. It resets ${resets}` : " for now"}. Your work is kept: press Retry then, or go on with another model.`
				: phrase ? `Something went wrong: the model provider reports ${phrase}.` : `Something went wrong: ${said}`}
			<details className="mt-1 text-xs opacity-80">
				<summary className="cursor-pointer">Details</summary>
				<span className="[overflow-wrap:anywhere]">{detail}</span>
			</details>
		</span>
	);
}

/** The sentence inside a provider's JSON error ("400 {"error":{"message":"…"}}"), or null when there is none. Pure. */
export function providerMessage(message: string): string | null {
	const start = message.indexOf("{");
	const end = message.lastIndexOf("}");
	if (start < 0 || end <= start) return null;
	try {
		const body = JSON.parse(message.slice(start, end + 1)) as { message?: unknown; error?: { message?: unknown } | string } | null;
		const text = typeof body?.error === "string" ? body.error : (body?.error?.message ?? body?.message);
		return typeof text === "string" && text.trim() !== "" ? text.trim() : null;
	} catch {
		return null;
	}
}

/** A failed turn: what went wrong and Retry. `children` is the other way out (another model). */
export function TurnFailure({ message, onRetry, children }: { message: string; onRetry?: () => void; children?: ReactNode }) {
	return (
		<div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
			<div className="min-w-40 flex-1 [overflow-wrap:anywhere]"><TurnErrorText message={message} /></div>
			{onRetry && (
				<span className="flex shrink-0 flex-wrap items-center gap-2">
					<button type="button" data-testid="retry-failed-turn" onClick={onRetry} className="lh-press m3-button m3-label m3-target border border-current/30 bg-transparent px-4 text-current hover:bg-current/10">
						Retry
					</button>
					{children}
				</span>
			)}
		</div>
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
