/**
 * Vectors in space (owner, 2026-12-22, round 2 step 5). PURE, browser-safe.
 *
 * The ```vectors3d fence: vectors, points, lines and planes, with at most one value on a slider. Parsed and computed here,
 * drawn and turned by components/figures/vectors3d-figure.tsx.
 *
 *   vector u = (1, 0, 2)
 *   vector v = (0, 2, 1)
 *   point P = (1, 1, 1)
 *   plane span u v  "$V$"
 *   line P along u
 *   slider k = 1 from -3 to 3
 *   vector w = (1, k, 2k); from P
 */

import { evaluate, freeVars, isReservedName, parseExpr, type Expr } from "./expr.ts";
import { FigureError, IDENT, onLine, parseRange, splitTopLevel, statements } from "./lines.ts";

export type Vec3 = readonly [number, number, number];
type Coords = readonly [Expr, Expr, Expr];

export type Item3d =
	| { kind: "vector"; name: string; at: Coords; from?: string; line: number; label?: string }
	| { kind: "point"; name: string; at: Coords; line: number; label?: string }
	| { kind: "line"; through: string; along: string; line: number; label?: string }
	| { kind: "plane"; span: readonly [string, string]; at?: string; line: number; label?: string }
	| { kind: "plane"; normal: string; at: string; line: number; label?: string };

export interface Slider3d {
	name: string;
	start: number;
	from: number;
	to: number;
}

export interface Vectors3dSpec {
	items: Item3d[];
	slider?: Slider3d;
	range?: [number, number];
	/** Degrees: around the z axis, then up from the ground plane. */
	view: { around: number; up: number };
}

const KEYWORDS = ["vector", "point", "line", "plane", "slider", "range", "view"];
const NUMBER = "-?\\d*\\.?\\d+";
const NAME = "[A-Za-z_][A-Za-z0-9_]*";
export const DEFAULT_VIEW_3D = { around: 35, up: 20 };

