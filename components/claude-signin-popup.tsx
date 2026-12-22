"use client";

/**
 * "Claude sign-in expired" (owner, 2026-11-29), Android app only. The Claude CLI in the app's guest can lose its login (its
 * tokens are wiped when a refresh is refused) while the server keeps running, and then every turn fails with "not signed in".
 *
 *   When   a failed turn with "not signed in" (TurnErrorText) opens it at once. Before that, the shell checks `claude auth status`
 *          when the page loads (`login probe`) and whenever the app comes back to the front, and answers `login expired`.
 *   Sign in again  `login start`: the shell shows its own sign-in screen over the page; after a sign-in it answers `login done`,
 *          and the kept CLI processes (they hold the old login) are ended (DELETE /api/claude-code/processes).
 *   Later  closes; the next failed turn or return to the app asks again.
 *
 * An older shell does not know these lines (no `login ready` answer): a failed turn then shows the same popup with the way that
 * works on every app version, closing and reopening the app. Renders nothing outside the Android shell (the PC keeps the plain error).
 */

import { useEffect, useState } from "react";
import { isCompanionTablet } from "@/components/companion-client";
import { HostDialog } from "@/components/host-dialog";

/** The lines of LoginWire.kt. */
export const LOGIN_LINES = { probe: "login probe", check: "login check", start: "login start", ready: "login ready", expired: "login expired", done: "login done" } as const;

/** Window event a failed "not signed in" turn sends (TurnErrorText). */
export const CLAUDE_SIGNED_OUT_EVENT = "lh:claude-signed-out";

/** The provider's message for a logged-out CLI (src/agent/claude-code/constants.ts, ClaudeCodeError.NotSignedIn). */
export const NOT_SIGNED_IN = "not signed in";

interface LoginBridge {
	postMessage(line: string): void;
	addEventListener(type: "message", listener: (event: MessageEvent) => void): void;
	removeEventListener(type: "message", listener: (event: MessageEvent) => void): void;
}

function loginBridge(): LoginBridge | null {
	if (typeof window === "undefined") return null;
	const b = (window as unknown as { lhAndroid?: Partial<LoginBridge> }).lhAndroid;
	return b && typeof b.postMessage === "function" && typeof b.addEventListener === "function" && typeof b.removeEventListener === "function" ? (b as LoginBridge) : null;
}

/** The popup's pure body. `canSignIn`: the shell answered `login ready`, so the button can open its sign-in screen. */
export function ClaudeSigninBody({ canSignIn, onSignIn, onLater }: { canSignIn: boolean; onSignIn: () => void; onLater: () => void }) {
	return (
		<div className="mx-4 w-full max-w-sm rounded-xl border bg-card p-5 shadow-lg" onClick={(e) => e.stopPropagation()} data-testid="claude-signin-popup">
			<h2 className="text-sm font-semibold text-card-foreground">Claude sign-in expired</h2>
			<p className="mt-1.5 text-xs text-muted-foreground">
				{canSignIn
					? "Claude Code is no longer signed in, so the tutor can't answer. Sign in again to continue."
					: "Claude Code is no longer signed in, so the tutor can't answer. Close Learning Harness fully and reopen it to sign in."}
			</p>
			<div className="mt-4 flex justify-end gap-2">
				<button
					type="button"
					data-testid="claude-signin-later"
					onClick={onLater}
					className="rounded-sm px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
				>
					{canSignIn ? "Later" : "OK"}
				</button>
				{canSignIn && (
					<button
						type="button"
						data-testid="claude-signin-start"
						onClick={onSignIn}
						className="rounded-sm bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/85"
					>
						Sign in again
					</button>
				)}
			</div>
		</div>
	);
}

export default function ClaudeSigninPopup() {
	const [open, setOpen] = useState(false);
	const [ready, setReady] = useState(false);
	useEffect(() => {
		const bridge = loginBridge();
		if (!bridge || isCompanionTablet()) return; // on a connected tablet the tutor runs on the computer
		const onMessage = (event: MessageEvent) => {
			if (event.data === LOGIN_LINES.ready) {
				setReady(true);
			} else if (event.data === LOGIN_LINES.expired) {
				setOpen(true);
			} else if (event.data === LOGIN_LINES.done) {
				setOpen(false);
				void fetch("/api/claude-code/processes", { method: "DELETE" }).catch(() => undefined);
			}
		};
		// a failed turn with "not signed in": the popup at once (on an older shell, with its close-and-reopen text)
		const onSignedOut = () => setOpen(true);
		bridge.addEventListener("message", onMessage);
		window.addEventListener(CLAUDE_SIGNED_OUT_EVENT, onSignedOut);
		bridge.postMessage(LOGIN_LINES.probe);
		return () => {
			bridge.removeEventListener("message", onMessage);
			window.removeEventListener(CLAUDE_SIGNED_OUT_EVENT, onSignedOut);
		};
	}, []);

	const close = () => setOpen(false);
	return (
		<HostDialog
			open={open}
			aria-label="Claude sign-in expired"
			onClose={() => { close(); return "closed"; }}
			frame={<ClaudeSigninBody canSignIn={ready} onLater={close} onSignIn={() => { close(); loginBridge()?.postMessage(LOGIN_LINES.start); }} />}
			backdropProps={{ className: "fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm", "data-testid": "claude-signin-dialog" }}
		>
			{null}
		</HostDialog>
	);
}
