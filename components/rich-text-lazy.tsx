"use client";

import { Suspense, lazy, type ComponentType, type ReactNode } from "react";
import { cn } from "@/lib/utils";

// Conservative: only skip loading Streamdown/KaTeX when a title or line has
// zero Markdown/LaTeX/HTML/escape syntax characters and is single-line.
const RICH_SYNTAX = /[$\\`*_~[\]<>#|\r\n]|&[a-zA-Z#]/;

export function needsRichText(text: string): boolean {
	return RICH_SYNTAX.test(text);
}

type RichLineProps = { children: unknown; className?: string; prose?: boolean };
type RichTitleProps = { children: string };

let richLineLoaded: ComponentType<RichLineProps> | undefined;
let richTitleLoaded: ComponentType<RichTitleProps> | undefined;

const RichLineAsync = lazy(() =>
	import("@/components/rich-text").then((m) => {
		richLineLoaded = m.RichLine;
		return { default: m.RichLine };
	}),
);

const RichTitleAsync = lazy(() =>
	import("@/components/rich-text").then((m) => {
		richTitleLoaded = m.RichTitle;
		return { default: m.RichTitle };
	}),
);

/** Plain-text fast path for Schedule/home rows; loads Streamdown/KaTeX only when
 * the text actually contains Markdown or math syntax. */
export function LazyRichLine({ children, className, prose = false }: RichLineProps) {
	if (typeof children !== "string") {
		return <span className={cn("min-w-0 truncate", className)}>{children as ReactNode}</span>;
	}
	if (!needsRichText(children)) {
		return (
			<div className={cn("min-w-0", className)} data-rich-line="">
				<span className="block truncate">{children}</span>
			</div>
		);
	}
	const Loaded = richLineLoaded;
	if (Loaded) return <Loaded className={className} prose={prose}>{children}</Loaded>;
	const fallback = (
		<div className={cn("min-w-0", className)} data-rich-line="">
			<span className="block truncate">{children}</span>
		</div>
	);
	return (
		<Suspense fallback={fallback}>
			<RichLineAsync className={className} prose={prose}>{children}</RichLineAsync>
		</Suspense>
	);
}

/** Plain-text fast path for Schedule continue titles; loads Streamdown/KaTeX
 * only when the title actually contains Markdown or math syntax. */
export function LazyRichTitle({ children }: RichTitleProps) {
	if (!needsRichText(children)) return <>{children}</>;
	const Loaded = richTitleLoaded;
	if (Loaded) return <Loaded>{children}</Loaded>;
	return (
		<Suspense fallback={<>{children}</>}>
			<RichTitleAsync>{children}</RichTitleAsync>
		</Suspense>
	);
}
