"use client";

import { useState } from "react";
import { FlagIcon } from "lucide-react";
import type { ExamModeCourse } from "@/src/core";
import { ACTION } from "@/components/ui/styles";

/** "Exam in 10 days, 52% ready." when the app switched; "You turned it on. Exam in 10 days." when the learner did. Pure. */
export function examModeLine(c: Pick<ExamModeCourse, "daysLeft" | "readiness">): string {
	const exam = c.daysLeft === undefined ? "" : `Exam ${c.daysLeft === 0 ? "today" : c.daysLeft === 1 ? "tomorrow" : `in ${c.daysLeft} days`}`;
	if (c.readiness === undefined) return exam ? `You turned it on. ${exam}.` : "You turned it on.";
	return `${exam}, ${Math.round(c.readiness * 100)}% ready.`;
}

/**
 * The notice that a course is in Exam priority, whether the app switched to it or the learner did (owner, 2026-12-27): at
 * the top of Today and of the course page, for as long as it is on. It cannot be dismissed. A course whose exam is over is
 * not on Today, so its notice is only on its own page. `named` puts the course's title on each row.
 */
export function ExamModeNotice({ courses, named = false, onChanged }: { courses: readonly ExamModeCourse[]; named?: boolean; onChanged?: () => void }) {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	if (courses.length === 0) return null;
	const useMyPath = async (courseId: string) => {
		setBusy(true);
		setError(null);
		try {
			const res = await fetch(`/api/courses/${encodeURIComponent(courseId)}/path`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: "path" }) });
			if (!res.ok) setError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `request failed (${res.status})`);
			else onChanged?.();
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	};
	return (
		<section data-testid="exam-mode-notice" className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-[24px] bg-review-container p-5 text-on-review-container">
			<div className="flex items-start gap-3">
				<FlagIcon className="mt-0.5 size-5 shrink-0" aria-hidden />
				<div className="min-w-0">
					<h2 className="text-base font-semibold">Exam mode is on</h2>
					<p className="text-[15px] leading-snug">The most examined skills now come first.</p>
				</div>
			</div>
			{courses.map((c) => (
				<div key={c.courseId} data-testid={`exam-mode-${c.courseId}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
					<p className="min-w-0 text-[15px] leading-snug">
						{named && <b className="font-semibold">{c.title}: </b>}
						{examModeLine(c)}
					</p>
					<button type="button" disabled={busy} aria-label={named ? `Use my path in ${c.title}` : undefined} className={ACTION} onClick={() => void useMyPath(c.courseId)}>Use my path</button>
				</div>
			))}
			{error && <p role="alert" className="text-sm">{error}</p>}
		</section>
	);
}
