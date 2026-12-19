"use client";

import { PACES, type Pace } from "@/src/core";

/** The three pace choices as a radio group (shared by the setup panel and the course Learn dialog). */
export function PaceRadios({ pace, onPace }: { pace: Pace | null; onPace: (pace: Pace) => void }) {
	const selected = PACES.find((p) => p.id === pace) ?? null;
	return (
		<div role="radiogroup" aria-label="Pace" className="flex flex-col gap-1.5">
			<div className="grid grid-cols-3 gap-1 rounded-xl border border-border/50 bg-background/60 p-1 sm:flex sm:flex-col sm:gap-1 sm:rounded-none sm:border-0 sm:bg-transparent sm:p-0">
				{PACES.map((p) => (
					<button
						key={p.id}
						type="button"
						role="radio"
						aria-checked={p.id === pace}
						data-testid={`setup-pace-${p.id}`}
						onClick={() => onPace(p.id)}
						className={`m3-target flex min-h-9 items-center justify-center rounded-lg border px-2 py-1.5 text-center transition-colors sm:min-h-0 sm:items-start sm:justify-between sm:gap-2 sm:px-3 sm:py-2 sm:text-left sm:hover:bg-muted ${
							p.id === pace
								? "border-border/60 bg-muted text-foreground shadow-xs sm:border-foreground/40 sm:bg-muted/60 sm:shadow-none"
								: "border-transparent text-muted-foreground hover:text-foreground"
						}`}
					>
						<span className="flex flex-col">
							<span className="text-xs font-medium sm:text-sm sm:font-normal">{p.label}</span>
							<span className="hidden text-xs text-muted-foreground/80 sm:inline">{p.blurb}</span>
						</span>
						{p.id === pace && <span aria-hidden className="hidden sm:inline">✓</span>}
					</button>
				))}
			</div>
			{selected && (
				<p className="px-0.5 font-prose text-xs text-muted-foreground sm:hidden">{selected.blurb}</p>
			)}
		</div>
	);
}

/**
 * The new-session screen's centered setup panel (fork addition, 2026-11-01):
 * how fast to go. The pace pick is also the default for new sessions (the
 * draft's language pill works the same way).
 * Presentational: NewSession owns the state and the default's save.
 */
export function SessionSetup({
	pace,
	onPace,
}: {
	pace: Pace;
	onPace: (pace: Pace) => void;
}) {
	return (
		<section data-testid="session-setup" aria-label="Session setup" className="flex w-full max-w-md flex-col gap-2.5 rounded-2xl border bg-card p-3.5 text-left shadow-lg sm:gap-3 sm:p-4">
			<div className="flex flex-col gap-1.5">
				<h4 className="text-xs font-medium text-muted-foreground">How fast do you want to go?</h4>
				<PaceRadios pace={pace} onPace={onPace} />
			</div>
			<p className="hidden text-[11px] text-muted-foreground/70 sm:block">
				Your pace is the default for new sessions.
			</p>
		</section>
	);
}
