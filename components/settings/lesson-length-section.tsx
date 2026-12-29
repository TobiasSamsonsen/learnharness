"use client";

import { DEFAULT_LESSON_MINUTES, LESSON_LENGTHS, lessonMinutesIn, type GeneralSettings } from "@/src/core";
import { SettingsGroup, SettingsRow, ThinSelect } from "@/components/settings/controls";

/**
 * Settings → Learning: the default lesson length (2026-12-27,
 * core/lesson-length.ts): stamped onto every new session. A course can set its own
 * (course page), and the skill sheet can set one lesson's. The new-session
 * screen's setup panel edits the same value.
 */
export function LessonLengthSection({
	general,
	onChange,
}: {
	general: GeneralSettings | undefined;
	/** Writes the WHOLE general section (replace-whole). */
	onChange: (next: GeneralSettings) => void;
}) {
	const current = lessonMinutesIn(general) ?? DEFAULT_LESSON_MINUTES;
	const info = LESSON_LENGTHS.find((l) => l.minutes === current);
	return (
		<SettingsGroup label="Lesson length" testid="group-lesson-length">
			<SettingsRow
				label="Default length"
				hint={`${info ? `${info.blurb}. ` : ""}The tutor plans the lesson to fit, and always goes on to the final problem. A course can set its own, and each session can change its own`}
				testid="row-default-lesson-length"
			>
				<ThinSelect
					value={String(current)}
					ariaLabel="default lesson length"
					testid="select-default-lesson-length"
					className="shrink-0"
					onChange={(v) => onChange({ ...general, lessonMinutes: Number(v) })}
					options={LESSON_LENGTHS.map((l) => ({ value: String(l.minutes), label: l.label }))}
				/>
			</SettingsRow>
		</SettingsGroup>
	);
}
