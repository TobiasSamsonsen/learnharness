/**
 * The whole-document index (digest.json) as the lookup tools use it: digestIndexLines matching rules, readMaterialDigest's
 * null cases, digestPdfMaterial end to end on the committed PDF fixture (one scripted model reply, then reuse with no
 * model call), and material_search's "Index of terms" block. No network; LH_DATA_DIR isolates the store.
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { createFauxCore, fauxAssistantMessage } from "@earendil-works/pi-ai";
import type { DigestTerm, MaterialDigest, TermOccurrence, TermTier } from "../src/core/contracts/material-digest.ts";
import type { LessonMaterial } from "../src/core/materials.ts";
import type { PiEngine } from "../src/agent/models.ts";
import { tinyPdf } from "./helpers/tiny-pdf.ts";

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "lh-material-index-"));
process.env.LH_DATA_DIR = TMP_DATA;

const { materialStore } = await import("../src/store/materials.ts");
const { materialTools } = await import("../src/agent/tools/materials.ts");
const { digestIndexLines, readMaterialDigest, MATERIAL_DIGEST_FILE } = await import("../src/agent/tools/material-index.ts");
const { digestPdfMaterial, queueMissingDigests, drainDigestQueueForTests } = await import("../src/server/material-digest-run.ts");
const { digestMaterial, MATERIAL_INDEXER_VERSION } = await import("../src/agent/subagents/material-digest.ts");
const { MATERIAL_DIGEST_VERSION } = await import("../src/core/contracts/material-digest.ts");
const { termId } = await import("../src/core/glossary.ts");

const FIXTURE_PDF = path.join(import.meta.dirname, "fixtures", "sample-3page.pdf");
const PROFILE = "## Scope and targets\nForce and motion (p. 2).\n\n## Contents\nNewton's laws (p. 2).";

after(() => fs.rmSync(TMP_DATA, { recursive: true, force: true }));

/** A term entry as digest.json stores it: one occurrence, defined on its page unless `definition` is null. */
function docTerm(
	term: string,
	page: number,
	opts: { tier?: TermTier; aliases?: string[]; symbols?: string[]; definition?: string | null; occurrences?: number[] } = {},
): DigestTerm {
	const tier = opts.tier ?? "supporting";
	const definition = opts.definition === undefined ? `Definition of ${term}.` : opts.definition;
	const definitionPage = definition === null ? null : page;
	const pages = opts.occurrences ?? [page];
	const occurrences: TermOccurrence[] = pages.map((p, i) => ({
		part: 0,
		page: p,
		tier,
		definition: i === 0 ? definition : null,
		definitionPage: i === 0 ? definitionPage : null,
	}));
	return {
		id: termId(term),
		term,
		aliases: opts.aliases ?? [],
		symbols: opts.symbols ?? [],
		page,
		tier,
		definition,
		definitionPage,
		definitionTier: definition === null ? null : tier,
		occurrences,
		occurrenceCount: occurrences.length,
	};
}

/** A hand-built digest: digestIndexLines reads only its terms, the rest follows the contract's shape. */
function digestOf(terms: DigestTerm[]): MaterialDigest {
	return {
		version: MATERIAL_DIGEST_VERSION,
		sourceHash: "sha256:abc",
		converter: "pdfjs",
		converterVersion: "1",
		indexerVersion: MATERIAL_INDEXER_VERSION,
		name: "book.pdf",
		pageCount: 40,
		sourcePageCount: 40,
		batches: [],
		terms,
		concepts: [],
		figures: [],
		profile: PROFILE,
	};
}

/** The model's one reply for a single-part document: notes and the profile in one JSON object. */
function singlePartReply(): string {
	return JSON.stringify({
		summaryBullets: ["Force and mass"],
		terms: [
			{ term: "force", aliases: [], symbols: ["F"], page: 2, tier: "core", definition: "Force equals mass times acceleration.", definitionPage: 2 },
			{ term: "mass", aliases: [], symbols: ["m"], page: 2, tier: "supporting", definition: null, definitionPage: null },
		],
		concepts: [{ name: "Newton's second law", statement: "Force equals mass times acceleration.", page: 2 }],
		figures: [],
		profile: PROFILE,
	});
}

