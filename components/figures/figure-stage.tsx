"use client";

import { XIcon } from "lucide-react";
import { createContext, useContext, useRef, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useInteractionLayer } from "@/components/interaction-layers";
import { useExitGhost } from "@/components/ui/exit-ghost";
import { cn } from "@/lib/utils";

/**
 * The problem is still open (owner, 2026-12-22): a figure keeps its slider to itself until the problem is concluded.
 */
export const FigureLockContext = createContext(false);

/**
 * Where an enlarged figure is shown. The sketch page sets itself: with native ink on the Android app hides everything
 * outside it (globals.css), so a figure enlarged from the problem panel has to open inside. Null = over the whole window.
 */
export const FigureStageContext = createContext<RefObject<HTMLElement | null> | null>(null);

/** An enlarged figure: the whole page, a close button, Escape and Back. */
export function FigureStage({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
	const host = useContext(FigureStageContext)?.current ?? null;
	const root = useRef<HTMLDivElement>(null);
	useInteractionLayer({ kind: "modal", enabled: true, rootRef: root, onClose: () => { onClose(); return "closed"; } });
	useExitGhost(root, true, host);
	return createPortal(
		<div
			ref={root}
			data-lh-stage=""
			data-ink-hole=""
			data-testid="figure-stage"
			role="dialog"
			aria-label={label}
			// the page's own swipe, wheel and key handlers stay out of it
			onPointerDown={(e) => e.stopPropagation()}
			className={cn("lh-no-drag inset-0 z-[70] flex flex-col bg-background pt-[var(--lh-safe-top)] pb-[var(--lh-safe-bottom)]", host ? "absolute" : "fixed")}
		>
			<div className="flex shrink-0 justify-end p-2">
				<button type="button" data-testid="figure-stage-close" aria-label="Close" onClick={onClose} className="m3-icon-button m3-target grid place-items-center text-muted-foreground hover:bg-accent">
					<XIcon className="size-[22px]" aria-hidden />
				</button>
			</div>
			<div className="flex min-h-0 flex-1 items-center justify-center overflow-auto px-4 pb-4">{children}</div>
		</div>,
		host ?? document.body,
	);
}
