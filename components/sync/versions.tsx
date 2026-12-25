"use client";

import { CheckIcon } from "lucide-react";
import type { SyncFacts, SyncItemKind, SyncSide } from "@/src/core";
import { cn } from "@/lib/utils";

/** The two versions of a course or session, side by side, to choose between (owner, 2026-12-26). The more complete one is
 *  marked, never chosen for the learner. */

export const day = (iso: string | null | undefined): string | null =>
	iso ? new Date(iso).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" }) : null;

export const dayTime = (iso: string): string => new Date(iso).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

/** One version in a line: "53 skills, 9 units, 53 exam weights". */
export function factLine(kind: SyncItemKind, f: SyncFacts): string {
	if (kind === "chat") return plural(f.messages ?? 0, "message");
	return [plural(f.skills ?? 0, "skill"), plural(f.units ?? 0, "unit"), plural(f.weights ?? 0, "exam weight")].join(", ");
}

function rows(kind: SyncItemKind, f: SyncFacts): [string, string][] {
	if (kind === "chat") return [["Messages", String(f.messages ?? 0)], ["Last used", day(f.updatedAt) ?? "Unknown"]];
	const out: [string, string][] = [["Skills", String(f.skills ?? 0)], ["Units", String(f.units ?? 0)], ["Exam weights", String(f.weights ?? 0)]];
	if (f.lastSession !== undefined) out.push(["Last session", day(f.lastSession) ?? "None"]);
	return out;
}

const NAME: Record<SyncSide, string> = { device: "This device", repo: "The repo" };

export function VersionPair({ kind, title, device, repo, recommended, value, onChange, disabled }: {
	kind: SyncItemKind;
	title: string;
	device: SyncFacts | null;
	repo: SyncFacts | null;
	recommended: SyncSide | null;
	value: SyncSide | null;
	onChange: (side: SyncSide) => void;
	disabled?: boolean;
}) {
	const facts = { device, repo };
	return (
		<div role="radiogroup" aria-label={`Which version of ${title}?`} className="grid gap-2 min-[480px]:grid-cols-2">
			{(["device", "repo"] as const).map((side) => {
				const f = facts[side];
				const on = value === side;
				return (
					<button
						key={side}
						type="button"
						role="radio"
						aria-checked={on}
						disabled={disabled}
						data-testid={`version-${side}`}
						onClick={() => onChange(side)}
						className={cn(
							"lh-press flex flex-col gap-2 rounded-xl border p-3 text-left disabled:opacity-45",
							on ? "border-primary bg-primary/10" : recommended === side ? "border-success/60 hover:bg-accent" : "border-border hover:bg-accent",
						)}
					>
						<span className="flex min-h-5 items-center gap-2">
							<span aria-hidden className={cn("grid size-5 shrink-0 place-items-center rounded-full border", on ? "border-primary bg-primary text-primary-foreground" : "border-border")}>
								{on && <CheckIcon className="size-3" />}
							</span>
							<span className="flex-1 text-sm font-semibold">{NAME[side]}</span>
							{recommended === side && <span data-testid="version-recommended" className="rounded-full bg-success/15 px-2 py-0.5 text-xs font-medium text-success">Recommended</span>}
						</span>
						{f ? (
							<span className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 text-sm">
								{rows(kind, f).map(([label, v]) => (
									<span key={label} className="contents">
										<span className="text-muted-foreground">{label}</span>
										<span className="text-right tabular-nums">{v}</span>
									</span>
								))}
							</span>
						) : (
							<span className="text-sm text-muted-foreground">Deleted here</span>
						)}
					</button>
				);
			})}
		</div>
	);
}
