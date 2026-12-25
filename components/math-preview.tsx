"use client";

import { RichText } from "@/components/rich-text";
import { cn } from "@/lib/utils";
import { hasPlainMath, typedMathSource } from "@/src/core";

/** What is being typed, shown as maths under its field (docs/student-tools.md 7). Nothing while there is no maths in it. */
export function MathPreview({ text, className }: { text: string; className?: string }) {
	const lines = text.split(/\r?\n/).filter((line) => line.trim() !== "");
	if (!lines.some(hasPlainMath)) return null;
	return (
		<div data-testid="math-preview" aria-hidden className={cn("pointer-events-none grid max-h-32 min-w-0 gap-1 overflow-auto text-muted-foreground", className)}>
			{lines.map((line, i) => <RichText key={i} className="[--lh-prose-size:1em] [&_p]:my-0">{typedMathSource(line)}</RichText>)}
		</div>
	);
}
