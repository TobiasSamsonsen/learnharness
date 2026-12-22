"use client";

import { MaximizeIcon, RotateCcwIcon } from "lucide-react";
import { useContext, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { useIsCodeFenceIncomplete } from "streamdown";
import { MermaidError } from "@/components/mermaid-error";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import { labelHtml, labelSvg, measure, type Label } from "@/components/figures/figure-label";
import { FigureLockContext, FigureStage } from "@/components/figures/figure-stage";
import { PALETTE } from "@/components/figures/plot-svg";
import { Hint } from "@/components/ui/hint";
import { cn } from "@/lib/utils";
import { cameraOf, FigureError, parseVectors3d, piecesOf, project3, sceneOf, tickOf, type Camera3d, type Scene3d, type Vec3, type Vectors3dSpec } from "@/src/core";

/**
 * A ```vectors3d figure (owner, 2026-12-22): drawn as plain SVG in the theme's ink, turned by dragging or with the arrow
 * keys. Its slider, when it has one, waits until the problem is concluded (FigureLockContext).
 */

const W = 380;
const H = 320;
/** Room around the axes for the corners of a plane and the labels. */
const MARGIN = 1.42;
const FONT = 15;

export interface View3d { around: number; up: number }
const clampUp = (up: number) => Math.min(89, Math.max(-89, up));
/** The view after a drag of (dx, dy) CSS pixels. Pure. */
export function turned(view: View3d, dx: number, dy: number): View3d {
	return { around: view.around - dx * 0.5, up: clampUp(view.up + dy * 0.5) };
}

const colourOf = (i: number) => PALETTE[1 + (i % (PALETTE.length - 1))]!;

/** The drawing itself, as SVG markup: one string, so a turn is one paint. `measured` sizes a label (the browser's job). Pure
 *  apart from it. */
export function drawScene(scene: Scene3d, camera: Camera3d, measured: (text: string) => Label): string {
	const [lo, hi] = scene.range;
	const scale = Math.min(W, H) / 2 / (Math.max(Math.abs(lo), Math.abs(hi)) * MARGIN);
	const middle = project3([(lo + hi) / 2, (lo + hi) / 2, (lo + hi) / 2], camera);
	const at = (p: Vec3) => { const q = project3(p, camera); return { x: W / 2 + (q.x - middle.x) * scale, y: H / 2 + (q.y - middle.y) * scale }; };
	const n = (v: number) => v.toFixed(1);
	const line = (a: Vec3, b: Vec3, style: string) => { const [p, q] = [at(a), at(b)]; return `<line x1="${n(p.x)}" y1="${n(p.y)}" x2="${n(q.x)}" y2="${n(q.y)}" ${style}/>`; };
	const head = (from: Vec3, to: Vec3, colour: string, size: number) => {
		const [p, q] = [at(from), at(to)];
		const length = Math.hypot(q.x - p.x, q.y - p.y);
		if (length < 1) return `<circle cx="${n(q.x)}" cy="${n(q.y)}" r="3" fill="${colour}"/>`; // seen end-on
		const s = Math.min(size, length);
		const [ux, uy] = [(q.x - p.x) / length, (q.y - p.y) / length];
		const base = { x: q.x - ux * s, y: q.y - uy * s };
		return `<path d="M${n(q.x)} ${n(q.y)}L${n(base.x - uy * s * 0.4)} ${n(base.y + ux * s * 0.4)}L${n(base.x + uy * s * 0.4)} ${n(base.y - ux * s * 0.4)}Z" fill="${colour}"/>`;
	};
	const behind: string[] = [];
	const front: string[] = [];
	const top: string[] = [];
	/** A segment, split where a plane hides a part of it. */
	const segment = (from: Vec3, to: Vec3, style: string) => {
		for (const piece of piecesOf(from, to, scene.planes, camera)) (piece.behind ? behind : front).push(line(piece.from, piece.to, style));
	};
	const placeLabel = (p: Vec3, away: Vec3, text: string, colour: string) => {
		const label = measured(text);
		const [q, o] = [at(p), at(away)];
		const length = Math.hypot(q.x - o.x, q.y - o.y) || 1;
		const reach = 7 + Math.max(label.w, label.h) / 2;
		const x = Math.min(W - label.w - 2, Math.max(2, q.x + ((q.x - o.x) / length) * reach - label.w / 2));
		const y = Math.min(H - label.h - 2, Math.max(2, q.y + (length > 1 ? (q.y - o.y) / length : -1) * reach - label.h / 2));
		// the line's colour, pulled towards the ink: a pale one would not read as text on a light theme
		top.push(`<g style="color:${colour === "inherit" ? colour : `color-mix(in oklab, ${colour} 60%, currentColor)`}">${labelSvg(label, x, y, FONT)}</g>`);
	};

	// the ground, so a turn can be read
	const ticks: number[] = [];
	for (let t = Math.ceil(lo / scene.tick) * scene.tick; t <= hi + 1e-9; t += scene.tick) ticks.push(Math.abs(t) < 1e-9 ? 0 : t);
	const ground = ticks.flatMap((t) => [line([t, lo, 0], [t, hi, 0], 'stroke="currentColor" stroke-opacity="0.09"'), line([lo, t, 0], [hi, t, 0], 'stroke="currentColor" stroke-opacity="0.09"')]);

	const ends: Array<[Vec3, Vec3, string]> = [[[lo, 0, 0], [hi, 0, 0], "$x$"], [[0, lo, 0], [0, hi, 0], "$y$"], [[0, 0, lo], [0, 0, hi], "$z$"]];
	const flat = camera.toward;
	ends.forEach(([from, to, name], axis) => {
		segment(from, to, 'stroke="currentColor" stroke-opacity="0.55" stroke-width="1.2"');
		front.push(`<g opacity="0.7">${head(from, to, "currentColor", 8)}</g>`);
		placeLabel(to, [0, 0, 0], name, "inherit");
		// an axis seen end-on has no room for its numbers
		if (Math.abs(flat[axis]!) > 0.94) return;
		for (const t of ticks) {
			if (t === 0 || t > hi - scene.tick * 0.4) continue;
			const p = [0, 0, 0];
			p[axis] = t;
			const q = at(p as unknown as Vec3);
			front.push(`<circle cx="${n(q.x)}" cy="${n(q.y)}" r="1.6" fill="currentColor" fill-opacity="0.6"/>`);
			if (t < 0 && lo < 0 && hi > 0) continue; // the dots count on; numbers on both halves run into each other
			front.push(`<text x="${n(q.x + (axis === 2 ? -7 : 0))}" y="${n(q.y + (axis === 2 ? 3 : 13))}" text-anchor="${axis === 2 ? "end" : "middle"}" font-size="10" fill="currentColor" fill-opacity="0.6">${Number(t.toPrecision(6))}</text>`);
		}
	});

	const planes = scene.planes.map((plane, i) => {
		const colour = colourOf(4 - (i % 4));
		if (plane.label !== undefined) {
			const corner = plane.corners.reduce((best, c) => (at(c).y < at(best).y ? c : best));
			placeLabel(corner, plane.at, plane.label, colour);
		}
		return `<path d="M${plane.corners.map((c) => { const q = at(c); return `${n(q.x)} ${n(q.y)}`; }).join("L")}Z" fill="${colour}" fill-opacity="0.17" stroke="${colour}" stroke-opacity="0.55"/>`;
	});
	for (const l of scene.lines) {
		segment(l.from, l.to, 'stroke="currentColor" stroke-width="1.8" stroke-opacity="0.85"');
		if (l.label !== undefined) placeLabel(l.to, l.from, l.label, "inherit");
	}
	/** Down to the ground: how high a tip stands. */
	const foot = (p: Vec3, colour: string) => { if (Math.abs(p[2]) > 1e-9) segment(p, [p[0], p[1], 0], `stroke="${colour}" stroke-opacity="0.45" stroke-dasharray="3 3"`); };
	scene.arrows.forEach((arrow, i) => {
		const colour = colourOf(i);
		foot(arrow.to, colour);
		segment(arrow.from, arrow.to, `stroke="${colour}" stroke-width="2.4" stroke-linecap="round"`);
		const last = piecesOf(arrow.from, arrow.to, scene.planes, camera).at(-1)!;
		(last.behind ? behind : front).push(head(arrow.from, arrow.to, colour, 11));
		placeLabel(arrow.to, arrow.from, arrow.label, colour);
	});
	for (const point of scene.points) {
		foot(point.at, "currentColor");
		const q = at(point.at);
		top.push(`<circle cx="${n(q.x)}" cy="${n(q.y)}" r="3.6" fill="currentColor"/>`);
		placeLabel(point.at, [0, 0, 0], point.label, "inherit");
	}
	return [...ground, ...behind, ...planes, ...front, ...top].join("");
}

/** What the figure shows, in words. */
function describe(scene: Scene3d): string {
	const words = [
		...scene.arrows.map((a) => `vector ${a.name}`),
		...scene.points.map((p) => `point ${p.name}`),
		...(scene.lines.length ? [`${scene.lines.length} line${scene.lines.length > 1 ? "s" : ""}`] : []),
		...(scene.planes.length ? [`${scene.planes.length} plane${scene.planes.length > 1 ? "s" : ""}`] : []),
	];
	return `Figure in space: ${words.join(", ")}. Drag or use the arrow keys to turn it.`;
}

interface FigureState { view: View3d; setView: (view: View3d) => void; value: number; /** The slider is not offered. */ still: boolean }

function Drawing({ spec, state, free, className }: { spec: Vectors3dSpec; state: FigureState; /** Enlarged: every direction turns it. */ free: boolean; className?: string }) {
	const { view, setView, value, still } = state;
	const labels = useRef(new Map<string, Label>());
	// KaTeX's fonts change the size of a label: measured again once they are there
	const [fonts, setFonts] = useState(0);
	useEffect(() => {
		let live = true;
		void document.fonts?.ready.then(() => { if (live) { labels.current.clear(); setFonts((v) => v + 1); } });
		return () => { live = false; };
	}, []);
	const scene = useMemo(() => sceneOf(spec, value, still), [spec, value, still]);
	const [html, setHtml] = useState("");
	useEffect(() => {
		// after mount: a label is measured in the page
		setHtml(drawScene(scene, cameraOf(view), (text) => {
			const known = labels.current.get(text);
			if (known) return known;
			const label = measure(labelHtml(text), FONT);
			labels.current.set(text, label);
			return label;
		}));
	}, [scene, view, fonts]);
	const drag = useRef<{ id: number; x: number; y: number; view: View3d } | null>(null);
	const onPointerDown = (e: PointerEvent<SVGSVGElement>) => {
		if (e.button !== 0) return;
		drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, view };
		e.currentTarget.setPointerCapture?.(e.pointerId);
	};
	const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
		const d = drag.current;
		if (!d || d.id !== e.pointerId) return;
		// in the text a finger moving up or down scrolls the page (touch-action), so only the sideways part arrives
		setView(turned(d.view, e.clientX - d.x, e.clientY - d.y));
	};
	const end = () => { drag.current = null; };
	const onKeyDown = (e: KeyboardEvent<SVGSVGElement>) => {
		const step = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] }[e.key];
		if (!step || e.altKey || e.ctrlKey || e.metaKey) return;
		e.preventDefault();
		e.stopPropagation();
		e.nativeEvent.stopPropagation(); // the dock's own arrow keys listen on the document
		setView(turned(view, step[0]!, step[1]!));
	};
	return (
		<svg
			viewBox={`0 0 ${W} ${H}`}
			role="img"
			aria-label={describe(scene)}
			tabIndex={0}
			data-testid="vectors3d-drawing"
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={end}
			onPointerCancel={end}
			onKeyDown={onKeyDown}
			style={{ touchAction: free ? "none" : "pan-y" }}
			className={cn("cursor-grab overflow-visible select-none active:cursor-grabbing", className)}
			dangerouslySetInnerHTML={{ __html: html }}
		/>
	);
}

