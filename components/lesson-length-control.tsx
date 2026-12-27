"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { LESSON_LENGTHS, lessonLengthLabel, sessionLessonMinutes, type ChatSettings } from "@/src/core";
import { MenuShell } from "@/components/menu-shell";
import { usePopoverDismiss } from "./popover-dismiss.ts";
import { Hint } from "@/components/ui/hint";
import { CONTROL_CLASS, ROW_LABEL_CLASS, type ControlVariant } from "@/components/control-variant";
import { notifySettingsSaved, useSettingsSaved } from "@/components/settings-signal";

/**
 * The lesson length pill (2026-12-27; the pace pill before) — the language pill's sibling on
 * the composer's edge, for a RUNNING session only (the new-session screen has
 * its own setup panel):
 *
 *   a pick rewrites the session's record (replace-whole, so the model and
 *   language fields ride along) and takes effect from the next turn.
 *
 * Practice sessions are sized by difficulty, so the pill hides.
 */
type SessionView = { settings?: ChatSettings; kind?: string };

export function LessonLengthControl({ chatId, variant = "edge" }: { chatId: string; variant?: ControlVariant }) {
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
	const current = sessionLessonMinutes(view?.settings);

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
				setError(body.error ?? `lesson length rejected (${res.status})`);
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

	const pick = async (lessonMinutes: number) => {
		if (await save({ ...view?.settings, lessonMinutes })) setOpen(false);
	};

	return (
		<div ref={containerRef} className="relative flex items-center" data-testid="lesson-length-control">
			<Hint label="Lesson length — what the tutor plans for" side="bottom">
				<button
					type="button"
					data-testid="stats-lesson-length"
					aria-label={`Lesson length: ${lessonLengthLabel(current)}`}
					aria-expanded={open}
					onClick={() => {
						setOpen((o) => !o);
						setError(null);
					}}
					className={CONTROL_CLASS[variant]}
				>
					{variant === "row" && <span className={ROW_LABEL_CLASS}>Lesson length</span>}
					<span className="text-card-foreground">{lessonLengthLabel(current)}</span>
					<span aria-hidden className="text-xs text-muted-foreground">▾</span>
				</button>
			</Hint>
			{open && (
				<MenuShell
					anchorRef={containerRef}
					testid="lesson-length-menu"
					preferredSide="up"
					menuClass="flex w-72 flex-col gap-0.5 rounded-xl border bg-card p-2 text-xs shadow-xl"
				>
					{error && <div className="mb-1.5 text-destructive">{error}</div>}
					{LESSON_LENGTHS.map((l) => (
						<button
							key={l.minutes}
							type="button"
							data-testid={`lesson-length-option-${l.minutes}`}
							onClick={() => void pick(l.minutes)}
							className={`flex items-start justify-between gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-muted ${
								l.minutes === current ? "text-foreground" : "text-muted-foreground"
							}`}
						>
							<span className="flex flex-col">
								<span>{l.label}</span>
								<span className="text-xs text-muted-foreground">{l.blurb}</span>
							</span>
							{l.minutes === current && <span aria-hidden>✓</span>}
						</button>
					))}
					<div className="px-2 pt-1 text-xs text-muted-foreground">This lesson only, from the next turn. It always goes on to its final problem.</div>
				</MenuShell>
			)}
		</div>
	);
}
