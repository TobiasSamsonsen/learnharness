/**
 * A lecture note as a page (owner plan, 2026-12-30, docs/lecture-note-text-plan.md): the ink is stored in the order it was written,
 * but it is read by where it stands. This module lays a note's whole ink out in BLOCKS (page-like pieces, cut where the page is
 * empty), decides which blocks need a new reading, and keeps the learner's corrections apart from what was read. Pure.
 */

import type { SketchStroke } from "./contracts/sketch.ts";
import { strokeBox, type Box } from "./lecture-notes.ts";

/** A block is cut before it grows taller than this (world px)… */
export const BLOCK_MAX_HEIGHT = 1100;
/** …at the widest empty gap below this part of it, so a heading stays with what follows it. */
const BLOCK_MIN_PART = 0.4;
/** Ink wider than this is first split into columns, where an empty strip runs down the whole of it. */
export const COLUMN_MAX_WIDTH = 2400;
const COLUMN_GAP = 200;
/** Lines of writing closer than this count as one row. */
const ROW_GAP = 4;

export interface InkBlock {
	box: Box;
	/** In write order. */
	strokes: SketchStroke[];
}

interface Item extends Box {
	stroke: SketchStroke;
	at: number;
}

interface Row {
	y0: number;
	y1: number;
	items: Item[];
}

const boxOf = (items: readonly Item[]): Box => ({
	x0: Math.min(...items.map((t) => t.x0)),
	y0: Math.min(...items.map((t) => t.y0)),
	x1: Math.max(...items.map((t) => t.x1)),
	y1: Math.max(...items.map((t) => t.y1)),
});

/** A ruled margin or divider: one tall, nearly straight line. It says nothing, and it would join every line of writing beside it. */
export function isMarginLine(box: Box): boolean {
	const height = box.y1 - box.y0;
	return height > 700 && box.x1 - box.x0 < height * 0.05;
}

function columnsOf(items: Item[]): Item[][] {
	const all = boxOf(items);
	if (all.x1 - all.x0 <= COLUMN_MAX_WIDTH) return [items];
	const strips: { x0: number; x1: number; items: Item[] }[] = [];
	for (const t of [...items].sort((a, b) => a.x0 - b.x0)) {
		const last = strips[strips.length - 1];
		if (last && t.x0 - last.x1 < COLUMN_GAP) {
			last.x1 = Math.max(last.x1, t.x1);
			last.items.push(t);
		} else strips.push({ x0: t.x0, x1: t.x1, items: [t] });
	}
	const out: typeof strips = [];
	for (const s of strips) {
		const last = out[out.length - 1];
		if (last && s.x1 - last.x0 <= COLUMN_MAX_WIDTH) {
			last.x1 = Math.max(last.x1, s.x1);
			last.items.push(...s.items);
		} else out.push(s);
	}
	return out.map((s) => s.items);
}

function rowsOf(items: readonly Item[]): Row[] {
	const rows: Row[] = [];
	for (const t of [...items].sort((a, b) => a.y0 - b.y0)) {
		const last = rows[rows.length - 1];
		if (last && t.y0 <= last.y1 + ROW_GAP) {
			last.y1 = Math.max(last.y1, t.y1);
			last.items.push(t);
		} else rows.push({ y0: t.y0, y1: t.y1, items: [t] });
	}
	return rows;
}

/** Cut a run of rows into blocks no taller than the limit (a single row may be), each time at the widest gap it can reach. */
function packRows(rows: Row[]): Row[][] {
	const out: Row[][] = [];
	let from = 0;
	while (from < rows.length) {
		const top = rows[from]!.y0;
		let fit = from + 1;
		while (fit < rows.length && rows[fit]!.y1 - top <= BLOCK_MAX_HEIGHT) fit++;
		let cut = fit;
		if (fit < rows.length) {
			let widest = -1;
			for (let k = from + 1; k <= fit; k++) {
				const gap = rows[k]!.y0 - rows[k - 1]!.y1;
				if (rows[k]!.y0 - top >= BLOCK_MAX_HEIGHT * BLOCK_MIN_PART && gap >= widest) {
					widest = gap;
					cut = k;
				}
			}
		}
		out.push(rows.slice(from, cut));
		from = cut;
	}
	return out;
}

