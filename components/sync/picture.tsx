"use client";

import { useEffect, useState, type ReactNode } from "react";
import { ArchiveIcon, CheckIcon, CloudIcon, LaptopIcon, TabletIcon, XIcon, type LucideIcon } from "lucide-react";
import { hasAndroidCompanionBridge } from "@/components/companion-client";
import { cn } from "@/lib/utils";

/**
 * This device and the repo, drawn (owner, 2026-12-26: visual, not a wall of
 * text). The same picture stands at the top of every step and of the Sync
 * page: what moves along the line is what happens.
 */

/** off: not connected · both/here/there: data moves both ways, to this device, to the repo · ok: in step · ask: waits for an answer · error. */
export type Line = "off" | "both" | "here" | "there" | "ok" | "ask" | "error";

export function useDeviceIcon(): LucideIcon {
	const [android, setAndroid] = useState(false);
	useEffect(() => setAndroid(hasAndroidCompanionBridge()), []);
	return android ? TabletIcon : LaptopIcon;
}

function Node({ icon: Icon, label, note, lit }: { icon: LucideIcon; label: string; note?: ReactNode; lit: boolean }) {
	return (
		<div className="flex w-24 shrink-0 flex-col items-center gap-1.5 text-center min-[480px]:w-32">
			<span className={cn("grid size-18 place-items-center rounded-3xl transition-colors min-[480px]:size-20", lit ? "bg-primary-container text-on-primary-container" : "bg-container-high text-muted-foreground")}>
				<Icon className="size-9" strokeWidth={1.6} aria-hidden />
			</span>
			<span className="w-full truncate text-sm font-semibold">{label}</span>
			{note && <span className="text-sm text-muted-foreground">{note}</span>}
		</div>
	);
}

const SAYS: Record<Line, string> = {
	off: "Not connected",
	both: "Data goes both ways",
	here: "Data comes to this device",
	there: "Data goes to the repo",
	ok: "In sync",
	ask: "Waiting for your answer",
	error: "Sync has a problem",
};

export function SyncPicture({ line, repo, here, there, middle }: {
	line: Line;
	/** "owner/name", or empty before there is one. */
	repo: string;
	/** Under each side. */
	here?: ReactNode;
	there?: ReactNode;
	/** On the line, instead of its own sign. */
	middle?: ReactNode;
}) {
	const Device = useDeviceIcon();
	const lit = line !== "off";
	const mark = line === "ok" ? <Badge className="bg-success text-background"><CheckIcon className="size-5" strokeWidth={3} aria-hidden /></Badge>
		: line === "error" ? <Badge className="bg-error-container text-on-error-container"><XIcon className="size-5" strokeWidth={3} aria-hidden /></Badge>
			: line === "ask" ? <Badge className="bg-warning text-background"><span className="text-lg font-bold" aria-hidden>?</span></Badge>
				: null;
	return (
		<div data-testid="sync-picture" data-line={line} className="mx-auto flex w-full max-w-md items-start justify-between gap-2 py-2">
			<span className="sr-only">{SAYS[line]}</span>
			<Node icon={Device} label="This device" note={here} lit={lit} />
			<div className="relative flex h-18 min-w-0 flex-1 flex-col justify-center gap-2 min-[480px]:h-20">
				{line === "off" && <span className="border-t-3 border-dashed border-border" />}
				{line === "ok" && <span className="h-1 rounded-full bg-success" />}
				{line === "ask" && <span className="h-1 rounded-full bg-warning" />}
				{line === "error" && <span className="h-1 rounded-full bg-error" />}
				{(line === "both" || line === "there") && <span className="lh-flow text-primary" />}
				{(line === "both" || line === "here") && <span className="lh-flow text-review" data-back="" />}
				{(middle ?? mark) && <span className="absolute inset-0 grid place-items-center">{middle ?? mark}</span>}
			</div>
			<Node icon={CloudIcon} label={repo ? (repo.split("/")[1] ?? repo) : "GitHub"} note={there} lit={lit} />
		</div>
	);
}

export function Badge({ children, className }: { children: ReactNode; className?: string }) {
	return <span className={cn("grid h-9 min-w-9 place-items-center rounded-full px-2.5 text-sm font-bold ring-4 ring-background", className)}>{children}</span>;
}

/** Where the other version goes: said once, small, wherever something is chosen. */
export function ToBackups({ children = "The other one goes to Backups" }: { children?: ReactNode }) {
	return (
		<p className="flex items-center justify-center gap-1.5 text-sm text-muted-foreground">
			<ArchiveIcon className="size-4 shrink-0" aria-hidden /> {children}
		</p>
	);
}
