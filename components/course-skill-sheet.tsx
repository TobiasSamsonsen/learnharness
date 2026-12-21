"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CheckIcon, CircleDashedIcon, ExternalLinkIcon, PinIcon, XIcon } from "lucide-react";
import { MAX_UNDERSTANDING, PACES, lastsLabel, retrievability, type CourseMode, type CourseSkillView, type Pace } from "@/src/core";
import { useBackdropDismiss } from "@/components/backdrop-dismiss";
import { useInteractionLayer } from "@/components/interaction-layers";
import { RichLine, RichText } from "@/components/rich-text";
import { UnderstandingBar } from "@/components/skill-visuals";
import { WeightEditor, WeightNote } from "@/components/exam-plan";
import { SKILL_STATUS_TEXT, SKILL_STATUS_TOOLTIP, skillStatusKey } from "@/components/course-labels";
import { cn } from "@/lib/utils";

/**
 * Shared Skill Detail Sheet for both the Skills list and interactive Skill Map.
 * Side drawer on desktop/tablet; bottom sheet on phone. No vocabulary UI.
 */

const ITEM_TYPE = "[--lh-prose-size:var(--text-sm)] [--lh-prose-leading:1.6]";

function dueShortLocal(skill: Pick<CourseSkillView, "learned" | "reviewAt">, now: number): string {
	if (!skill.learned || !skill.reviewAt) return "—";
	const ms = Date.parse(skill.reviewAt) - now;
	if (ms <= 0) return "now";
	const days = Math.ceil(ms / 86_400_000);
	return days === 1 ? "tomorrow" : `${days} d`;
}

