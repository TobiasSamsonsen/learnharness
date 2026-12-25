"use client";

import { useContext, useId, useMemo, useRef, useState } from "react";
import { MaximizeIcon } from "lucide-react";
import { useIsCodeFenceIncomplete } from "streamdown";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import { CopyCorner } from "@/components/md-blocks";
import { MarkdownDisplayOnlyContext } from "@/components/markdown-display";
import { MermaidError } from "@/components/mermaid-error";
import { MERMAID_FONT_SIZE, renderMermaid } from "@/components/mermaid-render";
import { chartSize, useChartFont, useSessionMermaid } from "@/components/session-mermaid";
import { Hint } from "@/components/ui/hint";

// Its own file so the renderer (0.9 MB with the math) loads with the first chart, not with every text (md-blocks.tsx).
/** Mermaid, in the message flow: the bare chart rendered synchronously via pele
 *  (components/mermaid-render.ts, styled by --pele-* CSS tokens), the hover
 *  corner with copy + expand, and the house error fallback. No container
 *  chrome, no zoom pill — zoom/pan lives in the session overlay. While the
 *  fence is still streaming, a quiet skeleton avoids doomed parses. */
export function MermaidInline({ chart, getSource }: { chart: string; getSource: () => string }) {
	const displayOnly = useContext(MarkdownDisplayOnlyContext);
	const chartId = useId();
	const holderRef = useRef<HTMLDivElement>(null);
	const [attempt, setAttempt] = useState(0);
	const overlay = useSessionMermaid();
	const incomplete = useIsCodeFenceIncomplete();
	const { fontFamily: chartFont, fontEpoch } = useChartFont(holderRef);
	const rendered = useMemo(() => {
		if (incomplete) return null;
		void attempt;
		void fontEpoch;
		return renderMermaid(chart, chartFont, `md-${chartId}`);
	}, [chart, incomplete, chartFont, fontEpoch, chartId, attempt]);
	const svg = rendered?.svg ?? null;
	const error = rendered?.error ?? null;
	// The font-parity cap (owner rule, 2026-09-19): express the holder's cap in
	// `em` (natural svg width / 16px base font) while globals.css gives svg.pele
	// `width: 100%`, so diagram text tracks the live session reading font size
	// (including sizes above 16px) and shrinks to fit narrow columns — in SSR
	// and on live font-size changes without an extra effect pass.
	const capEm = useMemo(() => (svg ? chartSize(svg).w / MERMAID_FONT_SIZE : null), [svg]);

	if (incomplete) {
		return (
			<div data-testid="md-mermaid" className="my-4 flex justify-center p-4" aria-busy="true">
				<span className="inline-block size-4 animate-spin rounded-full border border-current border-b-2 text-muted-foreground" />
			</div>
		);
	}
	if (error !== null) {
		return <MermaidError chart={chart} error={error} retry={() => setAttempt((a) => a + 1)} displayOnly={displayOnly} />;
	}
	return (
		// data-streamdown="mermaid" keeps the house CSS hook (the svg
		// width/max-width rules in globals.css) alive for this app-owned block.
		<div data-testid="md-mermaid" data-streamdown="mermaid" data-selection-markdown={displayOnly ? undefined : getSource()} className="group/md relative my-4">
			<div
				ref={holderRef}
				className="mx-auto flex w-full justify-center"
				style={capEm === null ? undefined : { maxWidth: `${capEm}em` }}
				dangerouslySetInnerHTML={{ __html: svg ?? "" }}
			/>
			{!displayOnly && <div className="absolute top-0 right-0 flex items-start gap-0.5">
				<CopyCorner getText={getSource} label="Copy diagram source" />
				{overlay && (
					<Hint
					// Full-screen overlay copy (tooltip wave) — "session view" was
					// internal direction-speak for the same thing.
					label="Open full-screen"
					side="bottom"
				>
<button
						type="button"
						aria-label="Expand diagram"
						data-testid="md-mermaid-expand"
												className="flex size-8 items-center justify-center touch:size-11 rounded-md text-muted-foreground opacity-0 transition-opacity [@media(hover:none)]:opacity-100 hover:bg-accent hover:text-foreground group-hover/md:opacity-100"
						onClick={(e) => {
							blurAfterPointerClick(e);
							overlay.openMermaid(chart);
						}}
					>
						<MaximizeIcon className="size-3.5" />
					</button>
				</Hint>
				)}
			</div>}
		</div>
	);
}
