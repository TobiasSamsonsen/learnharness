/**
 * Sketch answers — the pure half (fork addition, 2026-10-26; contract in
 * contracts/sketch.ts). Browser-safe: the canvas draws its live strokes
 * with the same outline options, and both sides derive the record's
 * SketchRef from one function, so the optimistic card and the persisted
 * record never disagree.
 *
 * The render plan (owner, M1): crop to the strokes' bounding box plus
 * padding, scale so the long edge stays ≤ SKETCH_MAX_EDGE (the >20-images
 * per-request limit — claude-code replays the transcript as one request)
 * and never upscale past 2×, then cut pages taller than that into bands
 * at blank rows. White background, ink as drawn. The server rasterizes
 * each page's SVG for the model; the UI shows the SVG itself.
 */

import { getStroke } from "perfect-freehand";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { ToolResultMessage } from "@earendil-works/pi-ai";
import type { SketchPageInfo, SketchPayload, SketchPhoto, SketchProducer, SketchRef, SketchStroke } from "./contracts/sketch.ts";
import type { LhMarkerMessage } from "./native-messages.ts";

// ─── limits (owner, 2026-10-26) ──────────────────────────────────────────────

export const SKETCH_MAX_STROKES = 3000;
export const SKETCH_MAX_POINTS = 250_000;
/** The strokes' JSON size cap — also bounds the request's memory. */
export const SKETCH_MAX_BYTES = 4_000_000;
/** A photo page's image, base64 (M17): the server normalises a photo to under 4 MB of bytes, so this is the ceiling of what
 *  a payload may carry (and of what a client may send before the server shrinks it). */
export const SKETCH_PHOTO_MAX_DATA = 8_000_000;
/** The smallest long edge a photo is accepted at: below this the handwriting cannot be read. */
export const SKETCH_PHOTO_MIN_EDGE = 600;
/** Long edge of a rendered page, in pixels. */
export const SKETCH_MAX_EDGE = 2000;
/** Pages (bands) one sketch may render to. */
export const SKETCH_MAX_PAGES = 6;
/** Sketch pages one model request carries as images, newest first (owner,
 *  M1 review): older pages ride as text stubs. */
export const SKETCH_MAX_REQUEST_PAGES = 20;
const MAX_UPSCALE = 2;
/** A tiny sketch is enlarged until its long edge reaches this (≤ 2×). */
const MIN_EDGE = 480;
/** A page too big by a little shrinks to fit (down to this share of its
 *  scale) instead of splitting into tiles. */
const MIN_FIT_SCALE = 0.75;
/** Handwriting height, in pixels of the image the model finally sees, below
 *  which it is refused, and from which it reads comfortably (owner, M13;
 *  measured 2026-10-29, docs/android/m13-plan.md; the floor went 16 -> 18 after coloured ink at 14 px read worse than black). */
const FLOOR_GLYPH = 18;
const COMFORT_GLYPH = 20;
/** The most small writing is enlarged to reach COMFORT_GLYPH (the canvas zooms to 8×). */
const MAX_GLYPH_UPSCALE = 8;
/** Tiles a sketch spreads over before it shrinks further (one tile ≈ 5k
 *  visual tokens; the hard cap is SKETCH_MAX_PAGES). */
const PREFERRED_PAGES = 3;
/** Each smaller candidate scale of the tiling search. */
const SCALE_STEP = 0.85;
/** Padding around the strokes' bounding box, in canvas pixels. */
const PAD = 24;
const SKETCH_ID_RE = /^sk_[A-Za-z0-9_-]{8,40}$/;
/** The new-or-edited-ink bracket (kept page): drawn in the left padding.
 *  Magenta, outside the pen palette (owner, M13), so ink never mimics it. */
const BRACKET_COLOR = "#d946ef";
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const PRODUCERS: readonly SketchProducer[] = ["web-canvas", "android-ink", "photo"];
/** The default ink. */
export const SKETCH_INK = "#111111";

/** The outline options — ONE set for the live canvas and the server
 *  render, so what the learner saw is what the model sees. */
export function sketchStrokeOptions(size: number) {
	return { size, thinning: 0.5, smoothing: 0.5, streamline: 0.5, simulatePressure: false, last: true };
}

