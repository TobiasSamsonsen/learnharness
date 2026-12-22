"use client";

import { MessageResponse } from "@/components/ai-elements/message";
import { FigureScope } from "@/components/figures/figure-scope";
import { FitMath } from "@/components/workspace/fit-math";
import { repairMathForDisplay, splitFigures } from "@/src/core";

/**
 * A problem's or a solution's text with its picture in a fixed place, at the top (owner, 2026-12-22, D17): the first figure
 * of a statement, every figure of a solution. One scope holds them together, so a graph still finds the diagram it names.
 */
export function FigureFirst({ text, which }: { text: string; which: "first" | "all" }) {
	const { figures, rest } = splitFigures(text, which);
	return (
		<FigureScope texts={[text]}>
			{figures.length > 0 && (
				<div data-testid="figure-first" className="mb-3 rounded-2xl bg-container px-2 [&_[data-testid=md-figure]]:my-2">
					<MessageResponse className="h-auto">{figures.join("\n\n")}</MessageResponse>
				</div>
			)}
			{rest.trim() !== "" && <FitMath><MessageResponse className="h-auto">{repairMathForDisplay(rest)}</MessageResponse></FitMath>}
		</FigureScope>
	);
}