/** A complete() that always answers the same text, counting its calls. */
function fixedModel(reply: string) {
	const calls: { kind: string }[] = [];
	return {
		calls,
		complete: async (request: { kind: string }) => {
			calls.push(request);
			return reply;
		},
	};
}

/** A faux engine answering one reply, counting every model call made through it. */
function countingEngine(reply: string) {
	const faux = createFauxCore({});
	faux.setResponses([fauxAssistantMessage(reply)]);
	const calls = { n: 0 };
	const streamFn: PiEngine["streamFn"] = (...args) => {
		calls.n++;
		return faux.streamSimple(...args);
	};
	return { engine: { model: faux.getModel(), streamFn } as PiEngine, calls };
}

/** Run one tool's execute and return its text. */
async function call(tool: { execute: (...a: never[]) => Promise<unknown> }, args: unknown): Promise<string> {
	const result = (await (tool.execute as (id: string, a: unknown) => Promise<{ content: { text: string }[] }>)("c1", args)) as {
		content: { text: string }[];
	};
	return result.content.map((c) => c.text).join("");
}

describe("digestIndexLines — which terms a query finds", () => {
	const book = (terms: DigestTerm[]) => [{ name: "book.pdf", digest: digestOf(terms) }];

	it("matches a term by its name, ignoring case, and gives the definition, core marker and pages", () => {
		const lines = digestIndexLines(
			book([docTerm("Force", 2, { tier: "core", definition: "Mass times acceleration.", occurrences: [2, 5] })]),
			"FORCE",
		);
		assert.deepEqual(lines, ['[book.pdf, index] Force (core) — "Mass times acceleration." (p. 2); on pp. 2, 5']);
	});

	it("matches by alias or symbol exactly, and leaves out the core marker and the definition when there is none", () => {
		const entries = book([docTerm("Kinetic energy", 7, { aliases: ["KE"], symbols: ["E_k"], definition: null })]);
		assert.deepEqual(digestIndexLines(entries, "KE"), ["[book.pdf, index] Kinetic energy; on pp. 7"]);
		assert.deepEqual(digestIndexLines(entries, "e_k"), ["[book.pdf, index] Kinetic energy; on pp. 7"]);
	});

	it("matches when the query contains a name of at least three characters, or a name contains the query", () => {
		const entries = book([docTerm("Force", 2)]);
		assert.equal(digestIndexLines(entries, "net force on a body").length, 1, "query contains the name");
		assert.equal(digestIndexLines(entries, "forc").length, 1, "name contains the query");
		assert.deepEqual(digestIndexLines(entries, "motor"), [], "no shared containment");
	});

	it("does not let a name shorter than three characters match inside a longer query", () => {
		const entries = book([docTerm("Ox", 4)]);
		assert.deepEqual(digestIndexLines(entries, "boxes"), [], "'ox' is too short to be contained in 'boxes'");
		assert.equal(digestIndexLines(entries, "ox").length, 1, "an exact match still counts");
	});

	it("ignores queries shorter than two characters", () => {
		assert.deepEqual(digestIndexLines(book([docTerm("F", 1)]), "f"), []);
	});

	it("lists each page once, in order of first occurrence, and marks a page list that was cut", () => {
		const many = docTerm("Vector", 1, { occurrences: [5, 2, 5, 9] });
		assert.deepEqual(digestIndexLines(book([many]), "vector"), ["[book.pdf, index] Vector — \"Definition of Vector.\" (p. 1); on pp. 5, 2, 9"]);

		const eight = docTerm("Vector", 1, { occurrences: [1, 2, 3, 4, 5, 6, 7, 8, 9] });
		assert.match(digestIndexLines(book([eight]), "vector")[0]!, /; on pp\. 1, 2, 3, 4, 5, 6, 7, 8, …$/);

		const truncated = { ...docTerm("Vector", 1, { occurrences: [1, 2] }), occurrenceCount: 40 };
		assert.match(digestIndexLines(book([truncated]), "vector")[0]!, /; on pp\. 1, 2, …$/, "more occurrences than stored");
	});

	it("keeps the order of the entries and names each line by its own material; at most twelve lines", () => {
		const first = { name: "a.pdf", digest: digestOf([docTerm("Entropy", 3)]) };
		const second = { name: "b.pdf", digest: digestOf([docTerm("entropy", 9)]) };
		assert.deepEqual(digestIndexLines([first, second], "entropy").map((l) => /\] (\S+)/.exec(l)![1]), ["Entropy", "entropy"]);

		const many = Array.from({ length: 15 }, (_, i) => docTerm(`Wave ${i}`, i + 1));
		const lines = digestIndexLines(book(many), "wave");
		assert.equal(lines.length, 12);
		assert.match(lines[0]!, /^\[book\.pdf, index\] Wave 0 /);
		assert.match(lines[11]!, /^\[book\.pdf, index\] Wave 11 /);
	});

	it("returns nothing when no term matches", () => {
		assert.deepEqual(digestIndexLines(book([docTerm("Force", 2)]), "zymurgy"), []);
	});
});

