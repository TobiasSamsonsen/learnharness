"use client";

import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { PlusIcon } from "lucide-react";
import { ComposerEdgeTools } from "@/components/composer-edge";
import { MenuShell } from "@/components/menu-shell";
import { useInteractionLayers } from "@/components/interaction-layers";

/** One way to answer other than typing. */
export interface AnswerWay {
	testid: string;
	label: string;
	icon: ReactNode;
	onPick: () => void;
}

/**
 * The one + of an answer box (owner, 2026-12-23): the camera, an image, the sketch page, a word to the tutor and the session's
 * settings, each with its name. The hint and the microphone stay beside it, in sight.
 */
export function AnswerMore({ ways, chatId }: { ways: readonly AnswerWay[]; chatId?: string }) {
	const [open, setOpen] = useState(false);
	const rootRef = useRef<HTMLDivElement>(null);
	if (ways.length === 0 && !chatId) return null;
	return (
		<div ref={rootRef} className="relative flex shrink-0 items-center">
			<button
				type="button"
				data-testid="answer-more"
				aria-label="More ways to answer"
				title="More ways to answer"
				aria-haspopup="menu"
				aria-expanded={open}
				onClick={() => setOpen((on) => !on)}
				className="lh-press m3-icon-button m3-target flex shrink-0 items-center justify-center bg-container-high text-foreground hover:bg-container-highest aria-expanded:bg-primary-container aria-expanded:text-on-primary-container"
			>
				<PlusIcon className="size-5" aria-hidden />
			</button>
			{open && <Ways anchorRef={rootRef} ways={ways} chatId={chatId} close={() => setOpen(false)} />}
		</div>
	);
}

/** Mounted only while open: a closed + needs no interaction layer (plain renders). */
function Ways({ anchorRef, ways, chatId, close }: { anchorRef: RefObject<HTMLDivElement | null>; ways: readonly AnswerWay[]; chatId?: string; close: () => void }) {
	const panelRef = useRef<HTMLDivElement>(null);
	const layers = useInteractionLayers();
	// Esc closes through the menu's own layer. A press outside closes it too, but not one in a menu opened from this one.
	useEffect(() => {
		const onPointerDown = (e: PointerEvent) => {
			if (!layers.isElementEligible(panelRef.current)) return;
			const menu = panelRef.current?.closest('[data-testid="answer-more-menu"]');
			if (menu?.contains(e.target as Node) || anchorRef.current?.contains(e.target as Node)) return;
			close();
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, [layers, close, anchorRef]);
	return (
		<MenuShell anchorRef={anchorRef} testid="answer-more-menu" onClose={() => { close(); return "closed"; }} preferredSide="up" align="left" highlightOptions={false} menuClass="w-72 max-w-[calc(100vw-1rem)] rounded-2xl bg-container-high p-2 shadow-xl">
			<div ref={panelRef} className="flex flex-col gap-0.5">
				{ways.map((way) => (
					<button
						key={way.testid}
						type="button"
						data-testid={way.testid}
						onClick={() => { close(); way.onPick(); }}
						className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-medium text-foreground hover:bg-accent [&_svg]:size-[18px] [&_svg]:shrink-0 [&_svg]:text-muted-foreground"
					>
						{way.icon}
						{way.label}
					</button>
				))}
				{chatId && (
					<>
						{ways.length > 0 && <p className="mt-1 border-t border-border/60 px-3 pt-2.5 pb-1 text-xs font-semibold text-muted-foreground">Session settings</p>}
						<ComposerEdgeTools chatId={chatId} />
					</>
				)}
			</div>
		</MenuShell>
	);
}