/**
 * The note's ink in blocks, in reading order: columns left to right, each top to bottom. `before` are the blocks of the last reading:
 * their cuts are kept where the page is still empty, so ink added in one place does not move every cut below it.
 */
export function layoutBlocks(strokes: readonly SketchStroke[], before: readonly Box[] = []): InkBlock[] {
	const items: Item[] = [];
	strokes.forEach((stroke, at) => {
		const box = strokeBox(stroke.points);
		if (Number.isFinite(box.x0) && !isMarginLine(box)) items.push({ ...box, stroke, at });
	});
	if (items.length === 0) return [];
	const out: InkBlock[] = [];
	for (const column of columnsOf(items)) {
		const span = boxOf(column);
		const cuts = before.filter((b) => b.x0 < span.x1 && b.x1 > span.x0).map((b) => b.y0);
		const runs: Row[][] = [];
		for (const row of rowsOf(column)) {
			const run = runs[runs.length - 1];
			const above = run?.[run.length - 1];
			if (run && above && !cuts.some((y) => y > above.y1 && y <= row.y0)) run.push(row);
			else runs.push([row]);
		}
		for (const rows of runs.flatMap(packRows)) {
			const inside = rows.flatMap((r) => r.items);
			out.push({ box: boxOf(inside), strokes: inside.sort((a, b) => a.at - b.at).map((t) => t.stroke) });
		}
	}
	return out;
}

/** The ink that stands in a block's box now (its picture, for the panel and the tutor). */
export function strokesInBox(strokes: readonly SketchStroke[], box: Box): SketchStroke[] {
	return strokes.filter((s) => {
		const b = strokeBox(s.points);
		if (isMarginLine(b)) return false;
		const x = (b.x0 + b.x1) / 2, y = (b.y0 + b.y1) / 2;
		return x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1;
	});
}

// ─── the text ────────────────────────────────────────────────────────────────

/** One block's text. */
export interface NoteBlock {
	id: string;
	/** A hash of the ink it was read from; "" while the ink that stands there now has not been read. */
	ink: string;
	box: Box;
	/** What was read. */
	text: string;
	/** The learner's own version: it stands in the file instead of `text`, and no reading replaces it. */
	edited?: string;
	/** The learner's version from before the ink changed (or was read again): it waits for their choice between it and `text`. */
	kept?: string;
	/** `kept` covers only a part of this block (a correction from the readings before 2026-12-30): the file shows `text` meanwhile. */
	keptPart?: true;
	at: string;
}

/** The data file beside a lecture's Markdown (`text.json`): where each part came from, and what the learner corrected. */
export interface NoteText {
	v: 1;
	/** The fingerprint of the whole note's ink when it was read. */
	ink: string;
	blocks: NoteBlock[];
	/** When it was read (a correction does not change it). */
	at: string;
}

/** What stands in the file for a block. */
export function blockText(b: Pick<NoteBlock, "text" | "edited" | "kept" | "keptPart">): string {
	return b.kept !== undefined && !b.keptPart ? b.kept : (b.edited ?? b.text);
}

export const NOT_READ = "*[This part of the notes could not be read yet.]*";

/** The lecture as one Markdown file. */
export function noteMarkdown(note: { title: string; date: string }, blocks: readonly NoteBlock[]): string {
	const parts = blocks.map((b) => {
		const text = blockText(b).trim();
		return b.ink === "" ? [text, NOT_READ].filter((t) => t !== "").join("\n\n") : text;
	});
	return `${[`# ${note.title}`, note.date, ...parts.filter((t) => t !== "")].join("\n\n")}\n`;
}

/** A block of the ink as it stands now. */
export interface FreshBlock {
	id: string;
	ink: string;
	box: Box;
}

/** Keep the reading of an unchanged block, or read it; `from` are the blocks that stood in its place. */
export type ReadingStep<T extends FreshBlock> = { block: T; keep: NoteBlock } | { block: T; from: NoteBlock[] };

function overlap(a: Box, b: Box): number {
	const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
	const h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
	return w >= 0 && h >= 0 ? (w + 1) * (h + 1) : 0;
}