/** A fresh producer-minted sketch id. */
export function newSketchId(): string {
	return `sk_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
}

/** The label the model reads ahead of each page image. */
export function sketchLabel(id: string, page: number, pages: number): string {
	return `[sketch ${id} · page ${page + 1}/${pages}]`;
}

/** The start of a model-facing sketch label — what identifies a page
 *  whatever form it takes (image or text stub), so claude-code's
 *  fingerprints can hash both alike. */
export const SKETCH_LABEL_RE = /^\[sketch (sk_[A-Za-z0-9_-]{8,40}) · page (\d+)\/(\d+)\]/;

/** A page the model no longer gets as an image: the label, then why.
 *  Every form keeps the label first (SKETCH_LABEL_RE). */
export function sketchStubText(id: string, page: number, pages: number, why: "elided" | "window" | "missing"): string {
	const label = sketchLabel(id, page, pages);
	if (why === "elided") return `${label} — omitted; its confirmed reading is your read_sketch call`;
	if (why === "window") return `${label} (omitted — older than the newest ${SKETCH_MAX_REQUEST_PAGES} sketch pages)`;
	return `${label} (image unavailable)`;
}

/** The sketch a record message carries (a thinking marker's details, or
 *  an answer's graded record), if any. */
export function sketchOfMessage(m: AgentMessage): SketchRef | null {
	const role = (m as { role?: string }).role;
	if (role === "custom") {
		const marker = m as LhMarkerMessage;
		if (marker.customType !== "practice-thinking") return null;
		const sketch = (marker.details as { sketch?: unknown } | null)?.sketch;
		return isSketchRef(sketch) ? sketch : null;
	}
	if (role === "toolResult") {
		const sketch = ((m as ToolResultMessage).details as { sketch?: unknown } | null)?.sketch;
		return isSketchRef(sketch) ? sketch : null;
	}
	return null;
}

// ─── validation ──────────────────────────────────────────────────────────────

/** A payload that breaks the contract (callers map it to their 400). */
export class SketchPayloadError extends Error {}

/** A stroke id or segment id of a lecture note: short and safe for a file name and an ink key. */
const NOTE_ID_RE = /^[A-Za-z0-9_-]{1,24}$/;

/** A fresh stroke id (lecture notes): the draw time and a random tail, so two devices never mint the same one. */
export function newStrokeId(): string {
	return `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** A short fingerprint of what a stroke looks like. The same stroke has the same key on every device, after any number of trips
 *  through JSON; whether it was sent (`fresh`) does not count. Pure. */
export function strokeKey(stroke: Pick<SketchStroke, "size" | "color" | "points">): string {
	const text = `${stroke.size}|${stroke.color ?? ""}|${stroke.points.join(",")}`;
	let a = 0xdeadbeef;
	let b = 0x41c6ce57;
	for (let i = 0; i < text.length; i++) {
		const c = text.charCodeAt(i);
		a = Math.imul(a ^ c, 2654435761);
		b = Math.imul(b ^ c, 1597334677);
	}
	return `${stroke.points.length.toString(36)}-${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}`;
}

/** `strokes` without the ones in `gone` (strokeKey). By look, not by object, since a second device holds copies; each key takes
 *  away one stroke, so a twin drawn later stays. Pure. */
export function withoutStrokes<T extends Pick<SketchStroke, "size" | "color" | "points">>(strokes: readonly T[], gone: readonly string[]): T[] {
	const left = new Map<string, number>();
	for (const k of gone) left.set(k, (left.get(k) ?? 0) + 1);
	return strokes.filter((s) => {
		const k = strokeKey(s);
		const n = left.get(k) ?? 0;
		if (n > 0) left.set(k, n - 1);
		return n === 0;
	});
}

/** Validate ONE stroke (shape and ranges only, no counts or render limits); returns a clean copy. `i` names it in the error. */
export function parseSketchStroke(raw: unknown, i = 0): SketchStroke {
	const s = raw as Record<string, unknown>;
	if (typeof s !== "object" || s === null) throw new SketchPayloadError(`stroke ${i} must be an object`);
	if (typeof s.size !== "number" || !(s.size >= 0.5 && s.size <= 64)) {
		throw new SketchPayloadError(`stroke ${i} size is out of range`);
	}
	if (s.color !== undefined && (typeof s.color !== "string" || !COLOR_RE.test(s.color))) {
		throw new SketchPayloadError(`stroke ${i} color is invalid`);
	}
	const p = s.points;
	if (!Array.isArray(p) || p.length < 3 || p.length % 3 !== 0) {
		throw new SketchPayloadError(`stroke ${i} points must be [x, y, pressure] triples`);
	}
	for (let k = 0; k < p.length; k++) {
		const n = p[k];
		const ok =
			typeof n === "number" &&
			Number.isFinite(n) &&
			(k % 3 === 2 ? n >= 0 && n <= 1 : Math.abs(n) <= 1_000_000);
		if (!ok) throw new SketchPayloadError(`stroke ${i} has an invalid point value`);
	}
	if (s.fresh !== undefined && typeof s.fresh !== "boolean") {
		throw new SketchPayloadError(`stroke ${i} fresh must be a boolean`);
	}
	for (const key of ["id", "seg"] as const) {
		if (s[key] !== undefined && (typeof s[key] !== "string" || !NOTE_ID_RE.test(s[key] as string))) {
			throw new SketchPayloadError(`stroke ${i} ${key} is invalid`);
		}
	}
	const stroke: SketchStroke = { size: s.size, points: p as number[] };
	if (s.color !== undefined) stroke.color = s.color;
	if (s.fresh === true) stroke.fresh = true;
	if (s.id !== undefined) stroke.id = s.id as string;
	if (s.seg !== undefined) stroke.seg = s.seg as string;
	return stroke;
}

/** Validate a wire payload (hand-written: the limits are counts and bytes
 *  no schema expresses). Returns a clean copy; throws SketchPayloadError. */
export function parseSketchPayload(value: unknown): SketchPayload {
	if (typeof value !== "object" || value === null) throw new SketchPayloadError("sketch must be an object");
	const v = value as Record<string, unknown>;
	if (typeof v.id !== "string" || !SKETCH_ID_RE.test(v.id)) throw new SketchPayloadError("sketch id is invalid");
	if (!PRODUCERS.includes(v.producer as SketchProducer)) throw new SketchPayloadError("sketch producer is unknown");
	if (v.producer === "photo") return parsePhotoPayload(v);
	if (!Array.isArray(v.strokes) || v.strokes.length === 0) throw new SketchPayloadError("sketch has no strokes");
	if (v.strokes.length > SKETCH_MAX_STROKES) {
		throw new SketchPayloadError(`sketch has more than ${SKETCH_MAX_STROKES} strokes`);
	}
	let points = 0;
	const strokes: SketchStroke[] = v.strokes.map((raw, i) => {
		const stroke = parseSketchStroke(raw, i);
		points += stroke.points.length / 3;
		return stroke;
	});
	if (points > SKETCH_MAX_POINTS) throw new SketchPayloadError(`sketch has more than ${SKETCH_MAX_POINTS} points`);
	if (JSON.stringify(strokes).length > SKETCH_MAX_BYTES) {
		throw new SketchPayloadError("sketch is larger than 4 MB");
	}
	const payload: SketchPayload = { id: v.id, producer: v.producer as SketchProducer, strokes };
	if (v.newFrom !== undefined) {
		if (!Number.isInteger(v.newFrom) || (v.newFrom as number) < 0 || (v.newFrom as number) >= strokes.length) {
			throw new SketchPayloadError("sketch newFrom is out of range");
		}
		if ((v.newFrom as number) > 0) payload.newFrom = v.newFrom as number;
	}
	planSketch(payload); // a sketch too tall to render is refused here, not at render time
	return payload;
}

/** The bytes of a base64 string's start: enough to read an image's magic number without decoding the whole photo. */
function photoMagic(data: string): "image/png" | "image/jpeg" | null {
	const head = Buffer.from(data.slice(0, 16), "base64");
	if (head.length >= 8 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) return "image/png";
	if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "image/jpeg";
	return null;
}

/** A photo payload (M17): no strokes, one raster page. The server has normalised it already (upright, capped), so what is
 *  checked here is that the facts agree: the type is an image the page store knows, the bytes really are that type, the
 *  size is within the page limit, and nothing stroke-like came with it. */
function parsePhotoPayload(v: Record<string, unknown>): SketchPayload {
	if (v.strokes !== undefined && (!Array.isArray(v.strokes) || v.strokes.length > 0)) throw new SketchPayloadError("a photo carries no strokes");
	if (v.newFrom !== undefined) throw new SketchPayloadError("a photo has no kept page");
	const p = v.photo as Record<string, unknown> | undefined;
	if (typeof p !== "object" || p === null) throw new SketchPayloadError("photo is missing");
	if (p.mimeType !== "image/png" && p.mimeType !== "image/jpeg") throw new SketchPayloadError("photo must be a png or a jpeg");
	const { width, height } = p;
	if (!Number.isInteger(width) || !Number.isInteger(height) || (width as number) < 1 || (height as number) < 1 || (width as number) > SKETCH_MAX_EDGE || (height as number) > SKETCH_MAX_EDGE) {
		throw new SketchPayloadError(`photo must be at most ${SKETCH_MAX_EDGE} px on a side`);
	}
	if (Math.max(width as number, height as number) < SKETCH_PHOTO_MIN_EDGE) throw new SketchPayloadError("photo is too small to read handwriting in");
	if (typeof p.data !== "string" || p.data.length === 0 || p.data.length > SKETCH_PHOTO_MAX_DATA || !/^[A-Za-z0-9+/]+={0,2}$/.test(p.data)) {
		throw new SketchPayloadError("photo data is invalid or larger than 8 MB");
	}
	if (photoMagic(p.data) !== p.mimeType) throw new SketchPayloadError("photo bytes do not match its type");
	const photo: SketchPhoto = { mimeType: p.mimeType as SketchPhoto["mimeType"], width: width as number, height: height as number, data: p.data };
	return { id: v.id as string, producer: "photo", strokes: [], photo };
}

// ─── the render plan ─────────────────────────────────────────────────────────

/** The SVG the UI shows for a photo page: the image, in a box of its own size. */
export function photoPageSvg(photo: SketchPhoto): string {
	return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${photo.width}" height="${photo.height}" viewBox="0 0 ${photo.width} ${photo.height}"><image width="${photo.width}" height="${photo.height}" xlink:href="data:${photo.mimeType};base64,${photo.data}"/></svg>`;
}

/** One planned page: its pixel size and the SVG that draws it. */
export interface SketchPagePlan extends SketchPageInfo {
	svg: string;
}

interface Outlined {
	/** Index in the payload's strokes (empty outlines are skipped). */
	index: number;
	path: string;
	color: string;
	/** New or edited since the last submit (the margin bracket marks it). */
	fresh: boolean;
	minX: number;
	minY: number;
	maxX: number;
	maxY: number;
}

type Axis = "x" | "y";
const lo = (s: Outlined, axis: Axis) => (axis === "x" ? s.minX : s.minY);
const hi = (s: Outlined, axis: Axis) => (axis === "x" ? s.maxX : s.maxY);

const r2 = (n: number) => Math.round(n * 100) / 100;

/** The SVG path of a perfect-freehand outline (its quadratic midpoint form). */
function outlinePath(outline: number[][]): string {
	if (outline.length === 0) return "";
	const parts: (string | number)[] = ["M", r2(outline[0]![0]!), r2(outline[0]![1]!), "Q"];
	for (let i = 0; i < outline.length; i++) {
		const [x0, y0] = outline[i]!;
		const [x1, y1] = outline[(i + 1) % outline.length]!;
		parts.push(r2(x0!), r2(y0!), r2((x0! + x1!) / 2), r2((y0! + y1!) / 2));
	}
	parts.push("Z");
	return parts.join(" ");
}

/** A stroke's perfect-freehand outline polygon (canvas pixels). */
function strokeOutline(s: SketchStroke): number[][] {
	const triples: number[][] = [];
	for (let k = 0; k < s.points.length; k += 3) triples.push([s.points[k]!, s.points[k + 1]!, s.points[k + 2]!]);
	return getStroke(triples, sketchStrokeOptions(s.size));
}

/** A stroke as an SVG path — the live canvas draws this (Path2D), the
 *  server render embeds the same, so the two never drift. */
export function sketchStrokePath(s: SketchStroke): string {
	return outlinePath(strokeOutline(s));
}

/** Is stroke `i` new or edited ink? The per-stroke flag wins; payloads that
 *  only carry the older `newFrom` index rule are read through it. */
function isFresh(payload: SketchPayload, i: number): boolean {
	const flag = payload.strokes[i]?.fresh;
	if (flag !== undefined) return flag;
	return payload.newFrom !== undefined && i >= payload.newFrom;
}

function outlineStrokes(payload: SketchPayload): Outlined[] {
	const out: Outlined[] = [];
	for (const [index, s] of payload.strokes.entries()) {
		const outline = strokeOutline(s);
		if (outline.length === 0) continue;
		let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
		for (const [x, y] of outline) {
			if (x! < minX) minX = x!;
			if (x! > maxX) maxX = x!;
			if (y! < minY) minY = y!;
			if (y! > maxY) maxY = y!;
		}
		out.push({ index, path: outlinePath(outline), color: s.color ?? SKETCH_INK, fresh: isFresh(payload, index), minX, minY, maxX, maxY });
	}
	return out;
}

/** The writing size of a sketch: the 75th percentile of its strokes' long
 *  side. Strokes of single letters sit near it; the odd long underline or
 *  axis stays above it and little dashes below it. It reads a little SMALL
 *  for multi-stroke letters, which only makes the scale floor safer. */
function glyphSize(strokes: readonly Outlined[]): number {
	const sizes = strokes.map((s) => Math.max(s.maxX - s.minX, s.maxY - s.minY)).sort((a, b) => a - b);
	return Math.max(1, sizes[Math.floor((sizes.length - 1) * 0.75)] ?? 1);
}

/** Where to cut a tile that would end at `limit` on `axis`: the middle of
 *  the blank gap nearest the limit within the tile's far half, else the
 *  limit. */
function bandCut(strokes: readonly Outlined[], start: number, limit: number, axis: Axis): number {
	const floor = start + (limit - start) / 2;
	const spans = strokes
		.filter((s) => hi(s, axis) > floor && lo(s, axis) < limit)
		.map((s) => [lo(s, axis), hi(s, axis)] as const)
		.sort((a, b) => a[0] - b[0]);
	let best: number | null = null;
	let reach = floor;
	for (const [a, b] of spans) {
		if (a > reach) best = (reach + a) / 2; // a blank gap between reach and a
		if (b > reach) reach = b;
	}
	if (reach < limit) best = (reach + limit) / 2;
	return best !== null && best > floor ? best : limit;
}

/** [start, end] ranges along `axis` covering [from, to], each at most `max`
 *  long, cut at blank gaps where there is one. Stops growing past the page
 *  limit (the caller refuses such a plan). */
function splitAxis(strokes: readonly Outlined[], from: number, to: number, max: number, axis: Axis): [number, number][] {
	const out: [number, number][] = [];
	let start = from;
	while (to - start > max && out.length <= SKETCH_MAX_PAGES) {
		const cut = bandCut(strokes, start, start + max, axis);
		out.push([start, cut]);
		start = cut;
	}
	out.push([start, to]);
	return out;
}

interface Tile {
	x0: number;
	x1: number;
	y0: number;
	y1: number;
}

/** The tiles of the ink at scale `s`: rows cut at blank rows, then each
 *  row cut at blank columns (reading order: rows top to bottom, each left
 *  to right). A row's columns span that row's own ink. */
function tilesAt(strokes: readonly Outlined[], box: Tile, s: number): Tile[] {
	const max = SKETCH_MAX_EDGE / s;
	const tiles: Tile[] = [];
	for (const [y0, y1] of splitAxis(strokes, box.y0, box.y1, max, "y")) {
		const inRow = strokes.filter((st) => st.maxY >= y0 && st.minY <= y1);
		if (inRow.length === 0) continue;
		const x0 = Math.max(box.x0, Math.min(...inRow.map((st) => st.minX)) - PAD);
		const x1 = Math.min(box.x1, Math.max(...inRow.map((st) => st.maxX)) + PAD);
		for (const [a, b] of splitAxis(inRow, x0, x1, max, "x")) {
			// A wide blank gap leaves tiles with no ink: they are not pages.
			if (inRow.some((st) => st.maxX >= a && st.minX <= b)) tiles.push({ x0: a, x1: b, y0, y1 });
		}
		if (tiles.length > SKETCH_MAX_PAGES) break;
	}
	return tiles;
}

/** A "[" in the left margin of one tile spanning the fresh (new or edited)
 *  ink's rows within it: tells the model which part of the page was just
 *  added or changed. */
function freshBracket(strokes: readonly Outlined[], tile: Tile): string {
	const fresh = strokes.filter((s) => s.fresh && s.maxX >= tile.x0 && s.minX <= tile.x1 && s.maxY >= tile.y0 && s.minY <= tile.y1);
	if (fresh.length === 0) return "";
	const y0 = Math.max(tile.y0, Math.min(...fresh.map((s) => s.minY)) - 4);
	const y1 = Math.min(tile.y1, Math.max(...fresh.map((s) => s.maxY)) + 4);
	if (y1 <= y0) return "";
	const x = tile.x0 + 8;
	const d = `M ${r2(x + 8)} ${r2(y0)} L ${r2(x)} ${r2(y0)} L ${r2(x)} ${r2(y1)} L ${r2(x + 8)} ${r2(y1)}`;
	return `<path d="${d}" fill="none" stroke="${BRACKET_COLOR}" stroke-width="3" stroke-linecap="square"/>`;
}

const planCache = new WeakMap<SketchPayload, SketchPagePlan[]>();

/** The deterministic page plan of a payload (memoized per payload object).
 *
 *  Scale (owner, M13; measured 2026-10-29): handwriting stays readable down
 *  to ~16 px of glyph height in the image the model finally sees (comfortable
 *  from ~20 px), whatever the tile size. So the sketch renders at 1:1 (a tiny
 *  one enlarged), shrinks to one page while the writing stays comfortable,
 *  otherwise tiles in 2D at the largest scale that needs at most
 *  PREFERRED_PAGES tiles (else at most SKETCH_MAX_PAGES), never below the
 *  floor. Throws SketchPayloadError when even the floor does not fit. */
export function planSketch(payload: SketchPayload): SketchPagePlan[] {
const cached = planCache.get(payload);
if (cached) return cached;
if (payload.producer === "photo") {
// one page, the photo itself: no glyph floor, no upscale, no tiles, no new-ink bracket (those are for strokes)
const { photo } = payload;
if (!photo) throw new SketchPayloadError("photo is missing");
const plan: SketchPagePlan[] = [{ width: photo.width, height: photo.height, svg: photoPageSvg(photo) }];
planCache.set(payload, plan);
return plan;
}
	const strokes = outlineStrokes(payload);
	if (strokes.length === 0) throw new SketchPayloadError("sketch has no visible ink");
	const box: Tile = {
		x0: Math.min(...strokes.map((s) => s.minX)) - PAD,
		x1: Math.max(...strokes.map((s) => s.maxX)) + PAD,
		y0: Math.min(...strokes.map((s) => s.minY)) - PAD,
		y1: Math.max(...strokes.map((s) => s.maxY)) + PAD,
	};
	const width = box.x1 - box.x0;
	const height = box.y1 - box.y0;
	// 1:1 canvas pixels read well; a tiny sketch is enlarged (≤ 2×) so its
	// long edge reaches ~MIN_EDGE.
	const long = Math.max(width, height);
	const glyph = glyphSize(strokes);
	// Small WRITING (a canvas zoomed in while it was drawn: the pen's world size shrinks with the zoom) is
	// enlarged until it reads comfortably; the render is vector, so this costs no sharpness.
	const base = Math.max(long < MIN_EDGE ? Math.min(MAX_UPSCALE, MIN_EDGE / long) : 1, Math.min(MAX_GLYPH_UPSCALE, COMFORT_GLYPH / glyph));
	const floor = Math.min(base, FLOOR_GLYPH / glyph);
	const comfort = Math.min(base, COMFORT_GLYPH / glyph);
	let scale = Math.min(base, SKETCH_MAX_EDGE / width, SKETCH_MAX_EDGE / height);
	let tiles: Tile[];
	if (scale >= MIN_FIT_SCALE * base || scale >= comfort) {
		// One image costs far less than two at full scale.
		tiles = [box];
	} else {
		let chosen: { scale: number; tiles: Tile[] } | null = null;
		let fallback: { scale: number; tiles: Tile[] } | null = null;
		const scales: number[] = [];
		for (let s = base; s > floor * 1.001; s *= SCALE_STEP) scales.push(s);
		scales.push(floor);
		for (const s of scales) {
			const t = tilesAt(strokes, box, s);
			if (t.length <= SKETCH_MAX_PAGES && !fallback) fallback = { scale: s, tiles: t };
			if (t.length <= PREFERRED_PAGES) {
				chosen = { scale: s, tiles: t };
				break;
			}
		}
		const pick = chosen ?? fallback;
		if (!pick) {
			throw new SketchPayloadError(
				`sketch is too large to read: it would need more than ${SKETCH_MAX_PAGES} pages even at the smallest readable scale`,
			);
		}
		scale = pick.scale;
		tiles = pick.tiles;
	}
	const plan = tiles.map((tile) => {
		const w = tile.x1 - tile.x0;
		const h = tile.y1 - tile.y0;
		const pw = Math.max(1, Math.round(w * scale));
		const ph = Math.max(1, Math.round(h * scale));
		const inTile = strokes.filter((st) => st.maxX >= tile.x0 && st.minX <= tile.x1 && st.maxY >= tile.y0 && st.minY <= tile.y1);
		const paths = inTile.map((st) => `<path d="${st.path}" fill="${st.color}"/>`).join("");
		const svg =
			`<svg xmlns="http://www.w3.org/2000/svg" width="${pw}" height="${ph}" ` +
			`viewBox="${r2(tile.x0)} ${r2(tile.y0)} ${r2(w)} ${r2(h)}">` +
			`<rect x="${r2(tile.x0)}" y="${r2(tile.y0)}" width="${r2(w)}" height="${r2(h)}" fill="#ffffff"/>` +
			paths +
			freshBracket(strokes, tile) +
			`</svg>`;
		return { width: pw, height: ph, svg };
	});
	planCache.set(payload, plan);
	return plan;
}

/** A stroke's bounding box of its points (page px). Strokes are never edited in place (a thaw or a cut makes new ones), so the
 *  box is cached per stroke object; the point count guards the one case that could go stale. */
const strokeBoundsCache = new WeakMap<SketchStroke, { len: number; minX: number; minY: number; maxX: number; maxY: number }>();
function strokeBounds(s: SketchStroke): { minX: number; minY: number; maxX: number; maxY: number } | null {
	const p = s.points;
	if (p.length < 3) return null;
	const cached = strokeBoundsCache.get(s);
	if (cached && cached.len === p.length) return cached;
	let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
	for (let k = 0; k + 1 < p.length; k += 3) {
		const x = p[k]!, y = p[k + 1]!;
		if (x < minX) minX = x;
		if (x > maxX) maxX = x;
		if (y < minY) minY = y;
		if (y > maxY) maxY = y;
	}
	const bounds = { len: p.length, minX, minY, maxX, maxY };
	strokeBoundsCache.set(s, bounds);
	return bounds;
}

/** A stroke's bounding box of its points (page px), cached per stroke; `null` for a stroke with no point. The canvas culls with it. */
export const sketchStrokeBounds = strokeBounds;

/** Does a pointer (x, y) with radius r touch the stroke? Distance to the
 *  polyline, plus half the stroke's width — the stroke eraser's hit test.
 *  A pointer farther than the reach from the stroke's bounding box cannot touch it, so most strokes of a busy page are
 *  rejected with four comparisons instead of a walk of every segment (the answer is the same either way). */
export function sketchStrokeHit(s: SketchStroke, x: number, y: number, r: number): boolean {
	const reach = r + s.size / 2;
	const b = strokeBounds(s);
	if (b && (x < b.minX - reach || x > b.maxX + reach || y < b.minY - reach || y > b.maxY + reach)) return false;
	const p = s.points;
	let px = p[0]!, py = p[1]!;
	if (Math.hypot(x - px, y - py) <= reach) return true;
	for (let k = 3; k < p.length; k += 3) {
		const qx = p[k]!, qy = p[k + 1]!;
		const dx = qx - px, dy = qy - py;
		const len2 = dx * dx + dy * dy;
		const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - px) * dx + (y - py) * dy) / len2));
		if (Math.hypot(x - (px + t * dx), y - (py + t * dy)) <= reach) return true;
		px = qx;
		py = qy;
	}
	return false;
}

