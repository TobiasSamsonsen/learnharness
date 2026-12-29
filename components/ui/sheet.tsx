"use client";

import { XIcon } from "lucide-react";
import { useRef, type HTMLAttributes, type ReactNode, type Ref, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useExitGhost } from "@/components/ui/exit-ghost";
import { cn } from "@/lib/utils";

/**
 * The one sheet (Material 3): from the bottom on a phone, from the right edge on anything wider. Looks and motion only;
 * the caller keeps its interaction layer (`rootRef`) and its backdrop handlers.
 * On the body, not where it is opened: the page is its own stacking context below the navigation, which would cover the
 * sheet's end.
 */
export function Sheet({ rootRef, label, testid, backdrop, className, children }: {
	rootRef?: RefObject<HTMLDivElement | null>;
	label: string;
	testid: string;
	backdrop?: HTMLAttributes<HTMLDivElement>;
	className?: string;
	children: ReactNode;
}) {
	const ownRef = useRef<HTMLDivElement>(null);
	const root = rootRef ?? ownRef;
	useExitGhost(root);
	const sheet = (
		<div ref={root as Ref<HTMLDivElement>} data-lh-scrim="" className="fixed inset-0 z-50 flex justify-end max-sm:items-end" {...backdrop}>
			<div
				role="dialog"
				aria-modal="true"
				aria-label={label}
				data-testid={testid}
				data-lh-sheet=""
				onClick={(e) => e.stopPropagation()}
				className={cn(
					"flex h-full w-full flex-col overflow-hidden bg-container-low",
					"sm:w-[440px] sm:max-w-[92vw] sm:rounded-l-xxl sm:pt-[var(--lh-safe-top)] sm:pb-[var(--lh-safe-bottom)] sm:pr-[var(--lh-safe-right)]",
					"max-sm:h-auto max-sm:max-h-[88dvh] max-sm:rounded-t-xxl max-sm:pb-[calc(1rem+var(--lh-safe-bottom))]",
					className,
				)}
			>
				<div className="mx-auto mt-3 h-1 w-9 shrink-0 rounded-full bg-muted-foreground/50 sm:hidden" aria-hidden />
				{children}
			</div>
		</div>
	);
	return typeof document === "undefined" ? sheet : createPortal(sheet, document.body);
}

/** The sheet's own top row: a title, anything under it, and the close button. */
export function SheetHeader({ title, titleClassName, children, onClose, closeLabel, closeTestid }: {
	title: ReactNode;
	titleClassName?: string;
	children?: ReactNode;
	onClose: () => void;
	closeLabel: string;
	closeTestid?: string;
}) {
	return (
		<div className="flex shrink-0 items-start justify-between gap-3 px-5 pt-4 pb-3">
			<div className="min-w-0 flex-1">
				<h2 className={cn("font-ui text-xl font-semibold text-foreground", titleClassName)}>{title}</h2>
				{children}
			</div>
			<button
				type="button"
				aria-label={closeLabel}
				data-testid={closeTestid}
				onClick={onClose}
				className="m3-icon-button m3-target lh-press -mr-2 -mt-1 inline-flex shrink-0 items-center justify-center text-muted-foreground hover:bg-accent hover:text-foreground"
			>
				<XIcon className="size-5" />
			</button>
		</div>
	);
}