describe("readMaterialDigest — the stored digest of a material", () => {
	const chat = "chat_read_digest";
	const pdf = materialStore.add(chat, { kind: "pdf", name: "sample.pdf", ext: ".pdf", bytes: fs.readFileSync(FIXTURE_PDF) });
	const digestPath = () => materialStore.auxPath(chat, pdf.id, MATERIAL_DIGEST_FILE);

	it("is null when no digest.json exists", () => {
		assert.equal(readMaterialDigest(chat, pdf.id, materialStore), null);
	});

	it("is null when digest.json is not JSON, or is JSON of another shape", () => {
		fs.mkdirSync(path.dirname(digestPath()), { recursive: true });
		fs.writeFileSync(digestPath(), "{not json");
		assert.equal(readMaterialDigest(chat, pdf.id, materialStore), null);
		fs.writeFileSync(digestPath(), JSON.stringify({ version: MATERIAL_DIGEST_VERSION }));
		assert.equal(readMaterialDigest(chat, pdf.id, materialStore), null);
	});

	it("reads back a digest that the indexer wrote", async () => {
		const model = fixedModel(singlePartReply());
		const digest = await digestMaterial("--- Page 1 ---\n\nIntro.\n\n--- Page 2 ---\n\nForce equals mass times acceleration.\n", {
			complete: model.complete,
			sourceHash: "sha256:test",
			converter: "pdfjs",
			converterVersion: "1",
			name: "sample.pdf",
		});
		fs.writeFileSync(digestPath(), JSON.stringify(digest));
		const read = readMaterialDigest(chat, pdf.id, materialStore);
		assert.ok(read, "the valid digest is read");
		assert.equal(read.sourceHash, "sha256:test");
		assert.deepEqual(read.terms.map((t) => [t.term, t.page]), [["force", 2], ["mass", 2]]);
	});
});

describe("digestPdfMaterial — index one PDF end to end", () => {
	const chat = "chat_digest_run";
	const bytes = fs.readFileSync(FIXTURE_PDF);
	const sourceHash = createHash("sha256").update(bytes).digest("hex");

	it("writes digest.json from one model call, and a second call reuses it with no model call", async () => {
		const pdf = materialStore.add(chat, { kind: "pdf", name: "sample.pdf", ext: ".pdf", bytes });
		const { engine, calls } = countingEngine(singlePartReply());

		const digest = await digestPdfMaterial(chat, pdf, materialStore, { engine, chatId: chat });
		assert.ok(digest, "the digest is returned");
		assert.equal(calls.n, 1, "a three-page document is one part: one call");
		assert.equal(digest.sourceHash, sourceHash);
		assert.equal(digest.converter, "pdfjs");
		assert.equal(digest.sourcePageCount, 3);
		assert.equal(digest.terms.find((t) => t.term === "force")?.page, 2);

		const stored = readMaterialDigest(chat, pdf.id, materialStore);
		assert.ok(stored, "digest.json is written and valid");
		assert.equal(stored.sourceHash, sourceHash);

		const again = await digestPdfMaterial(chat, pdf, materialStore, { engine, chatId: chat });
		assert.equal(calls.n, 1, "the stored digest of the same file is reused: no second model call");
		assert.deepEqual(again?.terms.map((t) => t.term), digest.terms.map((t) => t.term));
	});

	it("returns null for a material that is not a PDF, with no model call", async () => {
		const text = materialStore.add(chat, { kind: "text", name: "notes.md", ext: ".md", bytes: new TextEncoder().encode("# Notes\n") });
		const { engine, calls } = countingEngine(singlePartReply());
		assert.equal(await digestPdfMaterial(chat, text as LessonMaterial, materialStore, { engine, chatId: chat }), null);
		assert.equal(calls.n, 0);
	});

	it("returns null for a PDF with no text layer (a scan), with no model call", async () => {
		const scan = materialStore.add(chat, { kind: "pdf", name: "scan.pdf", ext: ".pdf", bytes: tinyPdf([{ image: true }]) });
		const { engine, calls } = countingEngine(singlePartReply());
		assert.equal(await digestPdfMaterial(chat, scan, materialStore, { engine, chatId: chat }), null);
		assert.equal(calls.n, 0);
		assert.equal(readMaterialDigest(chat, scan.id, materialStore), null, "nothing is stored");
	});
});