function coords(text: string, line: number, what: string): Coords {
	const inner = /^\(([\s\S]+)\)$/.exec(text.trim())?.[1];
	const parts = inner ? splitTopLevel(inner) : [];
	if (parts.length !== 3) throw new FigureError(line, `${what} needs three coordinates, e.g. (1, 0, 2)`);
	// 2k is how it is written by hand
	return parts.map((p) => onLine(line, () => parseExpr(p.replace(/(\d)\s*(?=[A-Za-z_(])/g, "$1*")), what)) as unknown as Coords;
}

export function parseVectors3d(source: string): Vectors3dSpec {
	const items: Item3d[] = [];
	const names = new Map<string, "vector" | "point">();
	let slider: Slider3d | undefined;
	let range: [number, number] | undefined;
	let view = DEFAULT_VIEW_3D;
	const sts = statements(source);
	for (const st of sts) {
		const kw = st.text.split(/\s+/, 1)[0]!;
		const [body = "", ...options] = splitTopLevel(st.text.slice(kw.length).trim(), ";");
		const label = st.label !== undefined ? { label: st.label } : {};
		if (!KEYWORDS.includes(kw)) throw new FigureError(st.line, `unknown statement "${kw}": a line starts with one of ${KEYWORDS.join(", ")}`);
		const option = (word: string): string | undefined => {
			const found = options.find((o) => o.startsWith(`${word} `));
			return found?.slice(word.length).trim();
		};
		const allowed = kw === "vector" ? "from" : kw === "plane" ? "at" : null;
		for (const o of options) if (!allowed || !o.startsWith(`${allowed} `)) throw new FigureError(st.line, `"; ${o}" does not belong on a ${kw} line`);
		switch (kw) {
			case "vector":
			case "point": {
				const m = new RegExp(`^(${NAME})\\s*=\\s*(.+)$`).exec(body);
				if (!m) throw new FigureError(st.line, `${kw} must be "${kw} <name> = (x, y, z)"`);
				if (names.has(m[1]!) || m[1] === "origin") throw new FigureError(st.line, `the name ${m[1]} is used twice`);
				names.set(m[1]!, kw);
				const from = option("from");
				items.push({ kind: kw, name: m[1]!, at: coords(m[2]!, st.line, `${kw} ${m[1]}`), ...(from ? { from } : {}), line: st.line, ...label } as Item3d);
				break;
			}
			case "line": {
				const m = new RegExp(`^(${NAME})\\s+along\\s+(${NAME})$`).exec(body);
				if (!m) throw new FigureError(st.line, 'line must be "line <point> along <vector>"');
				items.push({ kind: "line", through: m[1]!, along: m[2]!, line: st.line, ...label });
				break;
			}
			case "plane": {
				const span = new RegExp(`^span\\s+(${NAME})\\s+(${NAME})$`).exec(body);
				const normal = new RegExp(`^normal\\s+(${NAME})\\s+at\\s+(${NAME})$`).exec(body);
				const at = option("at");
				if (span) items.push({ kind: "plane", span: [span[1]!, span[2]!], ...(at ? { at } : {}), line: st.line, ...label });
				else if (normal) items.push({ kind: "plane", normal: normal[1]!, at: normal[2]!, line: st.line, ...label });
				else throw new FigureError(st.line, 'plane must be "plane span <vector> <vector>" or "plane normal <vector> at <point>"');
				break;
			}
			case "slider": {
				if (slider) throw new FigureError(st.line, "a figure has at most one slider");
				const m = new RegExp(`^(${NAME})\\s*=\\s*(${NUMBER})\\s+from\\s+(${NUMBER})\\s+to\\s+(${NUMBER})$`).exec(body);
				if (!m) throw new FigureError(st.line, 'slider must be "slider <name> = <start> from <lowest> to <highest>"');
				const [start, from, to] = [Number(m[2]), Number(m[3]), Number(m[4])];
				if (isReservedName(m[1]!)) throw new FigureError(st.line, `"${m[1]}" is reserved`);
				if (!(from < to) || start < from || start > to) throw new FigureError(st.line, "the slider's start must lie between its lowest and highest value");
				slider = { name: m[1]!, start, from, to };
				break;
			}
			case "range": range = parseRange(body, st.line, "range"); break;
			case "view": {
				const m = new RegExp(`^(${NUMBER})\\s+(${NUMBER})$`).exec(body);
				if (!m) throw new FigureError(st.line, 'view must be two angles, e.g. "view 35 20"');
				view = { around: Number(m[1]), up: Math.min(89, Math.max(-89, Number(m[2]))) };
				break;
			}
		}
	}
	if (items.length === 0) throw new FigureError(sts[0]?.line ?? 1, "the figure needs at least one vector, point, line or plane");
	const need = (name: string, kind: "vector" | "point", line: number) => {
		if (kind === "point" && name === "origin") return;
		if (!IDENT.test(name) || names.get(name) !== kind) throw new FigureError(line, `there is no ${kind} ${name}`);
	};
	for (const item of items) {
		if (item.kind === "vector" && item.from) need(item.from, "point", item.line);
		if (item.kind === "line") { need(item.through, "point", item.line); need(item.along, "vector", item.line); }
		if (item.kind === "plane" && "span" in item) { for (const v of item.span) need(v, "vector", item.line); if (item.at) need(item.at, "point", item.line); }
		if (item.kind === "plane" && "normal" in item) { need(item.normal, "vector", item.line); need(item.at, "point", item.line); }
		if (item.kind === "vector" || item.kind === "point") {
			for (const v of item.at.flatMap((e) => [...freeVars(e)])) {
				if (v !== slider?.name) throw new FigureError(item.line, `"${v}" is not a number or the slider's name`);
			}
		}
	}
	return { items, ...(slider ? { slider } : {}), ...(range ? { range } : {}), view };
}

// ─── the scene ───────────────────────────────────────────────────────────────

export interface Scene3d {
	/** Every axis runs over this; planes and lines are cut to the cube it spans. */
	range: [number, number];
	/** The distance between two ticks. */
	tick: number;
	arrows: Array<{ name: string; label: string; from: Vec3; to: Vec3 }>;
	points: Array<{ name: string; label: string; at: Vec3 }>;
	lines: Array<{ label?: string; from: Vec3; to: Vec3 }>;
	planes: Array<{ label?: string; at: Vec3; normal: Vec3; corners: Vec3[] }>;
}

export const add3 = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub3 = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale3 = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot3 = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross3 = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const length3 = (a: Vec3): number => Math.sqrt(dot3(a, a));
const ORIGIN: Vec3 = [0, 0, 0];
const TINY = 1e-9;

/** 1, 2 or 5 times a power of ten: about three ticks from the origin to the end of an axis. */
export function tickOf(reach: number): number {
	const raw = reach / 3;
	const power = 10 ** Math.floor(Math.log10(raw));
	return [1, 2, 5, 10].map((m) => m * power).find((t) => t >= raw - TINY)!;
}

/** The part of a line inside the cube, or null when it misses it. */
export function clipLine(through: Vec3, along: Vec3, [lo, hi]: readonly [number, number]): [Vec3, Vec3] | null {
	let from = -Infinity;
	let to = Infinity;
	for (let i = 0; i < 3; i++) {
		const p = through[i]!;
		const d = along[i]!;
		if (Math.abs(d) < TINY) {
			if (p < lo - TINY || p > hi + TINY) return null;
			continue;
		}
		const [a, b] = [(lo - p) / d, (hi - p) / d].sort((x, y) => x - y) as [number, number];
		from = Math.max(from, a);
		to = Math.min(to, b);
	}
	return Number.isFinite(from) && Number.isFinite(to) && to - from > TINY ? [add3(through, scale3(along, from)), add3(through, scale3(along, to))] : null;
}

/** The polygon a plane cuts out of the cube, its corners in order; [] when it misses it. */
export function clipPlane(at: Vec3, normal: Vec3, [lo, hi]: readonly [number, number]): Vec3[] {
	const n = scale3(normal, 1 / length3(normal));
	const side = (p: Vec3) => dot3(n, sub3(p, at));
	const corners: Vec3[] = [];
	const push = (p: Vec3) => { if (!corners.some((c) => length3(sub3(c, p)) < 1e-6)) corners.push(p); };
	const ends = [lo, hi] as const;
	for (let axis = 0; axis < 3; axis++) {
		for (const a of ends) for (const b of ends) {
			const edge = (t: number): Vec3 => { const p = [a, a, a]; p[axis] = t; p[(axis + 1) % 3] = a; p[(axis + 2) % 3] = b; return p as unknown as Vec3; };
			const [p, q] = [edge(lo), edge(hi)];
			const [sp, sq] = [side(p), side(q)];
			if (Math.abs(sp) < TINY) push(p);
			if (Math.abs(sq) < TINY) push(q);
			if (sp * sq < -TINY * TINY && Math.abs(sp) >= TINY && Math.abs(sq) >= TINY) push(add3(p, scale3(sub3(q, p), sp / (sp - sq))));
		}
	}
	if (corners.length < 3) return [];
	const middle = scale3(corners.reduce(add3, ORIGIN), 1 / corners.length);
	const u = sub3(corners[0]!, middle);
	const v = cross3(n, u);
	const angle = (p: Vec3) => Math.atan2(dot3(sub3(p, middle), v) / length3(v), dot3(sub3(p, middle), u) / length3(u));
	return corners.sort((a, b) => angle(a) - angle(b));
}

const texName = (name: string) => name.replace(/^([A-Za-z]+)_?(\d+)$/, "$1_{$2}");

/** Everything the figure draws, at one value of its slider. Throws FigureError for a figure that cannot be drawn there.
 *  `still`: the slider is not offered, so the axes need not leave room for its other values. */
export function sceneOf(spec: Vectors3dSpec, value: number = spec.slider?.start ?? 0, still = false): Scene3d {
	const at = (k: number) => {
		const vars = spec.slider ? { [spec.slider.name]: k } : {};
		const vectors = new Map<string, Vec3>();
		const points = new Map<string, Vec3>([["origin", ORIGIN]]);
		for (const item of spec.items) {
			if (item.kind !== "vector" && item.kind !== "point") continue;
			const p = onLine(item.line, () => item.at.map((e) => evaluate(e, vars))) as unknown as Vec3;
			if (!p.every(Number.isFinite)) throw new FigureError(item.line, `${item.name} has no finite coordinates${spec.slider ? ` at ${spec.slider.name} = ${k}` : ""}`);
			(item.kind === "vector" ? vectors : points).set(item.name, p);
		}
		return { vectors, points };
	};
	// The axes stand still while the slider moves: they cover both its ends.
	const reach = Math.max(1, ...[value, ...(spec.slider && !still ? [spec.slider.from, spec.slider.to] : [])].flatMap((k) => {
		const { vectors, points } = at(k);
		const tips = spec.items.flatMap((i): Vec3[] => (i.kind === "vector" ? [add3(points.get(i.from ?? "origin")!, vectors.get(i.name)!)] : []));
		return [...tips, ...points.values()].flatMap((p) => p.map(Math.abs));
	}));
	const tick = spec.range ? tickOf(Math.max(...spec.range.map(Math.abs))) : tickOf(reach);
	const end = Math.ceil((reach * 1.12) / tick) * tick;
	const range: [number, number] = spec.range ?? [-end, end];
	const { vectors, points } = at(value);
	const scene: Scene3d = { range, tick, arrows: [], points: [], lines: [], planes: [] };
	for (const item of spec.items) {
		const label = item.label !== undefined ? { label: item.label } : {};
		if (item.kind === "vector") {
			const from = points.get(item.from ?? "origin")!;
			scene.arrows.push({ name: item.name, label: item.label ?? `$\\vec{${texName(item.name)}}$`, from, to: add3(from, vectors.get(item.name)!) });
		} else if (item.kind === "point") {
			scene.points.push({ name: item.name, label: item.label ?? `$${texName(item.name)}$`, at: points.get(item.name)! });
		} else if (item.kind === "line") {
			const along = vectors.get(item.along)!;
			if (length3(along) < TINY) throw new FigureError(item.line, `${item.along} is the zero vector: it gives no direction`);
			const cut = clipLine(points.get(item.through)!, along, range);
			if (cut) scene.lines.push({ ...label, from: cut[0], to: cut[1] });
		} else {
			const p = points.get(item.at ?? "origin")!;
			const normal = "normal" in item ? vectors.get(item.normal)! : cross3(vectors.get(item.span[0])!, vectors.get(item.span[1])!);
			// two parallel vectors span no plane: with a slider that is one of the things to discover
			if (length3(normal) < TINY) {
				if (spec.slider) continue;
				throw new FigureError(item.line, "span" in item ? `${item.span.join(" and ")} are parallel: they span no plane` : `${item.normal} is the zero vector: it is no normal`);
			}
			const corners = clipPlane(p, normal, range);
			if (corners.length > 0) scene.planes.push({ ...label, at: p, normal, corners });
		}
	}
	return scene;
}

// ─── the projection ──────────────────────────────────────────────────────────

export interface Camera3d {
	/** To the right, up, and towards the reader. */
	right: Vec3;
	up: Vec3;
	toward: Vec3;
}

/** Straight-on (parallel) projection: equal lengths stay comparable, as in a textbook figure. */
export function cameraOf({ around, up }: { around: number; up: number }): Camera3d {
	const [a, u] = [(around * Math.PI) / 180, (up * Math.PI) / 180];
	return {
		right: [-Math.sin(a), Math.cos(a), 0],
		up: [-Math.sin(u) * Math.cos(a), -Math.sin(u) * Math.sin(a), Math.cos(u)],
		toward: [Math.cos(u) * Math.cos(a), Math.cos(u) * Math.sin(a), Math.sin(u)],
	};
}

/** A point on the paper: x to the right, y down. */
export function project3(p: Vec3, camera: Camera3d): { x: number; y: number } {
	return { x: dot3(p, camera.right), y: -dot3(p, camera.up) };
}

/** A segment cut where it passes through a plane, each piece marked when a plane stands before it. */
export function piecesOf(from: Vec3, to: Vec3, planes: Scene3d["planes"], camera: Camera3d): Array<{ from: Vec3; to: Vec3; behind: boolean }> {
	const cuts = planes.flatMap((plane) => {
		const [a, b] = [dot3(plane.normal, sub3(from, plane.at)), dot3(plane.normal, sub3(to, plane.at))];
		return a * b < 0 ? [a / (a - b)] : [];
	}).filter((t) => t > 1e-6 && t < 1 - 1e-6).sort((x, y) => x - y);
	const stops = [0, ...cuts, 1];
	const point = (t: number) => add3(from, scale3(sub3(to, from), t));
	return stops.slice(1).map((t, i) => {
		const [p, q] = [point(stops[i]!), point(t)];
		const middle = scale3(add3(p, q), 0.5);
		const behind = planes.some((plane) => {
			const side = dot3(plane.normal, sub3(middle, plane.at));
			return Math.abs(side) > 1e-9 && side * dot3(plane.normal, camera.toward) < 0;
		});
		return { from: p, to: q, behind };
	});
}

// ─── what others read off it ─────────────────────────────────────────────────

const num = (v: number) => String(Number(v.toFixed(3)));

/** The figure in sentences, for a model that cannot see it. */
export function vectors3dFacts(source: string): string[] {
	const spec = parseVectors3d(source);
	const scene = sceneOf(spec);
	const tuple = (p: Vec3) => `(${p.map(num).join(", ")})`;
	return [
		...(spec.slider ? [`is shown at ${spec.slider.name} = ${num(spec.slider.start)}`] : []),
		...scene.arrows.map((a) => `vector ${a.name} = ${tuple(sub3(a.to, a.from))}${length3(a.from) > 0 ? ` from ${tuple(a.from)}` : ""}`),
		...scene.points.map((p) => `point ${p.name} = ${tuple(p.at)}`),
		...scene.planes.map((p) => `a plane through ${tuple(p.at)} with normal ${tuple(p.normal)}`),
	];
}
