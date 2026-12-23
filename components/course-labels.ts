import type { CourseSkillView, SkillWeightValue } from "@/src/core";

/**
 * Plain-English labels shared across the course overview, skills list,
 * skill detail sheet, and onboarding wizard.
 */

export const PRIORITY_LABEL: Record<SkillWeightValue, string> = {
	3: "High priority",
	2: "Medium priority",
	1: "Low priority",
	0: "Not examined",
};

export const PRIORITY_SHORT: Record<SkillWeightValue, string> = {
	3: "High",
	2: "Medium",
	1: "Low",
	0: "Not examined",
};

export const PRIORITY_HINT: Record<SkillWeightValue, string> = {
	3: "Heavily tested on past exams",
	2: "Shows up regularly on exams",
	1: "Lightly tested or foundational",
	0: "Not tested on exams",
};

export function priorityLabel(weight: number): string {
	const key = (weight === 0 || weight === 1 || weight === 2 || weight === 3 ? weight : 1) as SkillWeightValue;
	return PRIORITY_LABEL[key];
}

export function priorityShort(weight: number): string {
	const key = (weight === 0 || weight === 1 || weight === 2 || weight === 3 ? weight : 1) as SkillWeightValue;
	return PRIORITY_SHORT[key];
}

export function priorityHint(weight: number): string {
	const key = (weight === 0 || weight === 1 || weight === 2 || weight === 3 ? weight : 1) as SkillWeightValue;
	return PRIORITY_HINT[key];
}

/** Short plain-English status badge for a skill row or sheet header. */
export type SkillStatusKey = "due" | "known" | "learning" | "ready" | "locked" | "check" | "not-examined";

export function skillStatusKey(
	skill: Pick<CourseSkillView, "learned" | "known" | "needsReview" | "missing" | "weight" | "priority">,
	opts: { isContextCheck?: boolean; isDue?: boolean } = {},
): SkillStatusKey {
	if (opts.isDue ?? (skill.learned && skill.needsReview)) return "due";
	if (opts.isContextCheck) return "check";
	if (skill.known) return "known";
	if (skill.learned) return "learning";
	if (skill.missing.length > 0) return "locked";
	if (skill.priority === 0 && skill.weight === 0) return "not-examined";
	return "ready";
}

export const SKILL_STATUS_TEXT: Record<SkillStatusKey, string> = {
	due: "Due now",
	known: "Known",
	learning: "Learning",
	ready: "Ready",
	locked: "Not started",
	check: "Quick check",
	"not-examined": "Not examined",
};

export const SKILL_STATUS_TOOLTIP: Record<SkillStatusKey, string> = {
	due: "Recall has dropped below 90% — review now to keep it sharp",
	known: "Understanding is 6/10 or higher",
	learning: "Started — keep practicing to reach 6/10 (Known)",
	ready: "All prerequisites are met — ready to learn",
	locked: "Builds on unlearned prerequisites — you can still start anytime",
	check: "Already learned in another course — take a quick check to confirm it applies here",
	"not-examined": "Not on past exams and unlocks no examined skills",
};