/** Distance from (x, y) to the polyline `path` (flat [x, y, …]; one point is a dot). */
function distToPath(x: number, y: number, path: readonly number[]): number {
	let best = Math.hypot(x - path[0]!, y - path[1]!);
	for (let k = 2; k + 1 < path.length; k += 2) {
		const px = path[k - 2]!, py = path[k - 1]!;
		const dx = path[k]! - px, dy = path[k + 1]! - py;
		const len2 = dx * dx + dy * dy;
		const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - px) * dx + (y - py) * dy) / len2));
		best = Math.min(best, Math.hypot(x - (px + t * dx), y - (py + t * dy)));
	}
	return best;
}

/** The partial ("pixel") eraser (M13): the pieces of `s` left after an eraser
 *  path (flat [x, y, …]) of `radius` passed over it. `null` when the path
 *  never reached the stroke; `[]` when nothing is left. The stroke is walked
 *  at a fine step, the stretches within reach (the radius plus half the
 *  stroke's width, like sketchStrokeHit) are dropped, and each surviving
 *  stretch becomes a stroke of its own: its original points, plus one new
 *  point at each cut so the end sits where the eraser stopped. Pieces of a
 *  single sample are specks and are dropped. */
export function sketchStrokeCut(s: SketchStroke, path: readonly number[], radius: number): SketchStroke[] | null {
	if (path.length < 2) return null;
	const reach = radius + s.size / 2;
	const p = s.points;
	// a quick reject: the stroke's box (grown by the reach) against the path's box
	let sx0 = Infinity, sy0 = Infinity, sx1 = -Infinity, sy1 = -Infinity;
	for (let k = 0; k < p.length; k += 3) {
		sx0 = Math.min(sx0, p[k]!), sx1 = Math.max(sx1, p[k]!);
		sy0 = Math.min(sy0, p[k + 1]!), sy1 = Math.max(sy1, p[k + 1]!);
	}
	let ex0 = Infinity, ey0 = Infinity, ex1 = -Infinity, ey1 = -Infinity;
	for (let k = 0; k + 1 < path.length; k += 2) {
		ex0 = Math.min(ex0, path[k]!), ex1 = Math.max(ex1, path[k]!);
		ey0 = Math.min(ey0, path[k + 1]!), ey1 = Math.max(ey1, path[k + 1]!);
	}
	if (ex1 + reach < sx0 || ex0 - reach > sx1 || ey1 + reach < sy0 || ey0 - reach > sy1) return null;
	// the stroke at a fine step: [x, y, pressure, original?]
	const step = Math.max(1, Math.min(reach / 2, 4));
	const walk: [number, number, number, boolean][] = [[p[0]!, p[1]!, p[2]!, true]];
	for (let k = 3; k < p.length; k += 3) {
		const x0 = p[k - 3]!, y0 = p[k - 2]!, q0 = p[k - 1]!;
		const x1 = p[k]!, y1 = p[k + 1]!, q1 = p[k + 2]!;
		const n = Math.floor(Math.hypot(x1 - x0, y1 - y0) / step);
		for (let i = 1; i <= n; i++) {
			const t = i / (n + 1);
			walk.push([x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, q0 + (q1 - q0) * t, false]);
		}
		walk.push([x1, y1, q1, true]);
	}
	const gone = walk.map(([x, y]) => distToPath(x, y, path) <= reach);
	if (!gone.some(Boolean)) return null;
	const pieces: SketchStroke[] = [];
	const q2 = (n: number) => Math.round(n * 100) / 100;
	let run: [number, number, number, boolean][] = [];
	const flush = () => {
		if (run.length >= 2) {
			const points: number[] = [];
			run.forEach(([x, y, q, orig], i) => {
				// the cut ends are new points; between them only the original ones stay
				if (orig || i === 0 || i === run.length - 1) points.push(q2(x), q2(y), q2(q));
			});
			const piece: SketchStroke = s.color === undefined ? { size: s.size, points } : { size: s.size, color: s.color, points };
			// a lecture note's piece stays in its parent's segment, with an id of its own
			if (s.seg !== undefined) {
				piece.seg = s.seg;
				piece.id = newStrokeId();
			}
			pieces.push(piece);
		}
		run = [];
	};
	walk.forEach((pt, i) => (gone[i] ? flush() : run.push(pt)));
	flush();
	return pieces;
}

