"use client";

import { useMemo, useRef, useState } from "react";
import { Maximize2Icon, XIcon } from "lucide-react";
import { HostDialog } from "@/components/host-dialog";
import { grow } from "@/components/motion/page-turn";
import { displayInk, SHEET_COLOR, type SheetTone } from "@/components/sketch/sketch-sheet";
import { cn } from "@/lib/utils";
import { boundsOf, sketchStrokePath, type SketchStroke } from "@/src/core";

/**
 * What is being drawn on the tablet, live on the computer (owner, 2026-12-22, G5): small in the corner of the typed page, a row
 * above Check on a phone's width. A tap shows it large.
 */

const PAD = 24;
const paths = new WeakMap<SketchStroke, string>();
const pathOf = (s: SketchStroke): string => {
	let d = paths.get(s);
	if (d === undefined) paths.set(s, (d = sketchStrokePath(s)));
	return d;
};

/** The whole drawing, fitted. Sent strokes are dimmed, as on the page itself. */
export function InkPicture({ strokes, sent = [], tone, small = false, className }: { strokes: readonly SketchStroke[]; sent?: readonly SketchStroke[]; tone: SheetTone; /** Shrunk so far that a pen line needs help to be seen. */ small?: boolean; className?: string }) {
	const box = useMemo(() => {
		const r = boundsOf([...sent, ...strokes]);
		// never magnified past its own size: one short stroke must not fill the frame
		const w = Math.max(320, (r ? r.x1 - r.x0 : 0) + 2 * PAD), h = Math.max(180, (r ? r.y1 - r.y0 : 0) + 2 * PAD);
		const cx = r ? (r.x0 + r.x1) / 2 : 0, cy = r ? (r.y0 + r.y1) / 2 : 0;
		return `${cx - w / 2} ${cy - h / 2} ${w} ${h}`;
	}, [strokes, sent]);
	const ink = (s: SketchStroke, i: number) => {
		const color = displayInk(s.color, tone);
		return <path key={i} d={pathOf(s)} fill={color} {...(small ? { stroke: color, strokeWidth: 1, vectorEffect: "non-scaling-stroke" as const } : {})} />;
	};
	return (
		<svg viewBox={box} role="img" aria-label="Drawing from the tablet" className={cn("block", className)} style={{ backgroundColor: SHEET_COLOR[tone] }}>
			<g opacity={0.45}>{sent.map(ink)}</g>
			{strokes.map(ink)}
		</svg>
	);
}

export function InkPreview({ strokes, sent, tone, row = false }: { strokes: readonly SketchStroke[]; sent?: readonly SketchStroke[]; tone: SheetTone; /** A row above Check (a phone's width) instead of a card. */ row?: boolean }) {
	const [large, setLarge] = useState(false);
	const button = useRef<HTMLButtonElement>(null);
	const frame = useRef<HTMLDivElement>(null);
	const open = () => void grow("in", "part", button.current, () => frame.current, () => setLarge(true));
	const close = () => void grow("out", "part", frame.current, () => button.current, () => setLarge(false));
	return (
		<>
			<button
				ref={button}
				type="button"
				data-testid="ink-preview"
				aria-label="Show the drawing large"
				onClick={open}
				className={cn(
					"lh-press lh-card-enter pointer-events-auto overflow-hidden bg-container text-left",
					row ? "flex w-full items-center gap-3 rounded-2xl p-1.5 pr-4" : "w-72 shrink-0 self-end rounded-[24px] p-1.5 shadow-2xl",
				)}
			>
				<InkPicture small strokes={strokes} sent={sent} tone={tone} className={row ? "h-12 w-20 shrink-0 rounded-xl" : "h-40 w-full rounded-[18px]"} />
				<span className={cn("flex min-w-0 flex-1 items-center justify-between gap-2 text-sm font-semibold", !row && "px-3 py-2")}>
					<span className="truncate">From your tablet</span>
					<Maximize2Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
				</span>
			</button>
			{large && (
				<HostDialog
					open
					onClose={() => { close(); return "closed"; }}
					aria-label="Drawing from the tablet"
					frame={<div ref={frame} data-grown="" data-testid="ink-preview-large" className="flex h-[min(52rem,calc(100dvh-2rem))] w-[min(76rem,calc(100vw-2rem))] flex-col p-2" />}
					backdropProps={{ className: "fixed inset-0 z-50 flex items-center justify-center bg-background/80" }}
				>
					<div className="flex items-center justify-between gap-3 py-1 pr-1 pl-4">
						<h2 className="text-lg font-semibold">From your tablet</h2>
						<button type="button" aria-label="Close" onClick={close} className="m3-icon-button m3-target lh-press inline-flex items-center justify-center text-muted-foreground hover:bg-accent hover:text-foreground"><XIcon className="size-5" /></button>
					</div>
					<InkPicture strokes={strokes} sent={sent} tone={tone} className="min-h-0 w-full flex-1 rounded-[22px]" />
				</HostDialog>
			)}
		</>
	);
}
