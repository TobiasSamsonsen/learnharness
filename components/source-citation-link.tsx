"use client";

import { createContext, useContext, type ReactNode } from "react";
import { MarkdownDisplayOnlyContext } from "@/components/markdown-display";
import { cn } from "@/lib/utils";
import { resolveSource, type ViewableSource } from "@/src/core";

// Apart from the viewer (source-viewer.tsx): the Markdown renderer draws this, and the viewer uses that renderer.

export interface SourceViewer {
	sources: readonly ViewableSource[];
	/** The source and page on screen, so its link can say so. */
	shown: { id: string; page: number } | null;
	open: (source: ViewableSource, page: number, opener: HTMLElement | null) => void;
}
export const SourceViewerContext = createContext<SourceViewer | null>(null);

/** "(name, p. 4)" in the tutor's text. Plain text when no source, or more than one, goes by that name. */
export function SourceCitation({ children, node }: { children?: ReactNode; node?: { properties?: Record<string, unknown> } }) {
	const viewer = useContext(SourceViewerContext);
	const name = String(node?.properties?.dataSourceName ?? "");
	const page = Number(node?.properties?.dataSourcePage ?? 1);
	// a one-line text can stand inside a button: no button in it
	const displayOnly = useContext(MarkdownDisplayOnlyContext);
	const source = viewer && !displayOnly && resolveSource(name, viewer.sources);
	if (!viewer || !source) return <>{children}</>;
	const here = viewer.shown?.id === source.id && viewer.shown.page === page;
	return (
		<button
			type="button"
			data-testid="source-citation"
			aria-label={`Open ${source.name}, page ${page}`}
			aria-pressed={here}
			onClick={(e) => viewer.open(source, page, e.currentTarget)}
			className={cn("inline cursor-pointer rounded-sm text-left text-primary underline decoration-primary/40 underline-offset-[3px] hover:decoration-primary", here && "decoration-primary decoration-2")}
		>
			{children}
		</button>
	);
}