export function CourseSkillSheet({
	skill,
	allSkills,
	learnedSet,
	isContextCheck,
	now,
	busy,
	defaultPace,
	onClose,
	onSelectSkill,
	onStart,
	onTogglePin,
}: {
	skill: CourseSkillView | null;
	allSkills: ReadonlyMap<string, CourseSkillView>;
	learnedSet: ReadonlySet<string>;
	isContextCheck: boolean;
	now: number;
	busy: boolean;
	defaultPace?: Pace;
	onClose: () => void;
	onSelectSkill: (skillId: string) => void;
	onStart: (mode: CourseMode, skillId: string, pace?: Pace) => void;
	/** Pin the skill to the end of the learner's "Up next" queue, or unpin it (2026-12-21). */
	onTogglePin?: (skillId: string) => void;
}) {
	const [paceOverride, setPaceOverride] = useState<Pace | "">("");
	const rootRef = useRef<HTMLDivElement>(null);
	const backdropDismiss = useBackdropDismiss(onClose);
	useInteractionLayer({
		kind: "modal",
		enabled: skill !== null,
		rootRef,
		onClose: () => {
			onClose();
			return "closed";
		},
	});

	useEffect(() => {
		setPaceOverride("");
	}, [skill?.id]);

	if (!skill) return null;

	const isDueNow = skill.learned && (skill.needsReview || (skill.reviewAt !== null && Date.parse(skill.reviewAt) <= now));
	const statusKey = skillStatusKey(skill, { isContextCheck, isDue: isDueNow });
	const recall = skill.learned && skill.stability !== null && skill.lastReview ? Math.round(retrievability({ stability: skill.stability, lastReview: Date.parse(skill.lastReview) }, now) * 100) : null;
	const chosenPace = paceOverride === "" ? undefined : paceOverride;
	const dueValue = dueShortLocal(skill, now);

	return (
		<div ref={rootRef} className="fixed inset-0 z-50 flex justify-end bg-background/60 backdrop-blur-[2px] max-sm:items-end" {...backdropDismiss}>
			<div
				role="dialog"
				aria-modal="true"
				aria-label={skill.name}
				data-testid="course-skill-sheet"
				onClick={(e) => e.stopPropagation()}
				className={cn(
					"flex h-full w-full flex-col border-border bg-card shadow-2xl",
					"sm:w-[440px] sm:max-w-[92vw] sm:border-l sm:pt-[var(--lh-safe-top)] sm:pb-[var(--lh-safe-bottom)] sm:pr-[var(--lh-safe-right)]",
					"max-sm:h-auto max-sm:max-h-[88dvh] max-sm:rounded-t-2xl max-sm:border-t max-sm:pb-[calc(1rem+var(--lh-safe-bottom))]",
				)}
			>
				{/* Drag handle hint on phone */}
				<div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-border sm:hidden" aria-hidden />

				{/* Header */}
				<div className="flex items-start justify-between gap-3 border-b border-border/60 px-4 py-3.5">
					<div className="min-w-0 flex-1">
						<div className="mb-1.5 flex flex-wrap items-center gap-2">
							<span
								title={SKILL_STATUS_TOOLTIP[statusKey]}
								data-testid={`skill-sheet-status-${skill.id}`}
								className={cn(
									"inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium",
									statusKey === "due"
										? "border-[var(--lh-due)]/50 bg-[var(--lh-due)]/10 text-[var(--lh-due)]"
										: statusKey === "known"
											? "border-success/40 bg-success/10 text-success"
											: statusKey === "learning"
												? "border-primary/40 bg-primary/10 text-primary"
												: statusKey === "locked"
													? "border-border/70 bg-muted/40 text-muted-foreground"
													: "border-border/80 bg-muted/60 text-foreground",
								)}
							>
								{SKILL_STATUS_TEXT[statusKey]}
							</span>
						</div>
						<h2 className="line-clamp-2 font-prose text-base font-semibold leading-snug text-foreground">
							<RichLine>{skill.name}</RichLine>
						</h2>
					</div>
					<button
						type="button"
						aria-label="Close skill details"
						data-testid="skill-sheet-close"
						onClick={onClose}
						className="m3-icon-button m3-target lh-press -mr-1 -mt-1 inline-flex shrink-0 items-center justify-center text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
					>
						<XIcon className="size-4" />
					</button>
				</div>

				{/* Scrollable body */}
				<div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3.5">
					{/* Actions + optional pace override */}
					{/* no hard locks (2026-12-21): every skill can be started */}
					<div className="space-y-3">
							<div className="flex flex-wrap gap-2">
								{isContextCheck ? (
									<>
										<button
											type="button"
											disabled={busy}
											data-testid={`sheet-check-${skill.id}`}
											onClick={() => onStart("check", skill.id)}
											className="m3-button lh-press m3-target inline-flex flex-1 items-center justify-center gap-1.5 bg-primary px-4 text-sm font-medium text-primary-foreground shadow-sm hover:bg-primary/90 disabled:opacity-50"
										>
											Quick check
										</button>
										<button
											type="button"
											disabled={busy}
											data-testid={`sheet-practice-${skill.id}`}
											onClick={() => onStart("practice", skill.id)}
											className="m3-button lh-press m3-target inline-flex flex-1 items-center justify-center gap-1.5 border border-border/60 bg-background/70 px-4 text-sm font-medium text-foreground hover:bg-accent disabled:opacity-50"
										>
											Practice
										</button>
									</>
								) : skill.known ? (
									<button
										type="button"
										disabled={busy}
										data-testid={`sheet-practice-${skill.id}`}
										onClick={() => onStart("practice", skill.id)}
										className="m3-button lh-press m3-target inline-flex flex-1 items-center justify-center gap-1.5 bg-primary px-4 text-sm font-medium text-primary-foreground shadow-sm hover:bg-primary/90 disabled:opacity-50"
									>
										Practice
									</button>
								) : skill.learned ? (
									<>
										<button
											type="button"
											disabled={busy}
											data-testid={`sheet-practice-${skill.id}`}
											onClick={() => onStart("practice", skill.id)}
											className="m3-button lh-press m3-target inline-flex flex-1 items-center justify-center gap-1.5 bg-primary px-4 text-sm font-medium text-primary-foreground shadow-sm hover:bg-primary/90 disabled:opacity-50"
										>
											Practice
										</button>
										<button
											type="button"
											disabled={busy}
											data-testid={`sheet-learn-${skill.id}`}
											onClick={() => onStart("learn", skill.id, chosenPace)}
											className="m3-button lh-press m3-target inline-flex flex-1 items-center justify-center gap-1.5 border border-border/60 bg-background/70 px-4 text-sm font-medium text-foreground hover:bg-accent disabled:opacity-50"
										>
											Learn again
										</button>
									</>
								) : (
									<>
										<button
											type="button"
											disabled={busy}
											data-testid={`sheet-learn-${skill.id}`}
											onClick={() => onStart("learn", skill.id, chosenPace)}
											className="m3-button lh-press m3-target inline-flex flex-1 items-center justify-center gap-1.5 bg-primary px-4 text-sm font-medium text-primary-foreground shadow-sm hover:bg-primary/90 disabled:opacity-50"
										>
											Learn
										</button>
										<button
											type="button"
											disabled={busy}
											data-testid={`sheet-practice-${skill.id}`}
											onClick={() => onStart("practice", skill.id)}
											className="m3-button lh-press m3-target inline-flex flex-1 items-center justify-center gap-1.5 border border-border/60 bg-background/70 px-4 text-sm font-medium text-foreground hover:bg-accent disabled:opacity-50"
										>
											Practice
										</button>
									</>
								)}
							</div>

							{!skill.learned && onTogglePin && (
								<button
									type="button"
									disabled={busy}
									data-testid={`sheet-pin-${skill.id}`}
									aria-pressed={skill.pinnedIndex !== undefined}
									onClick={() => onTogglePin(skill.id)}
									className="m3-button lh-press m3-target inline-flex w-full items-center justify-center gap-1.5 border border-border/60 bg-background/70 px-4 text-sm font-medium text-foreground hover:bg-accent disabled:opacity-50"
								>
									<PinIcon className="size-4" />
									{skill.pinnedIndex !== undefined ? `Pinned #${skill.pinnedIndex + 1} · Unpin` : "Queue next"}
								</button>
							)}

							{!skill.known && !isContextCheck && (
								<label className="flex items-center justify-between gap-3 rounded-xl border border-border/40 bg-background/50 px-3 py-2 font-prose text-xs text-muted-foreground">
									<span className="shrink-0 whitespace-nowrap">Pace for this lesson</span>
									<select
										value={paceOverride}
										onChange={(e) => setPaceOverride(e.target.value as Pace | "")}
										data-testid={`sheet-pace-${skill.id}`}
										className="min-w-0 truncate rounded-lg border border-border/60 bg-background px-2.5 py-1 text-xs text-foreground outline-none"
									>
										<option value="">{defaultPace ? `Course default (${PACES.find((p) => p.id === defaultPace)?.label ?? defaultPace})` : "Course default"}</option>
										{PACES.map((p) => (
											<option key={p.id} value={p.id}>
												{p.label}
											</option>
										))}
									</select>
								</label>
							)}
						</div>

					{/* Metrics */}
					{skill.learned && (
						<div className="rounded-xl border border-border/45 bg-background/50 p-3.5" data-testid={`skill-figures-${skill.id}`}>
							<div className="grid grid-cols-3 gap-3">
								<div>
									<div className="font-mono text-lg leading-none tabular-nums text-foreground">
										{skill.understanding}/{MAX_UNDERSTANDING}
									</div>
									<div className="mt-1 text-[11px] text-muted-foreground">understanding</div>
								</div>
								<div>
									<div className="font-mono text-lg leading-none tabular-nums" style={recall !== null && recall < 90 ? { color: "var(--lh-due)" } : undefined}>
										{recall !== null ? `${recall}%` : "—"}
									</div>
									<div className="mt-1 text-[11px] text-muted-foreground">recall</div>
								</div>
								<div>
									<div className="font-mono text-lg leading-none tabular-nums" style={dueValue === "now" ? { color: "var(--lh-due)" } : undefined}>
										{dueValue}
									</div>
									<div className="mt-1 text-[11px] text-muted-foreground">next review</div>
								</div>
							</div>
							<div className="mt-4 space-y-3">
								<div>
									<div className="mb-1 flex items-center justify-between font-prose text-[11px] text-muted-foreground">
										<span>Understanding · known at 6/{MAX_UNDERSTANDING}</span>
									</div>
									<UnderstandingBar skill={skill} now={now} className="mt-0" />
								</div>
								{recall !== null && (
									<div>
										<div className="mb-1 flex items-center justify-between font-prose text-[11px] text-muted-foreground">
											<span>Recall · review below 90%</span>
										</div>
										<span role="meter" aria-label="Recall" aria-valuemin={0} aria-valuemax={100} aria-valuenow={recall} className="relative block h-1.5 rounded-full bg-border/50">
											<span className="block h-full rounded-full" style={{ width: `${recall}%`, backgroundColor: recall < 90 ? "var(--lh-due)" : "var(--lh-understanding-8)" }} />
											<span aria-hidden className="absolute -top-0.5 block h-2.5 w-px bg-foreground/60" style={{ left: "90%" }} />
										</span>
									</div>
								)}
							</div>
							<p className="mt-3 font-prose text-xs text-muted-foreground">
								{skill.understanding > 0 ? `Lasts ${lastsLabel(skill.understanding)}. ` : ""}
								Skills reach <strong>Known</strong> at 6/{MAX_UNDERSTANDING} understanding.
							</p>
						</div>
					)}

					{/* Full statement */}
					<div className="space-y-1.5">
						<h3 className="text-[13px] font-medium text-muted-foreground">What you need to do</h3>
						<div className={cn("font-prose text-sm leading-relaxed text-foreground", ITEM_TYPE)} data-testid={`skill-statement-${skill.id}`}>
							<RichText>{skill.statement}</RichText>
						</div>
					</div>

					{/* Prerequisites */}
					{skill.requires.length > 0 && (
						<div className="space-y-2" data-testid={`skill-needs-${skill.id}`}>
							<h3 className="text-[13px] font-medium text-muted-foreground">Builds on</h3>
							<div className="flex flex-wrap gap-1.5">
								{skill.requires.map((reqId) => {
									const req = allSkills.get(reqId);
									const isMet = learnedSet.has(reqId);
									return (
										<button
											key={reqId}
											type="button"
											onClick={() => onSelectSkill(reqId)}
											data-testid="prereq-chip"
											data-learned={isMet ? "true" : "false"}
											title={isMet ? "Learned" : "Not yet learned"}
											className={cn(
												"m3-target inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 font-prose text-xs transition-colors hover:bg-accent",
												isMet ? "border-border/50 bg-background/50 text-foreground" : "border-warning/40 bg-warning/5 text-muted-foreground",
											)}
										>
											{isMet ? <CheckIcon className="size-3 shrink-0 text-success" /> : <CircleDashedIcon className="size-3 shrink-0 text-muted-foreground" />}
											<span className="min-w-0 truncate">
												<RichLine>{req?.name ?? reqId}</RichLine>
											</span>
										</button>
									);
								})}
							</div>
						</div>
					)}

					{/* Exam priority */}
					<div className="space-y-2 rounded-xl border border-border/45 bg-background/50 p-3.5">
						<WeightEditor skill={skill} />
						<WeightNote skill={skill} compact />
					</div>

					{/* Last lesson */}
					{skill.lessonNote && (
						<div className="space-y-1.5 rounded-xl border border-border/45 bg-background/50 p-3.5">
							<div className="flex items-center justify-between gap-2">
								<h3 className="text-[13px] font-medium text-muted-foreground">Last lesson</h3>
								<Link
									href={`/chat/${skill.lessonNote.chatId}`}
									className="inline-flex items-center justify-center gap-1 text-xs text-primary underline-offset-2 hover:underline"
								>
									Open lesson
									<ExternalLinkIcon className="size-3 shrink-0" />
								</Link>
							</div>
							<div className="font-prose text-xs leading-relaxed text-foreground/90">
								<RichText>{skill.lessonNote.summary}</RichText>
							</div>
						</div>
					)}

					{/* Supporting propositions */}
					{skill.propositions.length > 0 && (
						<div className="space-y-2">
							<h3 className="text-[13px] font-medium text-muted-foreground">
								Key ideas this rests on ({skill.propositions.length})
							</h3>
							<ul className="space-y-2">
								{skill.propositions.map((prop) => (
									<li key={prop.id} className="rounded-xl border border-border/40 bg-background/40 px-3.5 py-2 text-xs">
										<div className="font-prose font-medium text-foreground">
											<RichLine>{prop.name}</RichLine>
										</div>
										<div className="mt-0.5 line-clamp-3 font-prose text-muted-foreground">
											<RichText>{prop.statement}</RichText>
										</div>
										{prop.sessions.length > 0 && (
											<div className="mt-1.5 flex flex-wrap gap-2">
												{prop.sessions.map((s) => (
													<Link key={s.id} href={`/chat/${s.id}`} className="text-[11px] text-primary/90 underline-offset-2 hover:underline">
														{s.title}
													</Link>
												))}
											</div>
										)}
									</li>
								))}
							</ul>
						</div>
					)}
				</div>
			</div>
		</div>
	);
}