function SliderRow({ slider, value, onChange }: { slider: NonNullable<Vectors3dSpec["slider"]>; value: number; onChange: (value: number) => void }) {
	const step = tickOf((slider.to - slider.from) / 30); // a round step, about a hundredth of the way
	return (
		<label className="mx-auto flex w-full max-w-sm items-center gap-3 px-2 text-base">
			<span className="w-20 shrink-0 tabular-nums"><i>{slider.name}</i> = {Number(value.toFixed(4))}</span>
			<input
				type="range"
				data-testid="vectors3d-slider"
				min={slider.from}
				max={slider.to}
				step={step}
				value={value}
				onChange={(e) => onChange(Number(e.currentTarget.value))}
				onKeyDown={(e) => e.nativeEvent.stopPropagation()}
				className="lh-touch h-10 min-w-0 flex-1 accent-primary"
			/>
		</label>
	);
}

export function Vectors3dFigure({ source, copy }: { source: string; copy: ReactNode }) {
	const incomplete = useIsCodeFenceIncomplete();
	const locked = useContext(FigureLockContext);
	const [large, setLarge] = useState(false);
	const parsed = useMemo((): { spec: Vectors3dSpec } | { error: string } | null => {
		if (incomplete) return null;
		try {
			const spec = parseVectors3d(source);
			sceneOf(spec);
			return { spec };
		} catch (err) {
			return { error: err instanceof FigureError ? `line ${err.line}: ${err.message}` : err instanceof Error ? err.message : String(err) };
		}
	}, [source, incomplete]);
	const spec = parsed && "spec" in parsed ? parsed.spec : null;
	const [view, setView] = useState<View3d | null>(null);
	const [value, setValue] = useState<number | null>(null);
	if (parsed && "error" in parsed) return <MermaidError chart={source} error={parsed.error} retry={() => {}} />;
	if (!spec) return <div data-testid="md-figure" data-figure="vectors3d" aria-busy className="my-4 flex justify-center p-4"><span className="inline-block size-4 animate-spin rounded-full border border-current border-b-2 text-muted-foreground" /></div>;
	const state: FigureState = { view: view ?? spec.view, setView, value: (locked ? null : value) ?? spec.slider?.start ?? 0, still: locked };
	const slider = spec.slider && !locked ? <SliderRow slider={spec.slider} value={state.value} onChange={setValue} /> : null;
	const moved = view !== null || value !== null;
	const corner = "flex size-6 items-center justify-center rounded-md text-muted-foreground/70 opacity-0 transition-opacity [@media(hover:none)]:size-10 [@media(hover:none)]:opacity-100 hover:bg-accent hover:text-foreground focus-visible:opacity-100 group-hover/md:opacity-100";
	const reset = moved && (
		<Hint label="Back to the first view" side="bottom">
			<button type="button" aria-label="Back to the first view" data-testid="vectors3d-reset" onClick={(e) => { blurAfterPointerClick(e); setView(null); setValue(null); }} className={corner}>
				<RotateCcwIcon className="size-3.5" />
			</button>
		</Hint>
	);
	return (
		<div data-testid="md-figure" data-figure="vectors3d" className="group/md relative my-4">
			<Drawing spec={spec} state={state} free={false} className="mx-auto block h-auto w-full max-w-[420px]" />
			{slider}
			<div className="absolute top-0 right-0 flex items-start gap-0.5">
				{reset}
				{copy}
				<Hint label="Open full-screen" side="bottom">
					<button type="button" aria-label="Enlarge the figure" data-testid="md-figure-expand" onClick={(e) => { blurAfterPointerClick(e); setLarge(true); }} className={corner}>
						<MaximizeIcon className="size-3.5" />
					</button>
				</Hint>
			</div>
			{large && (
				<FigureStage label="Figure" onClose={() => setLarge(false)}>
					<div className="flex h-full w-full flex-col items-center gap-3">
						<Drawing spec={spec} state={state} free className="min-h-0 w-full flex-1" />
						{slider}
					</div>
				</FigureStage>
			)}
		</div>
	);
}
