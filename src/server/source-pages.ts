import * as fs from "node:fs";
import * as fsp from "node:fs/promises";
import { imageMimeType, type LessonMaterial } from "../core/materials.ts";
import type { ViewableSource } from "../core/source-citation.ts";
import { renderOpenPdfPage } from "../agent/subagents/headless.ts";
import { openPdfBytes } from "../agent/subagents/pdf-ops.ts";
import { listMaterials } from "./materials.ts";
import { stores } from "./stores.ts";

/**
 * The learner's own sources, shown a page at a time beside the chat (docs/student-tools.md 5). Only files the material store
 * lists are served, found by id: no path ever comes from the request.
 */

type Result<T> = { ok: true; value: T } | { ok: false; status: number; error: string };
const missing = { ok: false, status: 404, error: "Unknown source" } as const;
const elsewhere = { ok: false, status: 409, error: "This file is on the device it was added on." } as const;

function viewable(owner: string, m: LessonMaterial): ViewableSource {
	return { owner, id: m.id, name: m.name, kind: m.kind, ...(m.pages ? { pages: m.pages } : {}), ...(m.url ? { url: m.url } : {}), ...(m.originalElsewhere ? { elsewhere: true } : {}) };
}

/** What a session can open: its course's sources and its own. Null when the session is unknown. */
export function sessionSources(chatId: string): ViewableSource[] | null {
	const chat = stores.chatStore.getChat(chatId);
	if (!chat) return null;
	const courseId = chat.course?.courseId;
	const course = courseId && stores.courseStore.getCourse(courseId) ? listMaterials(courseId).map((m) => viewable(courseId, m)) : [];
	return [...course, ...listMaterials(chatId).map((m) => viewable(chatId, m))];
}

function find(owner: string, id: string): { material: LessonMaterial; file: string } | null {
	try {
		const material = stores.materialStore.list(owner).find((m) => m.id === id);
		return material ? { material, file: stores.materialStore.filePath(owner, material) } : null;
	} catch {
		return null; // an id that could leave the folder
	}
}

export type SourceContent = { type: "text"; text: string } | { type: "image"; bytes: Uint8Array; mime: string } | { type: "pdf"; pages: number };

const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const MAX_TEXT = 2_000_000;

/** A text or web page as its stored text, an image as it is, a PDF as its page count. */
export async function sourceContent(owner: string, id: string): Promise<Result<SourceContent>> {
	const found = find(owner, id);
	if (!found) return missing;
	if (!fs.existsSync(/* turbopackIgnore: true */ found.file)) return elsewhere;
	const { material, file } = found;
	if (material.kind === "pdf") {
		const pdf = await openPdf(file);
		return pdf.ok ? { ok: true, value: { type: "pdf", pages: pdf.value.doc.numPages } } : pdf;
	}
	if (material.kind === "image") {
		const mime = imageMimeType(material.file);
		if (!IMAGE_TYPES.has(mime)) return { ok: false, status: 415, error: "This picture cannot be shown." };
		return { ok: true, value: { type: "image", bytes: await fsp.readFile(/* turbopackIgnore: true */ file), mime } };
	}
	return { ok: true, value: { type: "text", text: (await fsp.readFile(/* turbopackIgnore: true */ file, "utf8")).slice(0, MAX_TEXT) } };
}

/** One page of a PDF as a picture. */
export async function sourcePage(owner: string, id: string, page: number): Promise<Result<Uint8Array>> {
	const found = find(owner, id);
	if (!found || found.material.kind !== "pdf") return missing;
	if (!fs.existsSync(/* turbopackIgnore: true */ found.file)) return elsewhere;
	const pdf = await openPdf(found.file);
	if (!pdf.ok) return pdf;
	const { doc } = pdf.value;
	if (!Number.isInteger(page) || page < 1 || page > doc.numPages) return { ok: false, status: 404, error: `This file has ${doc.numPages} pages.` };
	try {
		return { ok: true, value: await renderOpenPdfPage(await doc.getPage(page), { dpi: 220, fitLongSide: 2000 }) };
	} catch (e) {
		return { ok: false, status: 500, error: `The page could not be drawn: ${e instanceof Error ? e.message : String(e)}` };
	}
}

type OpenPdf = Awaited<ReturnType<typeof openPdfBytes>>;
interface Held {
	key: string;
	opened: Promise<OpenPdf>;
	timer?: ReturnType<typeof setTimeout>;
}
/** A textbook takes a second to open, and pages are read one after another: the last few stay open for a while. */
const KEEP_OPEN = 2;
const KEEP_MS = 3 * 60_000;
const held: Held[] = [];

function letGo(entry: Held) {
	const at = held.indexOf(entry);
	if (at >= 0) held.splice(at, 1);
	clearTimeout(entry.timer);
	void entry.opened.then((o) => o.task.destroy()).catch(() => {});
}

async function openPdf(file: string): Promise<Result<OpenPdf>> {
	try {
		const stat = await fsp.stat(/* turbopackIgnore: true */ file);
		const key = `${file}|${stat.size}|${stat.mtimeMs}`;
		let entry = held.find((h) => h.key === key);
		if (!entry) {
			entry = { key, opened: fsp.readFile(/* turbopackIgnore: true */ file).then((bytes) => openPdfBytes(new Uint8Array(bytes))) };
			held.push(entry);
			// closing waits for the timer of the oldest: a page of it may still be drawing
			while (held.length > KEEP_OPEN) held.shift()!.timer?.refresh();
		}
		clearTimeout(entry.timer);
		const mine = entry;
		entry.timer = setTimeout(() => letGo(mine), KEEP_MS);
		entry.timer.unref?.();
		try {
			return { ok: true, value: await entry.opened };
		} catch (e) {
			letGo(entry);
			throw e;
		}
	} catch (e) {
		return { ok: false, status: 422, error: `The file could not be opened: ${e instanceof Error ? e.message : String(e)}` };
	}
}
