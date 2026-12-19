"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { PACES, paceInfo, resolvePace, type ChatSettings, type Pace } from "@/src/core";
import { MenuShell } from "@/components/menu-shell";
import { usePopoverDismiss } from "./popover-dismiss.ts";
import { Hint } from "@/components/ui/hint";
import { CONTROL_CLASS, ROW_LABEL_CLASS, type ControlVariant } from "@/components/control-variant";
import { notifySettingsSaved, useSettingsSaved } from "@/components/settings-signal";

/**
 * The pace pill (fork addition, 2026-11-01) — the language pill's sibling on
 * the composer's edge, for a RUNNING session only (the new-session screen has
 * its own setup panel):
 *
 *   a pick rewrites the session's record (replace-whole, so the model and
 *   language fields ride along) and takes effect from the next turn.
 *
 * Practice sessions are not paced, so the pill hides.
 */
type SessionView = { settings?: ChatSettings; kind?: string };

export function PaceControl({ chatId, variant = "edge" }: { chatId: string; variant?: ControlVariant }) {
	const [view, setView] = useState<SessionView | undefined>(undefined);
	const [open, setOpen] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const containerRef = useRef<HTMLDivElement>(null);

	const read = useCallback(() => {
		fetch(`/api/chats/${chatId}`)
			.then((r) => r.json() as Promise<SessionView>)
			.then((b) => {
				setView({ settings: b.settings ?? {}, kind: b.kind });
			})
			.catch(() => {});
	}, [chatId]);
	useEffect(read, [read]);
	useSettingsSaved((section) => {
		if (section === "lesson" || section === "models") read();
	});

	// Outside pointerdown, Esc and the Android back close it through the shared popup layer (interaction-layers.tsx).
	usePopoverDismiss(containerRef, open, () => setOpen(false));

	if (view?.kind === "practice") return null;
	const current = resolvePace(view?.settings);

	const save = async (next: ChatSettings): Promise<boolean> => {
		setError(null);
		try {
			const res = await fetch(`/api/chats/${chatId}/settings`, {
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(next),
			});
			if (!res.ok) {
				const body = (await res.json().catch(() => ({}))) as { error?: string };
				setError(body.error ?? `pace rejected (${res.status})`);
				return false;
			}
			setView({ ...view, settings: next });
			notifySettingsSaved("lesson");
			return true;
		} catch {
			setError("Could not reach the server — try again.");
			return false;
		}
	};

	const pick = async (pace: Pace) => {
		if (await save({ ...view?.settings, pace })) setOpen(false);
	};

	return (
		<div ref={containerRef} className="relative flex items-center" data-testid="pace-control">
			<Hint label="Pace — how fast to move through the material" side="bottom">
				<button
					type="button"
					data-testid="stats-pace"
					aria-label={`Pace: ${paceInfo(current).label}`}
					aria-expanded={open}
					onClick={() => {
						setOpen((o) => !o);
						setError(null);
					}}
					className={CONTROL_CLASS[variant]}
				>
					{variant === "row" && <span className={ROW_LABEL_CLASS}>Pace</span>}
					<span className="text-card-foreground">{paceInfo(current).short}</span>
					<span aria-hidden className="text-xs text-muted-foreground">▾</span>
				</button>
			</Hint>
			{open && (
				<MenuShell
					anchorRef={containerRef}
					testid="pace-menu"
					preferredSide="up"
					menuClass="flex w-72 flex-col gap-0.5 rounded-xl border bg-card p-2 text-xs shadow-xl"
				>
					{error && <div className="mb-1.5 text-destructive">{error}</div>}
					{PACES.map((p) => (
						<button
							key={p.id}
							type="button"
							data-testid={`pace-option-${p.id}`}
							onClick={() => void pick(p.id)}
							className={`flex items-start justify-between gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-muted ${
								p.id === current ? "text-foreground" : "text-muted-foreground"
							}`}
						>
							<span className="flex flex-col">
								<span>{p.label}</span>
								<span className="text-[11px] text-muted-foreground/70">{p.blurb}</span>
							</span>
							{p.id === current && <span aria-hidden>✓</span>}
						</button>
					))}
					<div className="px-2 pt-1 text-[11px] text-muted-foreground/70">This lesson only — takes effect on the next turn</div>
				</MenuShell>
			)}
		</div>
	);
}
