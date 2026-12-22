"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Link2OffIcon, TabletIcon } from "lucide-react";
import { useServerEvent } from "@/components/server-events";
import {
	disconnectCompanion,
	isCompanionTablet,
	requestSketchOpen,
	sendCompanionFocus,
	useCompanionStatus,
} from "@/components/companion-client";
import { cn } from "@/lib/utils";

const FOLLOW_KEY = "lh:companion-follow";

export function CompanionTabletBar({
	hostName,
	follow,
	onToggleFollow,
	onDisconnect,
}: {
	hostName: string;
	follow: boolean;
	onToggleFollow: () => void;
	onDisconnect: () => void;
}) {
	return (
		<div
			data-testid="companion-tablet-bar"
			className="fixed bottom-[calc(0.75rem+var(--lh-safe-bottom))] right-[calc(0.75rem+var(--lh-safe-right))] z-40 flex items-center gap-2 rounded-full border border-primary/40 bg-card/95 px-3 py-1.5 text-xs text-foreground shadow-lg backdrop-blur"
		>
			<span className="size-2 shrink-0 rounded-full bg-success" aria-hidden />
			<TabletIcon className="size-3.5 shrink-0 text-primary" />
			<span className="max-w-[120px] truncate font-medium">{hostName}</span>
			<button
				type="button"
				data-testid="companion-follow-toggle"
				aria-pressed={follow}
				onClick={onToggleFollow}
				className={cn(
					"rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors",
					follow ? "border-primary/40 bg-primary/15 text-primary" : "border-border/60 text-muted-foreground hover:text-foreground",
				)}
			>
				{follow ? "Following" : "Paused"}
			</button>
			<button
				type="button"
				data-testid="companion-disconnect"
				aria-label="Disconnect from laptop"
				onClick={onDisconnect}
				className="inline-flex items-center gap-1 rounded-full border border-border/60 px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
			>
				<Link2OffIcon className="size-3" />
				<span className="hidden sm:inline">Disconnect</span>
			</button>
		</div>
	);
}

/**
 * Mounted once in AppShell:
 *  - Laptop host: broadcasts active pathname when a tablet is connected.
 *  - Tablet client: follows laptop navigation when "Following" is on, triggers
 *    sketch open when laptop taps "Draw on tablet", and renders the compact bar.
 */
export function CompanionController() {
	const pathname = usePathname();
	const router = useRouter();
	const { status } = useCompanionStatus();
	const [tablet, setTablet] = useState(false);
	const [follow, setFollow] = useState(true);

	useEffect(() => {
		const isTab = isCompanionTablet();
		setTablet(isTab);
		if (isTab) {
			try {
				const stored = sessionStorage.getItem(FOLLOW_KEY);
				if (stored === "0") setFollow(false);
			} catch {
				// ignore
			}
		}
	}, []);

	// Laptop host: publish active path when a tablet is connected
	useEffect(() => {
		if (tablet || !status?.active || status.connectedCount <= 0) return;
		if (!pathname) return;
		const chatMatch = /^\/chat\/([^/?#]+)/.exec(pathname);
		void sendCompanionFocus({
			path: pathname,
			...(chatMatch?.[1] ? { chatId: chatMatch[1] } : {}),
		});
	}, [tablet, status?.active, status?.connectedCount, pathname]);

	// Tablet client: follow laptop navigation + sketch open trigger
	useServerEvent("companion-focus", (e) => {
		if (!tablet) return;
		if (e.openSketch && e.sketchKey) requestSketchOpen(e.sketchKey);
		if (follow && e.path && e.path !== pathname) {
			router.push(e.path);
		}
	});

	if (!tablet) return null;

	const toggleFollow = () => {
		setFollow((prev) => {
			const next = !prev;
			try {
				sessionStorage.setItem(FOLLOW_KEY, next ? "1" : "0");
			} catch {
				// ignore
			}
			return next;
		});
	};

	return (
		<CompanionTabletBar
			hostName={status?.hostName || "Laptop"}
			follow={follow}
			onToggleFollow={toggleFollow}
			onDisconnect={() => void disconnectCompanion()}
		/>
	);
}