/** The newest sketch of the active problem: messages after its pose that
 *  carry one (the kept page — null when none yet). */
export function keptSketchOf(messages: readonly AgentMessage[], problemCallId: string): SketchRef | null {
	let kept: SketchRef | null = null;
	let inProblem = false;
	for (const m of messages) {
		if ((m as { role?: string }).role === "assistant") {
			const content = (m as { content?: unknown }).content;
			if (Array.isArray(content) && content.some((b) => (b as { type?: string; id?: string }).type === "toolCall" && (b as { id?: string }).id === problemCallId)) {
				inProblem = true;
				kept = null;
			}
			continue;
		}
		if (!inProblem) continue;
		const ref = sketchOfMessage(m);
		// a photo is its own answer, never a page the learner draws on (M17)
		if (ref && ref.producer !== "photo") kept = ref;
	}
	return kept;
}

/** The record's view of a payload (pure, deterministic — both sides). */
export function sketchRefOf(payload: SketchPayload): SketchRef {
	const pages = planSketch(payload).map(({ width, height }) => ({ width, height }));
	const pointCount = payload.strokes.reduce((n, s) => n + s.points.length / 3, 0);
	return { id: payload.id, producer: payload.producer, pages, strokeCount: payload.strokes.length, pointCount };
}

/** Is this a well-formed sketch id (the wire's and the record's shape)? */
export function isSketchId(value: unknown): value is string {
	return typeof value === "string" && SKETCH_ID_RE.test(value);
}

