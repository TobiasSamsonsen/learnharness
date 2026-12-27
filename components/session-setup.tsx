"use client";

import { LESSON_LENGTHS, lessonLengthLabel } from "@/src/core";

/** The lengths as <option>s, with the current one added when it is not on the list (a lesson started from a time chip). */
export function LengthOptions({ current }: { current?: number }) {
	const extra = current !== undefined && !LESSON_LENGTHS.some((l) => l.minutes === current);
	return (
		<>
			{extra && <option value={current}>{lessonLengthLabel(current)}</option>}
			{LESSON_LENGTHS.map((l) => (
				<option key={l.minutes} value={l.minutes}>
					{l.label}
				</option>
			))}
		</>
	);
}

/** The lesson lengths as a radio group. */
export function LengthRadios({ lessonMinutes, onLessonMinutes }: { lessonMinutes: number; onLessonMinutes: (minutes: number) => void }) {
	const selected = LESSON_LENGTHS.find((l) => l.minutes === lessonMinutes);
	return (
		<div role="radiogroup" aria-label="Lesson length" className="flex flex-col gap-1.5">
			<div className="grid grid-cols-4 gap-1 rounded-xl border border-border/50 bg-background/60 p-1 sm:flex sm:flex-col sm:gap-1 sm:rounded-none sm:border-0 sm:bg-transparent sm:p-0">
				{LESSON_LENGTHS.map((l) => (
					<button
						key={l.minutes}
						type="button"
						role="radio"
						aria-checked={l.minutes === lessonMinutes}
						data-testid={`setup-length-${l.minutes}`}
						onClick={() => onLessonMinutes(l.minutes)}
						className={`m3-target flex min-h-9 items-center justify-center rounded-lg border px-1 py-1.5 text-center transition-colors sm:min-h-0 sm:items-start sm:justify-between sm:gap-2 sm:px-3 sm:py-2 sm:text-left sm:hover:bg-muted ${
							l.minutes === lessonMinutes
								? "border-border/60 bg-muted text-foreground shadow-xs sm:border-foreground/40 sm:bg-muted/60 sm:shadow-none"
								: "border-transparent text-muted-foreground hover:text-foreground"
						}`}
					>
						<span className="flex flex-col">
							<span className="whitespace-nowrap text-xs font-medium sm:text-sm sm:font-normal">{l.label}</span>
							<span className="hidden text-xs text-muted-foreground sm:inline">{l.blurb}</span>
						</span>
						{l.minutes === lessonMinutes && <span aria-hidden className="hidden sm:inline">✓</span>}
					</button>
				))}
			</div>
			{selected && <p className="px-0.5 font-prose text-xs text-muted-foreground sm:hidden">{selected.blurb}</p>}
		</div>
	);
}

/**
 * The new-session screen's centered setup panel (fork addition, 2026-11-01):
 * how long the lesson should be. The pick is also the default for new sessions (the
 * draft's language pill works the same way).
 * Presentational: NewSession owns the state and the default's save.
 */
export function SessionSetup({ lessonMinutes, onLessonMinutes }: { lessonMinutes: number; onLessonMinutes: (minutes: number) => void }) {
	return (
		<section data-testid="session-setup" aria-label="Session setup" className="flex w-full max-w-md flex-col gap-2.5 rounded-2xl border bg-card p-3.5 text-left shadow-lg sm:gap-3 sm:p-4">
			<div className="flex flex-col gap-1.5">
				<h4 className="text-xs font-medium text-muted-foreground">How long should the lesson be?</h4>
				<LengthRadios lessonMinutes={lessonMinutes} onLessonMinutes={onLessonMinutes} />
			</div>
			<p className="hidden text-xs text-muted-foreground sm:block">Your choice is the default for new sessions.</p>
		</section>
	);
}
