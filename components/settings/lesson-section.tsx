"use client";

import type { GeneralSettings } from "@/src/core";
import { SettingsGroup, SettingsRow, Toggle } from "@/components/settings/controls";

/**
 * Settings → Models and agent: course lesson behaviour (WP5, 2026-11-25). The second look at practice solutions
 * (general.secondModelCheck, server/solution-check.ts), on by default, and the vocabulary finish refusal
 * (general.refuseFinishWithUnintroducedTerms, core/vocabulary-ledger.ts), off by default while it is experimental. The
 * class term lists, the lesson-result line and the course page's counts work without it. A change applies from the
 * lesson's next turn.
 */
export function LessonSection({
	general,
	onChange,
}: {
	general: GeneralSettings | undefined;
	/** Writes the WHOLE general section (replace-whole). */
	onChange: (next: GeneralSettings) => void;
}) {
	return (
		<SettingsGroup label="Lessons" testid="group-lessons">
			<SettingsRow
				label="Refuse finishing a lesson while listed class terms were not introduced"
				hint="Experimental. Term tracking and the term lists work without it"
				testid="row-refuse-finish-terms"
			>
				<Toggle
					checked={general?.refuseFinishWithUnintroducedTerms ?? false}
					label="Refuse finishing a lesson while listed class terms were not introduced"
					onChange={(on) => onChange({ ...general, refuseFinishWithUnintroducedTerms: on })}
				/>
			</SettingsRow>
			<SettingsRow
				label="Let a second model check practice solutions"
				hint="Used when a program cannot check the solution. Turn it off to save usage"
				testid="row-second-model-check"
			>
				<Toggle
					checked={general?.secondModelCheck ?? true}
					label="Let a second model check practice solutions"
					onChange={(on) => onChange({ ...general, secondModelCheck: on })}
				/>
			</SettingsRow>
			<SettingsRow
				label="Make cards after each lesson"
				hint="A few short cards on the lesson's skill, made in the background. Uses the Card writer model"
				testid="row-cards-after-lesson"
			>
				<Toggle
					checked={general?.cardsAfterLesson ?? true}
					label="Make cards after each lesson"
					onChange={(on) => onChange({ ...general, cardsAfterLesson: on })}
				/>
			</SettingsRow>
		</SettingsGroup>
	);
}