/** Which blocks to read: those whose ink changed, and those the learner asked for (`force`: ids of blocks as last read, or all). */
export function planReading<T extends FreshBlock>(before: readonly NoteBlock[], now: readonly T[], force: ReadonlySet<string> | "all" | null = null): ReadingStep<T>[] {
	const left = new Set(before);
	const steps = now.map((block): ReadingStep<T> => {
		const same = [...left].find((b) => b.ink !== "" && b.ink === block.ink);
		if (!same) return { block, from: [] };
		left.delete(same);
		return force === "all" || force?.has(same.id) ? { block, from: [same] } : { block, keep: { ...same, box: block.box } };
	});
	for (const b of left) {
		let best: { from: NoteBlock[] } | null = null;
		let most = 0;
		for (const s of steps) {
			const area = "from" in s ? overlap(b.box, s.block.box) : 0;
			if (area > most && "from" in s) [best, most] = [s, area];
		}
		best?.from.push(b);
	}
	return steps;
}

const joined = (from: readonly NoteBlock[]) => from.map((b) => blockText(b).trim()).filter((t) => t !== "").join("\n\n");
const corrected = (b: NoteBlock) => b.edited !== undefined || b.kept !== undefined;

/** A block after its reading. What the learner had corrected in its place is kept, for them to choose. */
export function readBlock(block: FreshBlock, from: readonly NoteBlock[], text: string, at: string): NoteBlock {
	const out: NoteBlock = { id: block.id, ink: block.ink, box: block.box, text, at };
	if (!from.some(corrected)) return out;
	const parts = from.every((b) => b.keptPart);
	const kept = parts ? from.map((b) => b.kept ?? "").join("\n\n").trim() : joined(from);
	if (kept === text.trim()) return out;
	return { ...out, kept, ...(parts ? { keptPart: true as const } : {}) };
}

/** A block that could not be read: what was known of its place stays, marked as not read. */
export function unreadBlock(block: FreshBlock, from: readonly NoteBlock[], at: string): NoteBlock {
	const text = joined(from);
	const base = { id: block.id, ink: "", box: block.box, text, at };
	if (from.length > 0 && from.every((b) => b.keptPart)) return { ...base, kept: from.map((b) => b.kept ?? "").join("\n\n").trim(), keptPart: true };
	return from.some(corrected) ? { ...base, edited: text } : base;
}

/** The learner's version of a block (the same as what was read: no correction). */
export function editBlock(b: NoteBlock, text: string): NoteBlock {
	const { edited: _edited, kept: _kept, keptPart: _part, ...rest } = b;
	return text.trim() === rest.text.trim() ? rest : { ...rest, edited: text };
}

/** The learner's choice between their earlier version and the new reading. */
export function chooseBlock(b: NoteBlock, choice: "mine" | "new"): NoteBlock {
	return editBlock(b, choice === "mine" ? (b.kept ?? blockText(b)) : b.text);
}

// ─── headings ────────────────────────────────────────────────────────────────

export interface NoteSection {
	level: number;
	title: string;
	/** The headings above it and its own, "1) › a)". */
	path: string;
	/** Line numbers in the file, from 0: the heading's own and the first after the section. */
	start: number;
	end: number;
}

/** The headings of a lecture's Markdown (the title line is not one of them). */
export function noteSections(markdown: string): NoteSection[] {
	const lines = markdown.split(/\r?\n/);
	const out: NoteSection[] = [];
	const open: NoteSection[] = [];
	lines.forEach((line, i) => {
		const m = /^(#{2,6})\s+(.+?)\s*$/.exec(line);
		if (!m) return;
		const level = m[1]!.length;
		while (open.length > 0 && open[open.length - 1]!.level >= level) open.pop()!.end = i;
		const section: NoteSection = { level, title: m[2]!, path: [...open.map((s) => s.title), m[2]!].join(" › "), start: i, end: lines.length };
		open.push(section);
		out.push(section);
	});
	return out;
}

const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** The section a tutor names: "1 a", "1) › a)", a heading or a part of one; or the sections it could be. */
export function pickSection(sections: readonly NoteSection[], ref: string): NoteSection | NoteSection[] {
	const r = words(ref);
	if (r === "") return [];
	const tests = [
		(s: NoteSection) => words(s.path) === r,
		(s: NoteSection) => words(s.title) === r || words(s.path).endsWith(` ${r}`),
		(s: NoteSection) => words(s.path).includes(r),
	];
	for (const test of tests) {
		const hits = sections.filter(test);
		if (hits.length === 1) return hits[0]!;
		if (hits.length > 1) return hits;
	}
	return [];
}
