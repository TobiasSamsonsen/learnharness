"use client";

import { useRef, useState } from "react";
import { MonitorIcon, MonitorOffIcon } from "lucide-react";
import { AnchoredPopover } from "@/components/anchored-popover";
import { useCompanion } from "@/components/companion-provider";
import { Toggle } from "@/components/settings/controls";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * What the tablet says about its computer (G6): one icon, in the top bar of a lesson and of the sketch page, and in the
 * navigation elsewhere. A tap shows the name, Following and Disconnect.
 */

/** The state in one word, and its colour. Pure. */
export function companionState({ reachable, follow }: { reachable: boolean; follow: boolean }): { label: string; dot: string } {
	if (!reachable) return { label: "No contact", dot: "bg-destructive" };
	return follow ? { label: "Following", dot: "bg-success" } : { label: "Not following", dot: "bg-muted-foreground" };
}

export function CompanionIcon({ className }: { className?: string }) {
	const c = useCompanion();
	const Icon = c.reachable ? MonitorIcon : MonitorOffIcon;
	return (
		<>
			<Icon className={className ?? "size-[22px]"} aria-hidden />
			<span aria-hidden className={cn("absolute top-1 right-1 size-2.5 rounded-full ring-2 ring-background", companionState(c).dot)} />
		</>
	);
}

export function CompanionPanel() {
	const c = useCompanion();
	const name = c.status?.hostName || "Your computer";
	return (
		<div data-testid="companion-panel" className="grid gap-4">
			<div className="min-w-0">
				<p className="truncate text-base font-semibold">{name}</p>
				<p className="text-sm leading-snug text-muted-foreground">{c.reachable ? "Connected" : "No contact. Check that the computer is on and that pairing is still running there."}</p>
			</div>
			<div className="flex items-center justify-between gap-4">
				<span className="min-w-0">
					<span className="block text-base font-semibold">Following</span>
					<span className="block text-sm text-muted-foreground">Opens the page the computer has open.</span>
				</span>
				<Toggle label="Following" checked={c.follow} onChange={c.setFollow} />
			</div>
			<Button type="button" variant="secondary" data-testid="companion-disconnect" onClick={c.disconnect}>Disconnect</Button>
		</div>
	);
}

/** The icon of a lesson's top bar. Nothing on a window that is not a connected tablet. */
export function CompanionBarButton() {
	const c = useCompanion();
	const anchor = useRef<HTMLButtonElement>(null);
	const [open, setOpen] = useState(false);
	if (!c.tablet) return null;
	return (
		<>
			<button
				ref={anchor}
				type="button"
				data-testid="companion-status"
				aria-label={`Computer: ${companionState(c).label}`}
				aria-expanded={open}
				onClick={() => setOpen((v) => !v)}
				className="m3-icon-button m3-target lh-press lh-no-drag relative inline-flex shrink-0 items-center justify-center text-muted-foreground hover:bg-accent hover:text-foreground"
			>
				<CompanionIcon />
			</button>
			{open && (
				<AnchoredPopover anchorRef={anchor} title="Connected computer" testid="companion-popover" className="w-80 max-w-[calc(100vw-1rem)] p-5" onClose={() => { setOpen(false); return "closed"; }}>
					<CompanionPanel />
				</AnchoredPopover>
			)}
		</>
	);
}