describe("material_search — the index block", () => {
	const chat = "chat_index_search";
	const pdf = materialStore.add(chat, { kind: "pdf", name: "sample.pdf", ext: ".pdf", bytes: fs.readFileSync(FIXTURE_PDF) });
	const plain = materialStore.add(chat, { kind: "pdf", name: "plain.pdf", ext: ".pdf", bytes: fs.readFileSync(FIXTURE_PDF) });
	const tools = materialTools({ chatId: chat, store: materialStore });
	const sourceHash = createHash("sha256").update(fs.readFileSync(FIXTURE_PDF)).digest("hex");

	it("has no index block before a digest exists", async () => {
		const out = await call(tools.material_search!, { query: "force", literal: true });
		assert.doesNotMatch(out, /Index of terms/);
		assert.match(out, /\[sample\.pdf, p\. 2\]/);
	});

	it("prepends the matching terms of a searched PDF that has a digest", async () => {
		const model = fixedModel(singlePartReply());
		const digest = await digestMaterial("--- Page 1 ---\n\nIntro.\n\n--- Page 2 ---\n\nForce equals mass times acceleration.\n", {
			complete: model.complete,
			sourceHash,
			converter: "pdfjs",
			converterVersion: "1",
			name: "sample.pdf",
		});
		fs.mkdirSync(path.dirname(materialStore.auxPath(chat, pdf.id, MATERIAL_DIGEST_FILE)), { recursive: true });
		fs.writeFileSync(materialStore.auxPath(chat, pdf.id, MATERIAL_DIGEST_FILE), JSON.stringify(digest));

		const out = await call(tools.material_search!, { query: "force", literal: true });
		assert.match(out, /^Index of terms:\n\[sample\.pdf, index\] force \(core\) — "Force equals mass times acceleration\." \(p\. 2\); on pp\. 2\n/);
		assert.match(out, /\[sample\.pdf, p\. 2\]/, "the passage hits follow the index");
		assert.ok(out.indexOf("Index of terms:") < out.indexOf("[sample.pdf, p. 2]"));
	});

	it("names only the material that has the digest, and omits the block when no term matches", async () => {
		const out = await call(tools.material_search!, { query: "force", literal: true, material: "plain.pdf" });
		assert.doesNotMatch(out, /Index of terms/, "the other PDF has no digest");
		const none = await call(tools.material_search!, { query: "zymurgy" });
		assert.match(none, /No matches/);
		assert.doesNotMatch(none, /Index of terms/);
	});
});

