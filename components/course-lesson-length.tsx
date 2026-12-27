"use client";

import { useState } from "react";
import { LengthOptions } from "@/components/session-setup";
import { lessonLengthLabel } from "@/src/core";

/**
 * A course's lesson length (2026-12-27; its default pace before).
 * Lessons started from the course get this length (the skill sheet
 * can override it for that one lesson); "Global default" clears it, so the
 * course follows Settings. Saved on change.
 */
export function CourseLessonLength({
	courseId,
	lessonMinutes,
	globalLessonMinutes,
	onSaved,
}: {
	courseId: string;
	lessonMinutes: number | undefined;
	/** The global default's label hint; omit while unknown. */
	globalLessonMinutes?: number;
	onSaved: () => void;
}) {
	const [error, setError] = useState<string | null>(null);

	const save = async (value: string) => {
		setError(null);
		try {
			const res = await fetch(`/api/courses/${courseId}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ lessonMinutes: value === "" ? null : Number(value) }),
			});
			if (!res.ok) {
				setError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `lesson length rejected (${res.status})`);
				return;
			}
			onSaved();
		} catch {
			setError("Could not reach the server — try again.");
		}
	};

	return (
		<label className="flex flex-col gap-1 text-xs text-muted-foreground" data-testid="course-lesson-length">
			Lesson length
			<select
				data-testid="course-lesson-length-select"
				aria-label="course lesson length"
				value={lessonMinutes ?? ""}
				onChange={(e) => void save(e.target.value)}
				className="rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-primary"
			>
				<option value="">{`Global default${globalLessonMinutes !== undefined ? ` (${lessonLengthLabel(globalLessonMinutes)})` : ""}`}</option>
				<LengthOptions current={lessonMinutes} />
			</select>
			{error && <span role="alert" className="text-destructive">{error}</span>}
		</label>
	);
}
