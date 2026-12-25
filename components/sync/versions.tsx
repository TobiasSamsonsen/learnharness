"use client";

import { CheckIcon, CloudIcon, Trash2Icon } from "lucide-react";
import type { SyncFacts, SyncItemKind, SyncSide } from "@/src/core";
import { cn } from "@/lib/utils";
import { useDeviceIcon } from "./picture.tsx";

/** The two versions of a course or session, side by side, to choose between (owner, 2026-12-26): bars show which holds more
 *  at a glance. The more complete one is marked, never chosen for the learner. */

export const day = (iso: string | null | undefined): string | null =>
	iso ? new Date(iso).toLocaleDateString([], { day: "numeric", month: "short" }) : null;

const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

/** The size of one version in a few words. */
export const sizeOf = (kind: SyncItemKind, f: SyncFacts): string => (kind === "chat" ? plural(f.messages ?? 0, "message") : plural(f.skills ?? 0, "skill"));

const METRICS: Record<SyncItemKind, [string, (f: SyncFacts) => number][]> = {
	course: [["Skills", (f) => f.skills ?? 0], ["Units", (f) => f.units ?? 0], ["Exam weights", (f) => f.weights ?? 0]],
	chat: [["Messages", (f) => f.messages ?? 0]],
};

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
	const Device = useDeviceIcon();
	const facts = { device, repo };
	return (
		<div role="radiogroup" aria-label={`Which version of ${title}?`} className="grid grid-cols-2 gap-2.5 min-[480px]:gap-4">
			{(["device", "repo"] as const).map((side) => {
				const f = facts[side];
				const on = value === side;
				const Icon = side === "device" ? Device : CloudIcon;
				const used = f ? day(f.lastSession ?? (kind === "chat" ? f.updatedAt : null)) : null;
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
							"lh-press relative flex min-w-0 flex-col items-stretch gap-4 rounded-3xl border-2 bg-container-low p-3.5 pt-5 text-left disabled:opacity-45 min-[480px]:p-5 min-[480px]:pt-6",
							on ? "border-primary bg-primary/10" : recommended === side ? "border-success/70 hover:bg-container" : "border-transparent hover:bg-container",
						)}
					>
						{recommended === side && <span data-testid="version-recommended" className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-success px-2.5 py-0.5 text-xs font-bold whitespace-nowrap text-background">Recommended</span>}
						<span className="flex flex-col items-center gap-1.5">
							<span className={cn("grid size-12 place-items-center rounded-2xl", on ? "bg-primary text-primary-foreground" : "bg-container-high")}>
								{on ? <CheckIcon className="size-6" strokeWidth={3} aria-hidden /> : <Icon className="size-6" strokeWidth={1.8} aria-hidden />}
							</span>
							<span className="text-sm font-semibold">{side === "device" ? "This device" : "Repo"}</span>
						</span>
						{f ? (
							<span className="flex flex-col gap-2.5">
								{METRICS[kind].map(([label, of]) => {
									const mine = of(f);
									const other = facts[side === "device" ? "repo" : "device"];
									const max = Math.max(mine, other ? of(other) : 0, 1);
									return (
										<span key={label} className="flex flex-col gap-1">
											<span className="flex items-baseline justify-between gap-2">
												<span className="truncate text-xs text-muted-foreground">{label}</span>
												<span className={cn("text-lg leading-none tabular-nums", mine === max ? "font-bold" : "text-muted-foreground")}>{mine}</span>
											</span>
											<span aria-hidden className="h-2 overflow-hidden rounded-full bg-container-highest">
												<span className={cn("block h-full rounded-full", mine === max ? "bg-primary" : "bg-muted-foreground/60")} style={{ width: `${(mine / max) * 100}%` }} />
											</span>
										</span>
									);
								})}
								{used && <span className="text-xs text-muted-foreground">Last used {used}</span>}
							</span>
						) : (
							<span className="flex flex-1 flex-col items-center justify-center gap-1.5 py-3 text-error">
								<Trash2Icon className="size-7" strokeWidth={1.6} aria-hidden />
								<span className="text-sm font-semibold">Deleted</span>
							</span>
						)}
					</button>
				);
			})}
		</div>
	);
}
