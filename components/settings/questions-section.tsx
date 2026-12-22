"use client";

import { composeQuizMechanics } from "@/components/settings/agent-section";
import { SettingsGroup, SettingsRow, ThinSelect } from "@/components/settings/controls";
import { cn } from "@/lib/utils";
import { isConfidenceControl, quizMechanicsSetting, resolveSettings, type AgentSettings, type AppearanceSettings } from "@/src/core";

/**
 * Settings → Learning: how the tutor asks (owner, 2026-12-22, E3). Both choices keep their place in the stored settings:
 * quizzing in the agent section (agent.tools.explain and quizMix; owner 2026-09-27 and 2026-11-13), the confidence input in
 * appearance.
 */
export function QuestionsSection({ agent, appearance, onAgentChange, onAppearanceChange }: {
	agent: AgentSettings | undefined;
	appearance: AppearanceSettings | undefined;
	/** Each writes its WHOLE section (replace-whole). */
	onAgentChange: (next: AgentSettings) => void;
	onAppearanceChange: (next: AppearanceSettings) => void;
}) {
	const quizzing = quizMechanicsSetting(agent?.tools as { explain?: boolean; quizMix?: boolean } | undefined);
	const { confidenceControl } = resolveSettings(appearance === undefined ? null : { version: 1, appearance }).appearance;
	return (
		<SettingsGroup label="Questions" testid="group-questions">
			<SettingsRow label="Quizzing" hint="How the tutor checks your understanding" testid="quiz-mechanics-row">
				<div role="radiogroup" aria-label="Quizzing mechanics" className="flex rounded-lg border border-border/60 bg-muted/30 p-0.5 max-sm:w-full">
					{(["mixed", "choice", "free"] as const).map((m) => (
						<button
							key={m}
							type="button"
							role="radio"
							aria-checked={m === quizzing}
							data-testid={`quiz-mechanics-${m}`}
							onClick={() => onAgentChange(composeQuizMechanics(agent, m))}
							className={cn(
								"h-8 rounded-md px-3 text-sm font-medium whitespace-nowrap transition-colors max-sm:h-10 max-sm:flex-auto max-sm:px-1",
								m === quizzing ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
							)}
						>
							{m === "mixed" ? "Tutor decides" : m === "choice" ? "Multiple choice" : "Free recall"}
						</button>
					))}
				</div>
			</SettingsRow>
			<SettingsRow label="Confidence input" hint="How you say how sure you are: buttons, or a slider that sends when you let go" testid="row-confidence-control">
				<ThinSelect
					value={confidenceControl}
					ariaLabel="confidence input"
					testid="select-confidence-control"
					onChange={(v) => {
						if (isConfidenceControl(v)) onAppearanceChange({ ...appearance, confidenceControl: v });
					}}
					options={[{ value: "buttons", label: "Buttons" }, { value: "slider", label: "Slider" }]}
				/>
			</SettingsRow>
		</SettingsGroup>
	);
}