/** Is this value a SketchRef (the read-side guard for record details)? */
export function isSketchRef(value: unknown): value is SketchRef {
	if (typeof value !== "object" || value === null) return false;
	const v = value as Partial<SketchRef>;
	return typeof v.id === "string" && SKETCH_ID_RE.test(v.id) && Array.isArray(v.pages);
}

// ─── hint pages (owner, 2026-11-19) ──────────────────────────────────────────

/** The id of the page a lesson hint was written from: sketch-shaped (`sk_` + 16 chars), so read_sketch and the
 *  sketch label machinery take it, and never a real sketch id (those are hex, and "h" is not). One per hint. */
export function hintPageId(toolCallId: string, n: number): string {
	let a = 0x811c9dc5;
	let b = 0x01000193;
	for (let i = 0; i < toolCallId.length; i++) {
		const c = toolCallId.charCodeAt(i);
		a = Math.imul(a ^ c, 0x01000193) >>> 0;
		b = Math.imul(b + c, 0x85ebca6b) >>> 0;
	}
	return `sk_h${a.toString(16).padStart(8, "0")}${b.toString(16).padStart(8, "0").slice(0, 7)}_${n}`;
}

const HINT_PAGE_ID_RE = /^sk_h[0-9a-f]{15}_[1-9]$/;
/** Is this the id of a hint page (not a sketch the learner sent)? */
export function isHintPageId(value: unknown): value is string {
	return typeof value === "string" && HINT_PAGE_ID_RE.test(value);
}

/** The name a hint's page files are kept under (store/sketches.ts saveHintPage). */
export function hintPageName(toolCallId: string, n: number): string {
	return `${toolCallId.replace(/[^A-Za-z0-9_-]/g, "_")}_hint${n}`;
}

/** What the tutor reads on the first page of a hint page (owner-approved wording, 2026-11-19). */
export function hintPageNote(n: number, count: number): string {
	return ` This page shows the learner's work at the moment they took hint ${n} of ${count}, before any change they made after it (the answer's own page may already be fixed). Record what it shows with read_sketch, using this id, in this reply and before you respond: exactly what is written, errors included, never corrected. It is not an answer: do not grade it or reply to it, and a doubt in it does not stop the turn.`;
}
