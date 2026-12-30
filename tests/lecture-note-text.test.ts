/**
 * What the tutor has of a lecture note (owner plans, 2026-11-19 and 2026-12-30): the prompt index, the lookup, the reading of a note
 * with the scripted model, when it is read, corrections, the two tools and the course-session wiring. Deterministic: no network,
 * LH_DATA_DIR isolates.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { createFauxCore, fauxAssistantMessage, type FauxResponseStep } from "@earendil-works/pi-ai";

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "lh-lecture-text-"));
process.env.LH_DATA_DIR = TMP_DATA;
process.env.LH_FAKE_MODEL = "1";

const text = await import("../src/core/lecture-note-text.ts");
const transcriberModule = await import("../src/agent/subagents/note-transcriber.ts");
const { cleanTranscript, transcribeBlock, labelLecture } = transcriberModule;
const { lectureNoteTools } = await import("../src/agent/tools/lecture-notes.ts");
const { courseStore } = await import("../src/store/courses.ts");
const { chatStore } = await import("../src/store/chats.ts");
const notes = await import("../src/store/lecture-notes.ts");
const svc = await import("../src/server/lecture-notes.ts");
const reading = await import("../src/server/lecture-note-reading.ts");
const { settingsStore } = (await import("../src/server/stores.ts")).stores;
const { displayNoteText, unclearPlaces } = await import("../components/lecture-note-display.ts");
const { materialsForTurn } = await import("../src/server/materials.ts");
const { syncScope } = await import("../src/core/sync-plan.ts");

import type { NoteTranscript } from "../src/core/lecture-note-text.ts";

const tr = (segId: string, fingerprint: string, over: Partial<NoteTranscript> = {}): NoteTranscript => ({ segId, fingerprint, text: "t", digest: "d", edited: false, at: "2026-11-19T10:00:00Z", ...over });

async function call(tool: { execute: (...a: never[]) => Promise<unknown> }, args: unknown) {
	return (await (tool.execute as (id: string, a: unknown) => Promise<{ content: { type: string; text?: string }[] }>)("c1", args)).content;
}
const textOf = (c: { type: string; text?: string }[]) => c.map((x) => x.text ?? "").join("");

describe("read state and the index", () => {
	it("a reading is current while the ink has the fingerprint it had; a corrected one is kept when the ink changes", () => {
		assert.equal(text.readState(undefined, "a"), "unread");
		assert.equal(text.readState(tr("g1", "a"), "a"), "read");
		assert.equal(text.readState(tr("g1", "a"), "b"), "unread");
		assert.equal(text.readState(tr("g1", "a"), null), "unread", "no such segment");
		assert.equal(text.readState(tr("g1", "a", { edited: true }), "b"), "changed");
		assert.equal(text.readState(tr("g1", "a", { edited: true }), "a"), "read");
	});

	it("the index is empty until a lecture has a digest, lists newest first, and folds the oldest past 40", () => {
		assert.equal(text.lectureIndexSection([{ id: "ln_a", title: "A", date: "2026-11-01", digest: "" }]), "");
		const one = text.lectureIndexSection([
			{ id: "ln_a", title: "Limits", date: "2026-11-10", digest: "epsilon-delta; exam: yes" },
			{ id: "ln_b", title: "Series", date: "2026-11-12", digest: "Taylor; hard: remainder" },
		]);
		assert.match(one, /^## The learner's lecture notes\n/);
		assert.match(one, /sources win/);
		assert.ok(one.indexOf("12 Nov · Series") < one.indexOf("10 Nov · Limits"));
		const many = Array.from({ length: 43 }, (_, i) => ({ id: `ln_${i}`, title: `L${i}`, date: `2026-${String(1 + Math.floor(i / 28)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")}`, digest: "x" }));
		const out = text.lectureIndexSection(many);
		assert.equal(out.split("\n").filter((l) => l.startsWith("- ")).length, 41, "40 in full plus one folded line");
		assert.match(out, /\+3 earlier lectures \(.* to .*\), searchable/);
	});

	it("a digest is cut at 200 characters on a word edge of the whole line", () => {
		assert.equal(text.cutDigest("  one   two \n three "), "one two three");
		const cut = text.cutDigest("word ".repeat(100));
		assert.ok(cut.length <= text.LECTURE_DIGEST_CHARS);
		assert.ok(cut.endsWith("…"));
	});
});

describe("looking up a note", () => {
	const mk = (id: string, title: string, date: string, body: string): import("../src/core/lecture-note-text.ts").LookupNote => ({ id, title, date, markdown: body ? `# ${title}\n\n${date}\n\n${body}\n` : "", changed: false });
	const all = [mk("ln_1", "Limits", "2026-11-10", "epsilon-delta\nlim x->0 [marked: exam]"), mk("ln_2", "Series", "2026-11-12", "## 1)\n### a)\nTaylor $f(x)$\nwhy remainder?"), mk("ln_0", "Unread", "2026-11-13", "")];

	it("names a note by id, exact title, date, latest or a unique part of the title; refuses an ambiguous or unknown one", () => {
		const id = (r: string) => (text.pickNote(all, r) as { id: string }).id;
		assert.equal(id("ln_1"), "ln_1");
		assert.equal(id("series"), "ln_2");
		assert.equal(id("2026-11-10"), "ln_1");
		assert.equal(id("latest"), "ln_0");
		assert.equal(id("lim"), "ln_1");
		assert.match(text.pickNote(all, "zzz") as string, /No lecture note "zzz"/);
		const plus = [...all, mk("ln_3", "Limits II", "2026-11-14", "x")];
		assert.equal((text.pickNote(plus, "limits") as { id: string }).id, "ln_1", "an exact title wins over a longer one");
		assert.match(text.pickNote(plus, "limit") as string, /matches several lectures/);
		assert.match(text.pickNote([], "x") as string, /no lecture notes yet/);
	});

	it("searches line by line with context, newest lecture first, naming the heading a hit stands under", () => {
		const hits = text.searchNotes(all, /\bwhy\b|exam/i);
		assert.equal(hits.length, 2);
		assert.match(hits[0]!, /^\[2026-11-12 Series · under "1\) › a\)", line 8\]\n {4}### a\)\n {4}Taylor \$f\(x\)\$\n>>> why remainder\?/);
		assert.match(hits[1]!, /2026-11-10 Limits, line 6/);
		assert.equal(text.searchNotes(all, /zymurgy/).length, 0);
		assert.equal(text.searchNotes(all, /lim /, all[0]).length, 1, "one lecture only");
	});
});

describe("the reading calls (scripted model)", () => {
	function engine(steps: FauxResponseStep[]) {
		const faux = createFauxCore({});
		faux.setResponses(steps);
		return { model: faux.getModel(), streamFn: faux.streamSimple };
	}
	const say = (t: string) => () => fauxAssistantMessage(t);

	it("splits the lecture reply into its lines; a dash means nothing", () => {
		const { splitLectureReply } = transcriberModule;
		assert.deepEqual(splitLectureReply('TITLE: "Taylor Polynomials."\nDIGEST: Taylor; the remainder\nSTRESSED: exam hint\nHARD: -'), { topic: "Taylor Polynomials", digest: "Taylor; the remainder", stressed: "exam hint", hard: "" });
		assert.deepEqual(splitLectureReply("just a digest line"), { topic: null, digest: "just a digest line", stressed: "", hard: "" });
		assert.deepEqual(splitLectureReply("TITLE: Limits\nDIGEST:\nSTRESSED: x"), { topic: "Limits", digest: "", stressed: "x", hard: "" });
	});

	it("puts task numbers at one heading level and formulas on lines of their own, and drops a fence around the reply", () => {
		assert.equal(cleanTranscript("# 1)\n## a)\ntext\n\n### (i)\n## Taylor"), "## 1)\n### a)\ntext\n\n#### (i)\n## Taylor");
		assert.equal(cleanTranscript("$$x = 1$$ [marked: boxed]\nand $y$"), "$$\nx = 1\n$$\n\n[marked: boxed]\nand $y$");
		assert.equal(cleanTranscript("```markdown\n## 1)\nx\n```"), "## 1)\nx");
		assert.equal(cleanTranscript("# Langsvar"), "## Langsvar");
	});

	it("reads a block, and labels a lecture from its text", async () => {
		assert.equal(await transcribeBlock({ title: "Limits", date: "2026-11-10", images: [{ data: "iVBORw0KGgo=", mimeType: "image/png" }], previous: "the lim" }, { engine: engine([say("$\\lim x$ [marked: exam]\n")]) }), "$\\lim x$ [marked: exam]");
		assert.equal((await labelLecture({ title: "x", date: "2026-11-10", text: "limits", language: "English" }, { engine: engine([say("TITLE: Limits\nDIGEST: limits")]) })).topic, "Limits");
		assert.equal((await labelLecture({ title: "x", date: "2026-11-10", text: " ", language: "English" }, { engine: engine([]) })).digest, "", "nothing to label: no call");
	});
});

describe("the marks on the page", () => {
	it("dresses them for the Text view, brackets and formulas inside included", () => {
		assert.equal(displayNoteText("$x \\in [0,2]$ [marked: brace under $[0,2]$] z"), "$x \\in [0,2]$ *(marked: brace under $[0,2]$)* z");
		assert.equal(displayNoteText("[diagram: a graph, [unclear: f?]]"), "**Diagram:** a graph, **[unclear: f?]**");
		assert.equal(displayNoteText("[marked: never closed"), "[marked: never closed");
		assert.deepEqual(unclearPlaces("a [unclear: b?] [diagram: c [unclear: d?]]"), ["b?", "d?"]);
	});
});

describe("the tools", () => {
	const markdown = "# Limits\n\n2026-11-10\n\n## 1)\n\n### a)\nepsilon-delta\n\n### b)\n[diagram: a graph]\n\n## 2)\n\n### a)\nsecond\n";
	const lookup: import("../src/core/lecture-note-text.ts").LookupNote[] = [{ id: "ln_1", title: "Limits", date: "2026-11-10", markdown, changed: false }];
	const asked: string[] = [];
	const tools = lectureNoteTools({ notes: () => lookup, images: async (n, from, to) => (asked.push(`${n}/${from}-${to}`), [{ data: "AAAA", mimeType: "image/png" }]) });
	const read = async (args: Record<string, unknown>) => call(tools.lecture_note_read!, { note: "Limits", ...args });

	it("search names the heading; read opens the file, or one heading of it, with the handwriting", async () => {
		assert.match(textOf(await call(tools.lecture_note_search!, { query: "epsilon", literal: true })), /Limits · under "1\) › a\)", line 8/);
		assert.match(textOf(await call(tools.lecture_note_search!, { query: "zymurgy" })), /No matches/);
		assert.match(textOf(await call(tools.lecture_note_search!, { query: "(" })), /Invalid regex/);
		assert.match(textOf(await read({ note: "latest" })), /^# Limits[\s\S]*second/);
		const one = textOf(await read({ heading: "1 a" }));
		assert.match(one, /epsilon-delta/);
		assert.doesNotMatch(one, /diagram|second/);
		assert.match(textOf(await read({ heading: "1" })), /epsilon-delta[\s\S]*a graph/);
		assert.match(textOf(await read({ heading: "a)" })), /matches several headings — name one: "1\) › a\)", "2\) › a\)"/);
		assert.match(textOf(await read({ heading: "zzz" })), /No heading "zzz".*Its headings: "1\)"/);
		assert.match(textOf(await read({ image: true })), /name one heading/);
		assert.ok((await read({ heading: "1b", image: true })).every((c) => c.type !== "image"), "1b is not how the heading is written: the tool lists them");
		assert.ok((await read({ heading: "1 b", image: true })).some((c) => c.type === "image"), "the model is shown the handwriting");
		assert.deepEqual(asked, ["ln_1/9-12"]);
	});
});

describe("reading a note, corrections, and the course session", () => {
	const course = courseStore.createCourse("Matte 1");
	/** A line of writing at a height on the page: a few short strokes. */
	const lineAt = (y: number, n = 3) => Array.from({ length: n }, (_, i) => ({ size: 4, points: [i * 30, y, 0.5, i * 30 + 20, y + 25, 0.5] }));
	const save = (noteId: string, seg: string, strokes: unknown[]) => svc.saveLectureNoteSegment(course.id, noteId, seg, JSON.stringify({ startedAt: 1000, endedAt: 2000, strokes }));
	const view = (noteId: string) => svc.lectureNoteText(course.id, noteId)!;
	const numbers = (noteId: string) => view(noteId).blocks.map((b) => Number(/Reading (\d+)/.exec(b.text)?.[1] ?? 0));
	const dir = (noteId: string) => path.join(TMP_DATA, "lecture-notes", course.id, noteId);
	const model = (on: boolean) => {
		const fake = { model: { provider: "openrouter", id: "fake-dev" } };
		settingsStore.writeSettings({ ...settingsStore.readSettings(), models: on ? { strong: fake, cheap: fake, vision: fake } : undefined } as never);
	};

	it("reading with no vision model is said plainly and the note stays pending", async () => {
		const n = svc.createLectureNote(course.id, { title: "Limits", date: "2026-11-10" })!;
		save(n.id, "g1aaaaaaa", lineAt(0));
		assert.equal(svc.listLectureNotes(course.id)![0]!.read, "unread");
		await reading.readLectureNote(course.id, n.id);
		assert.equal(view(n.id).status, "error");
		assert.equal(view(n.id).error, reading.NO_VISION_MODEL);
		assert.ok(notes.pendingNotes().some((p) => p.noteId === n.id));
		notes.clearPending(course.id, n.id);
	});

	it("is due 30 minutes after it was left, not while it is open, and a return starts the time again", () => {
		const n = svc.createLectureNote(course.id, { title: "When", date: "2026-11-11" })!;
		const due = (at: number) => reading.dueNotes(at).some((d) => d.noteId === n.id);
		const min = 60_000;
		save(n.id, "g1aaaaaaa", lineAt(0));
		const t0 = Date.now();
		assert.equal(due(t0 + 31 * min), false, "still open");
		reading.noteLeft(course.id, n.id, t0);
		assert.equal(due(t0 + 29 * min), false);
		assert.equal(due(t0 + 31 * min), true);
		reading.noteOpened(course.id, n.id, t0 + 15 * min);
		assert.equal(due(t0 + 31 * min), false, "opened again after a break");
		reading.noteLeft(course.id, n.id, t0 + 20 * min);
		assert.equal(due(t0 + 31 * min), false);
		assert.equal(due(t0 + 51 * min), true);
		reading.noteOpened(course.id, n.id, t0);
		assert.equal(due(t0 + 200 * min), true, "a tab that was closed without leaving does not hold it for ever");
		reading.noteLeft(course.id, n.id, t0);
		notes.clearPending(course.id, n.id);
		// a note that only arrived by sync is never due here
		reading.noteLeft(course.id, n.id, t0);
		assert.equal(due(t0 + 60 * min), false);
		// the list from before 2026-12-30: due at once
		fs.writeFileSync(path.join(TMP_DATA, "lecture-notes", "pending.json"), JSON.stringify([`${course.id}/${n.id}`]));
		assert.equal(due(t0), true);
		notes.clearPending(course.id, n.id);
	});

	it("reads the page in its order whatever the order of writing, and later only the part that changed", async () => {
		model(true);
		const n = svc.createLectureNote(course.id, { date: "2026-11-12" })!;
		save(n.id, "g1aaaaaaa", [...lineAt(0), ...lineAt(3000)]);
		save(n.id, "g2aaaaaaa", lineAt(1500)); // written last, stands in the middle
		await reading.readLectureNote(course.id, n.id);
		const first = numbers(n.id);
		assert.equal(first.length, 3);
		assert.equal(view(n.id).status, "read");
		assert.equal(notes.pendingNotes().some((p) => p.noteId === n.id), false);
		assert.equal(notes.getNote(course.id, n.id)!.title, "26.11.12 - Eigenvalues");
		const file = fs.readFileSync(path.join(dir(n.id), "notes.md"), "utf8");
		assert.match(file, /^# 26\.11\.12 - Eigenvalues\n\n2026-11-12\n\n## \d+\)\nReading/, "the title of the file follows the note's");
		assert.equal(file, view(n.id).markdown);
		// a line is added beside the middle one, in a new segment
		save(n.id, "g3aaaaaaa", [{ size: 4, points: [400, 1500, 0.5, 440, 1520, 0.5] }]);
		assert.equal(view(n.id).status, "unread");
		await reading.readLectureNote(course.id, n.id);
		const second = numbers(n.id);
		assert.deepEqual([second[0], second[2]], [first[0], first[2]], "the rest keeps its text");
		assert.notEqual(second[1], first[1]);
		// erased: its text goes
		save(n.id, "g2aaaaaaa", []);
		save(n.id, "g3aaaaaaa", []);
		await reading.readLectureNote(course.id, n.id);
		assert.deepEqual(numbers(n.id), [first[0], first[2]]);
	});

	it("keeps a correction whatever is read later, and asks when its ink changed", async () => {
		const n = svc.createLectureNote(course.id, { title: "Series", date: "2026-11-13" })!;
		save(n.id, "g1aaaaaaa", lineAt(0));
		await reading.readLectureNote(course.id, n.id);
		const id = view(n.id).blocks[0]!.id;
		assert.equal(svc.changeLectureNoteBlock(course.id, n.id, id, { text: "Taylor, corrected" }), "ok");
		assert.match(view(n.id).markdown, /Taylor, corrected/);
		await reading.readLectureNote(course.id, n.id, "all");
		let b = view(n.id).blocks[0]!;
		assert.equal(b.text, "Taylor, corrected", "read all again does not replace it");
		assert.match(b.reading!, /Reading \d+/);
		assert.equal(svc.changeLectureNoteBlock(course.id, n.id, b.id, { choose: "mine" }), "ok");
		b = view(n.id).blocks[0]!;
		assert.deepEqual([b.text, b.corrected, b.mine], ["Taylor, corrected", true, undefined]);
		save(n.id, "g2aaaaaaa", lineAt(60)); // new writing right below
		await reading.readLectureNote(course.id, n.id);
		b = view(n.id).blocks[0]!;
		assert.equal(b.mine, "Taylor, corrected");
		assert.equal(svc.changeLectureNoteBlock(course.id, n.id, b.id, { choose: "new" }), "ok");
		assert.match(view(n.id).blocks[0]!.text, /Reading \d+/);
		assert.equal(svc.changeLectureNoteBlock(course.id, n.id, "bnosuch", { text: "x" }), "unknown");
	});

	it("a model that fails half-way: what was read stays, the rest is named and read next time; not tried again at once", async () => {
		const n = svc.createLectureNote(course.id, { title: "FAIL 2", date: "2026-11-14" })!;
		save(n.id, "g1aaaaaaa", [...lineAt(0), ...lineAt(1500), ...lineAt(3000)]);
		await reading.readLectureNote(course.id, n.id);
		assert.deepEqual(view(n.id).blocks.map((b) => b.unread), [false, true, true]);
		assert.match(view(n.id).markdown, /could not be read yet/);
		assert.equal(view(n.id).status, "error");
		assert.match(view(n.id).error!, /overloaded/);
		reading.noteLeft(course.id, n.id, 0);
		assert.equal(reading.dueNotes(Date.now()).some((d) => d.noteId === n.id), false);
		assert.equal(reading.dueNotes(Date.now() + reading.READ_AFTER_MS + 1000).some((d) => d.noteId === n.id), true);
		const kept = numbers(n.id)[0];
		svc.updateLectureNote(course.id, n.id, { title: "Fixed" });
		await reading.readLectureNote(course.id, n.id);
		assert.equal(view(n.id).status, "read");
		assert.equal(numbers(n.id)[0], kept);
		// a first reading that fails at once leaves no file behind
		const m = svc.createLectureNote(course.id, { title: "FAIL 1", date: "2026-11-14" })!;
		save(m.id, "g1aaaaaaa", lineAt(0));
		await reading.readLectureNote(course.id, m.id);
		assert.equal(fs.existsSync(path.join(dir(m.id), "notes.md")), false);
		notes.clearPending(course.id, m.id);
	});

	it("a note read the old way is shown until it is read again, once, with its corrections kept", async () => {
		const n = svc.createLectureNote(course.id, { title: "Old", date: "2026-11-15" })!;
		save(n.id, "g1aaaaaaa", lineAt(0));
		save(n.id, "g2aaaaaaa", lineAt(1500));
		notes.clearPending(course.id, n.id);
		for (const [segId, edited] of [["g1aaaaaaa", false], ["g2aaaaaaa", true]] as const) {
			fs.writeFileSync(path.join(dir(n.id), `tr-${segId}.json`), JSON.stringify(tr(segId, notes.segmentFingerprint(course.id, n.id, segId)!, { text: `old ${segId}`, edited })));
		}
		assert.deepEqual([view(n.id).old, view(n.id).status], [true, "read"]);
		assert.match(view(n.id).markdown, /old g1aaaaaaa\n\nold g2aaaaaaa/);
		reading.noteLeft(course.id, n.id);
		await reading.readDueNotes(Date.now());
		assert.equal(view(n.id).old, true, "not right after a start");
		await reading.readDueNotes(Date.now() + 10 * 60_000);
		assert.equal(view(n.id).old, false);
		const [a, b] = view(n.id).blocks;
		assert.equal(a!.mine, undefined);
		assert.equal(b!.mine, "old g2aaaaaaa");
		assert.match(b!.text, /Reading \d+/, "an old correction covers a part only: the file shows the new reading until they choose");
	});

	it("a course session gets the index with headings and the tools; the ink is never parsed for it", async () => {
		const n = svc.createLectureNote(course.id, { title: "Taylor", date: "2026-11-16" })!;
		save(n.id, "g1aaaaaaa", [...lineAt(0), ...lineAt(1500)]);
		await reading.readLectureNote(course.id, n.id);
		const chat = chatStore.createChat("Practice", "practice", { courseId: course.id, mode: "practice", skillIds: [] });
		const turn = materialsForTurn(chat.id)!;
		assert.match(turn.section, /16 Nov · Taylor: eigenvalues; the characteristic polynomial\n {2}Stressed: det/);
		assert.deepEqual(turn.tools.map((t) => t.name).sort(), ["lecture_note_read", "lecture_note_search"]);
		assert.equal(materialsForTurn(chatStore.createChat("Plain").id), undefined);
		const readTool = turn.tools.find((t) => t.name === "lecture_note_read")!;
		const second = numbers(n.id)[1]!;
		assert.ok((await call(readTool, { note: n.id, heading: `${second}`, image: true })).some((c) => c.type === "image"));
		fs.writeFileSync(path.join(dir(n.id), "seg-g2aaaaaaa.json"), "{ not json");
		assert.match(textOf(await call(readTool, { note: n.id })), /^\[The learner changed these notes[\s\S]*# Taylor/);
		assert.ok((await svc.lectureNoteBlockImage(course.id, n.id, view(n.id).blocks[0]!.id))!.length > 100);
	});

	it("a recolour or a move that keeps the file's size still changes the fingerprint", () => {
		const n = svc.createLectureNote(course.id, { title: "Same size", date: "2026-11-14" })!;
		const one = (color: string) => save(n.id, "g1aaaaaaa", [{ size: 4, color, points: [10, 0, 0.5, 20, 10, 0.5] }]);
		one("#dc2626");
		const before = notes.segmentFingerprint(course.id, n.id, "g1aaaaaaa")!;
		one("#2563eb");
		const after = notes.segmentFingerprint(course.id, n.id, "g1aaaaaaa")!;
		assert.equal(before.split("-")[0], after.split("-")[0], "the file is exactly as large");
		assert.notEqual(before, after);
		assert.equal(notes.segmentFingerprint(course.id, n.id, "g9nosuchsg"), null);
	});

	it("changing the ink drops the thumbnail", async () => {
		const n = svc.createLectureNote(course.id, { title: "Heavy", date: "2026-11-15" })!;
		save(n.id, "g1aaaaaaa", lineAt(0));
		assert.ok((await svc.lectureNoteThumbnail(course.id, n.id)) !== null);
		assert.ok(fs.existsSync(notes.thumbFile(course.id, n.id)));
		save(n.id, "g1aaaaaaa", lineAt(0, 5));
		assert.equal(fs.existsSync(notes.thumbFile(course.id, n.id)), false);
	});

	it("the text and the index lines travel with the note; the device-local list and half-writes do not", () => {
		const at = "lecture-notes/course_1/ln_abc123def456";
		for (const f of ["notes.md", "text.json", "digest.json", "tr-g1abc2def.json"]) assert.equal(syncScope(`${at}/${f}`), "include", f);
		for (const f of ["text.json.tmp", "notes.md.tmp", "thumb.png"]) assert.equal(syncScope(`${at}/${f}`), "exclude", f);
		assert.equal(syncScope("lecture-notes/pending.json"), "exclude");
	});
});