describe("queueMissingDigests and drainDigestQueueForTests — the background queue", () => {
	const chat = "chat_digest_queue";
	const bytes = fs.readFileSync(FIXTURE_PDF);
	const sourceHash = createHash("sha256").update(bytes).digest("hex");
	const digestOf = (m: LessonMaterial) => readMaterialDigest(chat, m.id, materialStore);

	/** A material as the app sees it once its source is read: status "ready". */
	function markReady(m: LessonMaterial): LessonMaterial {
		const next = materialStore.update(chat, m.id, { status: "ready" });
		assert.ok(next, "the material is in the index");
		return next;
	}

	/** A faux engine answering each reply in turn, counting calls and the number of calls not yet finished. */
	function trackingEngine(replies: string[]) {
		const faux = createFauxCore({});
		faux.setResponses(replies.map((r) => fauxAssistantMessage(r)));
		const track = { calls: 0, active: 0, max: 0 };
		const streamFn: PiEngine["streamFn"] = (...args) => {
			track.calls++;
			track.active++;
			track.max = Math.max(track.max, track.active);
			const stream = faux.streamSimple(...args);
			const result = stream.result.bind(stream);
			let ended = false;
			stream.result = () =>
				result().finally(() => {
					if (!ended) {
						ended = true;
						track.active--;
					}
				});
			return stream;
		};
		return { engine: { model: faux.getModel(), streamFn } as PiEngine, track };
	}

	it("indexes a ready PDF that has no digest, then queues nothing on a later call", async () => {
		const pdf = markReady(materialStore.add(chat, { kind: "pdf", name: "sample.pdf", ext: ".pdf", bytes }));
		const { engine, calls } = countingEngine(singlePartReply());
		let reads = 0;
		const model = () => {
			reads++;
			return { engine, chatId: chat };
		};

		queueMissingDigests(chat, [pdf], materialStore, model);
		await drainDigestQueueForTests();
		assert.equal(calls.n, 1, "one model call for the three-page PDF");
		const stored = digestOf(pdf);
		assert.ok(stored, "digest.json is written");
		assert.equal(stored.sourceHash, sourceHash);

		queueMissingDigests(chat, [pdf], materialStore, model);
		await drainDigestQueueForTests();
		assert.equal(calls.n, 1, "the stored digest is kept: no second model call");
		assert.equal(reads, 1, "no job is started for a material that already has a digest");
	});

	it("skips a material whose source file is not on this device, and indexes it once the file appears", async () => {
		const pdf = markReady(materialStore.add(chat, { kind: "pdf", name: "late.pdf", ext: ".pdf", bytes }));
		const file = materialStore.filePath(chat, pdf);
		fs.rmSync(file);
		const { engine, calls } = countingEngine(singlePartReply());
		const model = () => ({ engine, chatId: chat });

		queueMissingDigests(chat, [pdf], materialStore, model);
		await drainDigestQueueForTests();
		assert.equal(calls.n, 0, "no model call while the source is missing");
		assert.equal(digestOf(pdf), null);

		fs.writeFileSync(file, bytes);
		queueMissingDigests(chat, [pdf], materialStore, model);
		await drainDigestQueueForTests();
		assert.equal(calls.n, 1, "the same material is tried again on a later call");
		assert.ok(digestOf(pdf), "digest.json is written once the file is there");
	});

	it("ignores materials that are not ready, and sources that are not PDFs", async () => {
		const reading = materialStore.add(chat, { kind: "pdf", name: "reading.pdf", ext: ".pdf", bytes });
		const text = markReady(
			materialStore.add(chat, { kind: "text", name: "notes.md", ext: ".md", bytes: new TextEncoder().encode("# Notes\n") }),
		);
		const { engine, calls } = countingEngine(singlePartReply());

		queueMissingDigests(chat, [reading, text], materialStore, () => ({ engine, chatId: chat }));
		await drainDigestQueueForTests();
		assert.equal(calls.n, 0, "no model call for either material");
		assert.equal(digestOf(reading), null);
		assert.equal(digestOf(text), null);
	});

	it("does nothing when no model is configured: no digest, and no throw", async () => {
		const pdf = markReady(materialStore.add(chat, { kind: "pdf", name: "nomodel.pdf", ext: ".pdf", bytes }));
		let reads = 0;
		queueMissingDigests(chat, [pdf], materialStore, () => {
			reads++;
			return undefined;
		});
		await drainDigestQueueForTests();
		assert.equal(reads, 1, "the model is read when the job starts");
		assert.equal(digestOf(pdf), null, "nothing is stored");
	});

	it("runs two queued digests one at a time", async () => {
		const a = markReady(materialStore.add(chat, { kind: "pdf", name: "a.pdf", ext: ".pdf", bytes }));
		const b = markReady(materialStore.add(chat, { kind: "pdf", name: "b.pdf", ext: ".pdf", bytes }));
		const { engine, track } = trackingEngine([singlePartReply(), singlePartReply()]);

		queueMissingDigests(chat, [a, b], materialStore, () => ({ engine, chatId: chat }));
		await drainDigestQueueForTests();
		assert.equal(track.calls, 2, "both materials are indexed");
		assert.equal(track.max, 1, "never more than one model call in flight");
		assert.equal(track.active, 0, "every call has finished");
		assert.ok(digestOf(a) && digestOf(b), "both digests are written");
	});
});

void after;
