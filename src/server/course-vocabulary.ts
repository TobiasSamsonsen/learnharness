/**
 * Vocabulary coverage — the server seam (WP5, 2026-11-25, reworked after review 1; spec: docs/courses.md "Vocabulary
 * coverage"). Thin hooks in server/courses.ts call in here; the rules live in core/vocabulary-items.ts (the mapping) and
 * core/vocabulary-ledger.ts (what the transcripts show).
 *
 *   - The class glossary is read through `coverageGlossary` (server/material-indexing.ts courseGlossary: computed from
 *     the digests on disk, cached by file stamps, never stored).
 *   - Each course chat's vocabulary evidence is cached per chat file like the course evidence cache (server/courses.ts):
 *     keyed by the file path, valid while its mtime, size and inode match AND the class's names are the same (the
 *     matcher's fingerprint, which also carries the matching rules' version), bounded to COURSE_VOCABULARY_CACHE_MAX
 *     files (least recently used out first). An entry of a chat that is no longer in the chat list is dropped the next
 *     time a class's coverage is read. So a page load of a class with 50 sessions stats 50 files and folds cached
 *     results; a changed glossary re-scans each chat once.
 *   - A session's vocabulary obligation is fixed when it starts: `listedVocabularyFor` picks the items its prompt lists
 *     and server/courses.ts stores their keys on the chat's course link (ChatCourseLink.vocabulary); every turn reads them
 *     back (`sessionVocabulary`), so what a lesson owes never drifts with later sessions.
 *   - No model call happens here except the "Map the class's terms" pass the student starts.
 *   - Nothing in one chat may break the class (review 2): every stored value is read through the defensive readers of
 *     core/vocabulary-items.ts (`safeCourse`, readListedVocabulary, readStringList); a chat that cannot be read or folded
 *     counts nothing and is reported once in the log (its id and the error's name, never its text); and the entry
 *     points the course page, a lesson turn and a session start call (coverageView, listedVocabularyFor,
 *     sessionVocabulary, lessonCoverage) return "no coverage" rather than throw.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { ToolResultMessage } from "@earendil-works/pi-ai";
import { PATHS } from "../../config.ts";
import type { CourseCoverage, CourseCoverageView, CourseDraft, CourseMode, CourseRecord, CoverageLinkEdit, CoverageEntryView, CoverageSuggestions, CoverageTermView, DraftCoverage, SessionResult } from "../core/contracts.ts";
import {
	applyCoverageEdit,
	carryForward,
	entryView,
	hasCoreEntries,
	itemKey,
	mappingFingerprint,
	mergeMappingPass,
	readCourseCoverage,
	replayLinkEdits,
	readDraftCoverage,
	readListedVocabulary,
	readStringList,
	resolveCoverage,
	teachingOrder,
	type CoverageEdit,
	type CoverageGlossary,
	type CoverageMapping,
	type ResolvedCoverage,
} from "../core/vocabulary-items.ts";
import {
	buildMatcher,
	chatVocabularyOf,
	foldLedger,
	itemState,
	listVocabulary,
	resolveConceptId,
	vocabularySection,
	type ChatVocabulary,
	type ItemLedger,
	type LedgerChat,
	type LessonVocabulary,
	type VocabularyMatcher,
	type VocabularyPromptItem,
} from "../core/vocabulary-ledger.ts";
import { sessionFinishOf } from "../core/course-session.ts";
import { subscribe } from "../core/events.ts";
import type { LessonLanguage } from "../core/language.ts";
import { lessonLabels } from "../core/lesson-labels.ts";
import type { LhMessage } from "../core/native-messages.ts";
import { resolveRoleSpec } from "../core/settings-resolution.ts";
import { piEngineForSpec } from "../agent/models.ts";
import { mapCourseTerms } from "../agent/subagents/term-mapper.ts";
import { materialTools } from "../agent/tools/materials.ts";
import { courseGlossary } from "./course-glossary.ts";
import { digestActivity } from "./material-digest-run.ts";
import { stores } from "./stores.ts";

type Result<T> = { ok: true; value: T } | { ok: false; status: number; error: string };

// ─── the glossary ───────────────────────────────────────────────────────────

let glossarySource: (courseId: string) => CoverageGlossary | null = (courseId) => courseGlossary(courseId);

/** Test seam: read the class glossary from somewhere else (undefined restores the real one). */
export function setCoverageGlossarySource(source?: (courseId: string) => CoverageGlossary | null): void {
	glossarySource = source ?? ((courseId) => courseGlossary(courseId));
}

/** The class glossary coverage reads, or null (no indexed material, or a digest the merge refused). */
export function coverageGlossary(courseId: string): CoverageGlossary | null {
	try {
		return glossarySource(courseId);
	} catch (err) {
		console.warn(`[coverage ${courseId}] the class glossary could not be read: ${err instanceof Error ? err.message : String(err)}`);
		return null;
	}
}

const EMPTY_GLOSSARY: CoverageGlossary = { terms: {}, lookup: {}, suggestedDuplicates: [] };

// ─── nothing in one chat may break the class (review 2) ─────────────────────

/** A course record with what this package reads of it checked (core/vocabulary-items.ts readers): a malformed mapping or
 *  draft proposal reads as absent; a draft that is not an object reads as no draft, and its skill list keeps only the
 *  skills that have a key (review 3: `draft: "not-an-object"`, `skills: null`, `skills: [null]`). The one place a
 *  course record is read by this package. */
export function safeCourse(course: CourseRecord): CourseRecord {
	const raw = (course && typeof course === "object" ? course : {}) as Partial<CourseRecord>;
	const coverage = readCourseCoverage(raw.coverage);
	const draft = readDraft(raw.draft);
	const out = { ...raw, skills: readStringList(raw.skills) ?? [], ...(draft ? { draft } : {}) } as CourseRecord;
	if (coverage) out.coverage = coverage;
	else delete out.coverage;
	if (!draft) delete out.draft;
	return out;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const textOf = (v: unknown): string => (typeof v === "string" ? v : "");

/** A draft as this package reads it (its skills' key, name, statement and reuse; its proposal), or undefined. */
function readDraft(raw: unknown): CourseDraft | undefined {
	if (!isRecord(raw)) return undefined;
	const skills = (Array.isArray(raw.skills) ? raw.skills : [])
		.filter((s): s is Record<string, unknown> => isRecord(s) && typeof s.key === "string" && s.key.trim() !== "")
		.map((s) => {
			const { reuse, ...rest } = s;
			return { ...rest, key: s.key as string, name: textOf(s.name), statement: textOf(s.statement), requires: readStringList(s.requires) ?? [], restsOn: readStringList(s.restsOn) ?? [], ...(typeof reuse === "string" ? { reuse } : {}) };
		}) as CourseDraft["skills"];
	const coverage = readDraftCoverage(raw.coverage);
	const draft = { ...raw, skills, ...(coverage ? { coverage } : {}) } as CourseDraft;
	if (!coverage) delete draft.coverage;
	return draft;
}

const REPORTED_MAX = 1_000;
const reported = new Set<string>();
/** Log a coverage failure once per key (no text of the chat in the line). */
function reportOnce(key: string, line: string): void {
	if (reported.has(key)) return;
	if (reported.size >= REPORTED_MAX) reported.clear();
	reported.add(key);
	console.warn(line);
}
const errName = (err: unknown) => (err instanceof Error ? err.name : typeof err);

/** Run a coverage entry point; on any failure log once and return `fallback` (the class then has no coverage behaviour
 *  for this call rather than a broken page, turn or session start). */
function guarded<T>(what: string, courseId: string, fallback: T, run: () => T): T {
	try {
		return run();
	} catch (err) {
		reportOnce(`${what}:${courseId}:${errName(err)}`, `[coverage ${courseId}] ${what} failed (${errName(err)}); the class's vocabulary coverage is left out of it`);
		return fallback;
	}
}

// ─── the per-chat vocabulary cache ──────────────────────────────────────────

interface VocabularyCacheEntry {
	mtimeMs: number;
	size: number;
	ino: number;
	matcherKey: string;
	vocabulary: ChatVocabulary;
}

/** Bump when chatVocabularyOf or ChatVocabulary changes. */
export const COURSE_VOCABULARY_CACHE_VERSION = 4;
const CACHE_KEY = Symbol.for(`lh.courseVocabularyCache.v${COURSE_VOCABULARY_CACHE_VERSION}`);
/** The most chat files the cache keeps (least recently used first out). */
export const COURSE_VOCABULARY_CACHE_MAX = 5_000;

function cache(): Map<string, VocabularyCacheEntry> {
	const g = globalThis as Record<symbol, Map<string, VocabularyCacheEntry> | undefined>;
	g[CACHE_KEY] ??= new Map();
	return g[CACHE_KEY];
}

/** Test seams. */
export function clearCourseVocabularyCache(): void {
	cache().clear();
}
export const courseVocabularyCacheSize = (): number => cache().size;
let scans = 0;
/** How many chats were scanned (not served from the cache) since the process started (tests, measurements). */
export const courseVocabularyScans = (): number => scans;

function chatFile(id: string): string | null {
	return /^[A-Za-z0-9_-]+$/.test(id) ? path.join(/* turbopackIgnore: true */ PATHS.chats, `${id}.json`) : null;
}

function scan(chatId: string, matcher: VocabularyMatcher): ChatVocabulary {
	scans++;
	let messages: LhMessage[] = [];
	try {
		messages = stores.chatStore.getChat(chatId)?.messages ?? [];
	} catch (err) {
		reportOnce(`read:${chatId}`, `[coverage] chat ${chatId} could not be read (${errName(err)}); it counts nothing for vocabulary`);
	}
	const vocabulary = chatVocabularyOf(messages, matcher);
	// once per scan, and a scan happens once per change of the chat file (the cache)
	if (vocabulary.failed) console.warn(`[coverage] chat ${chatId}: its vocabulary could not be read; it counts nothing`);
	else if (vocabulary.unread) console.warn(`[coverage] chat ${chatId}: ${vocabulary.unread} text(s) too long, too deeply nested or unreadable were not read for vocabulary`);
	return vocabulary;
}

/** One chat's vocabulary evidence, through the cache unless `useCache` is false (the result is the same). */
function chatVocabulary(chatId: string, matcher: VocabularyMatcher, useCache: boolean): ChatVocabulary {
	const file = chatFile(chatId);
	if (!file || !useCache) return scan(chatId, matcher);
	let st: fs.Stats;
	try {
		st = fs.statSync(/* turbopackIgnore: true */ file);
	} catch {
		cache().delete(file);
		return scan(chatId, matcher);
	}
	const entries = cache();
	const hit = entries.get(file);
	entries.delete(file);
	if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size && hit.ino === st.ino && hit.matcherKey === matcher.key) {
		entries.set(file, hit);
		return hit.vocabulary;
	}
	const vocabulary = scan(chatId, matcher);
	entries.set(file, { mtimeMs: st.mtimeMs, size: st.size, ino: st.ino, matcherKey: matcher.key, vocabulary });
	while (entries.size > COURSE_VOCABULARY_CACHE_MAX) entries.delete(entries.keys().next().value!);
	return vocabulary;
}

/** Drop the cache entries of chats that are no longer in the chat list (deleted chats). */
function pruneDeleted(chatIds: readonly string[]): void {
	const live = new Set(chatIds.map(chatFile).filter((f): f is string => f !== null));
	for (const file of [...cache().keys()]) if (!live.has(file)) cache().delete(file);
}

// ─── the class's coverage, resolved ─────────────────────────────────────────

const matchers = new WeakMap<object, VocabularyMatcher>();
function matcherFor(glossary: CoverageGlossary): VocabularyMatcher {
	let m = matchers.get(glossary.terms);
	if (!m) matchers.set(glossary.terms, (m = buildMatcher(glossary)));
	return m;
}

export interface ClassCoverage {
	glossary: CoverageGlossary;
	resolved: ResolvedCoverage;
	matcher: VocabularyMatcher;
	chats: LedgerChat[];
}

/** A chat's link to this class when the chat counts for its vocabulary (an "ask" chat does not). */
function countedLink(raw: unknown, courseId: string): { mode: string; skillIds?: unknown; vocabulary?: unknown } | null {
	const link = raw as { courseId?: unknown; mode?: unknown; skillIds?: unknown; vocabulary?: unknown } | undefined;
	return link && link.courseId === courseId && link.mode !== "ask" && typeof link.mode === "string" ? { ...link, mode: link.mode } : null;
}

let warming: Promise<void> | null = null;
let warmAgain = false;

/**
 * Read every mapped class's chats into the cache, one chat at a time with room for requests in between, so opening a course
 * does not wait for it (the first read after a start took half a second for a class with long sessions). What is already
 * cached costs a stat. A call during a run makes it go round once more. Never throws.
 */
export function warmCourseVocabulary(): Promise<void> {
	if (warming) {
		warmAgain = true;
		return warming;
	}
	const run = async () => {
		do {
			warmAgain = false;
			for (const raw of stores.courseStore.listCourses()) {
				const course = safeCourse(raw);
				if (!course.coverage || raw.archived) continue;
				const matcher = matcherFor(coverageGlossary(course.id) ?? EMPTY_GLOSSARY);
				for (const c of stores.chatStore.listChats()) {
					if (!countedLink(c.course, course.id)) continue;
					const before = scans;
					chatVocabulary(c.id, matcher, true);
					if (scans !== before) await new Promise((resolve) => setTimeout(resolve, 5));
				}
			}
		} while (warmAgain);
	};
	warming = run()
		.catch((err: unknown) => reportOnce(`warm:${errName(err)}`, `[coverage] reading ahead failed (${errName(err)}); a course reads its chats when it is opened`))
		.finally(() => { warming = null; });
	return warming;
}

/** Read ahead now, and again shortly after a session or a course has changed. */
export function keepCourseVocabularyWarm(): void {
	let timer: ReturnType<typeof setTimeout> | undefined;
	void warmCourseVocabulary();
	const soon = () => {
		clearTimeout(timer);
		timer = setTimeout(() => void warmCourseVocabulary(), 1_500);
		timer.unref();
	};
	subscribe((event) => {
		if (event.type === "turn-settled" || event.type === "record-changed" || event.type === "courses-changed") soon();
	});
}

/** A mapped class's coverage read against the glossary now, with its chats' vocabulary evidence. Null when the class
 *  has no mapping (no coverage behaviour). */
export function classCoverage(raw: CourseRecord, opts: { cache?: boolean; glossary?: CoverageGlossary | null } = {}): ClassCoverage | null {
	const course = safeCourse(raw);
	if (!course.coverage) return null;
	const glossary = (opts.glossary !== undefined ? opts.glossary : coverageGlossary(course.id)) ?? EMPTY_GLOSSARY;
	const resolved = resolveCoverage(course.coverage, glossary, new Set(course.skills));
	const matcher = matcherFor(glossary);
	const chats: LedgerChat[] = [];
	const all = stores.chatStore.listChats();
	for (const c of all) {
		const link = countedLink(c.course, course.id);
		if (!link) continue;
		const startedAt = Date.parse(c.createdAt);
		const listed = readListedVocabulary(link.vocabulary);
		chats.push({
			chatId: c.id,
			mode: link.mode as CourseMode,
			skillIds: readStringList(link.skillIds) ?? [],
			vocabulary: chatVocabulary(c.id, matcher, opts.cache !== false),
			...(Number.isFinite(startedAt) ? { startedAt } : {}),
			...(listed ? { listed } : {}),
		});
	}
	pruneDeleted(all.map((c) => c.id));
	return { glossary, resolved, matcher, chats };
}

/** The class's ledger (foldLedger), with a chat whose fold fails reported once. */
function ledgerOf(cc: ClassCoverage, courseId: string, exclude?: string): Map<string, ItemLedger> {
	return foldLedger(cc.resolved, cc.glossary, cc.chats, exclude, (chatId, err) =>
		reportOnce(`fold:${chatId}:${errName(err)}`, `[coverage ${courseId}] chat ${chatId} could not be folded (${errName(err)}); it counts nothing for vocabulary`),
	);
}

const termView = (base: CoverageEntryView, l: ItemLedger | undefined, linked: string[]): CoverageTermView => ({
	...base,
	state: itemState(l),
	...(l?.level ? { level: l.level } : {}),
	...(l?.right !== undefined ? { right: l.right } : {}),
	...(linked.length > 0 ? { linked } : {}),
	...(l && l.deferredIn.size > 0 ? { deferredCount: l.deferredIn.size } : {}),
});

const coreFirst = <T extends { tier: "core" | "supporting"; name: string }>(a: T, b: T) => (a.tier === b.tier ? a.name.localeCompare(b.name) : a.tier === "core" ? -1 : 1);

/** A mapping pass's suggestions with the names the page shows. */
function suggestedView(s: CoverageSuggestions | undefined, nameOf: (key: string) => string): CourseCoverageView["suggested"] {
	if (!s || (s.excluded.length === 0 && s.links.length === 0)) return undefined;
	return { excluded: s.excluded.map((x) => ({ ...x, name: nameOf(x.key) })), links: s.links.map((keys) => ({ keys, names: keys.map(nameOf) })) };
}

/** The course page's coverage block (CourseView.coverage); undefined when the class has no coverage behaviour at all.
 *  Never throws (a failure leaves the block out and is logged once). */
export function coverageView(course: CourseRecord, language: LessonLanguage, mapping: boolean, opts: { cache?: boolean } = {}): CourseCoverageView | undefined {
	return guarded("the course page's coverage", course.id, undefined, () => coverageViewOf(safeCourse(course), language, mapping, opts));
}

function coverageViewOf(course: CourseRecord, language: LessonLanguage, mapping: boolean, opts: { cache?: boolean }): CourseCoverageView | undefined {
	const glossary = coverageGlossary(course.id);
	const status: CourseCoverageView["status"] = course.coverage ? "mapped" : hasCoreEntries(glossary) && course.skills.length > 0 ? "unmapped" : "none";
	// the draft review shows the proposal approval would check: also when the draft carries none but the class has core terms
	const draft = course.draft && (course.draft.coverage || hasCoreEntries(glossary)) ? draftView(course, glossary) : undefined;
	if (status === "none" && !draft && !mapping && !course.coverageError) return undefined;
	const view: CourseCoverageView = {
		status,
		mapping,
		...(course.coverageError ? { error: course.coverageError } : {}),
		language,
		skills: {},
		unassigned: [],
		flagged: [],
		excluded: [],
		incomplete: (glossary?.incomplete ?? []).map((m) => m.name),
		unindexable: (glossary?.unindexable ?? []).map((m) => m.name),
		indexing: digestActivity()
			.filter((a) => a.ownerId === course.id)
			.reduce((n, a) => n + a.waiting + (a.current ? 1 : 0), 0),
		...(draft ? { draft } : {}),
	};
	if (status === "unmapped") view.unassigned = Object.values(glossary!.terms).filter((e) => e.tier === "core").map((e) => entryView(e)).sort(coreFirst);
	const cc = classCoverage(course, { ...opts, glossary });
	if (!cc) return view;
	const ledger = ledgerOf(cc, course.id);
	const nameOf = (k: string) => cc.resolved.byKey.get(k)?.view.name ?? cc.glossary.terms[k]?.term ?? k;
	for (const skillId of course.skills) {
		const terms = cc.resolved.items
			.filter((i) => i.status === "assigned" && i.skills.includes(skillId))
			.map((i) => termView(i.view, ledger.get(i.key), cc.resolved.group(i.key).filter((k) => k !== i.key).map(nameOf)))
			.sort(coreFirst);
		if (terms.length === 0) continue;
		const core = terms.filter((t) => t.tier === "core");
		// introduced and checked are independent: an "asked" term (checked, never named) counts as checked, not introduced
		view.skills[skillId] = {
			total: core.length,
			introduced: core.filter((t) => t.state === "introduced" || t.state === "checked").length,
			checked: core.filter((t) => t.state === "checked" || t.state === "asked").length,
			terms,
		};
	}
	view.unassigned = cc.resolved.unassigned.map((e) => entryView(e)).sort(coreFirst);
	view.flagged = cc.resolved.items.filter((i) => i.status === "flagged").map((i) => ({ key: i.key, name: i.item.name, skills: i.item.skills ?? [] }));
	view.excluded = cc.resolved.items.filter((i) => i.status === "excluded").map((i) => ({ key: i.key, name: i.view.name, reason: i.item.excluded ?? "" }));
	const suggested = suggestedView(course.coverage!.suggested, nameOf);
	if (suggested) view.suggested = suggested;
	if (course.coverage!.displaced?.length) view.displaced = course.coverage!.displaced;
	return view;
}

/**
 * The proposal approval checks for a pending draft: the class's earlier decisions carried from the approved map AS IT
 * IS NOW into the draft's proposal (or into an empty one, a draft made before the class's material was indexed). A
 * carry stored with the draft (when it was made or edited) is advice for the page, never the source (review 2,
 * finding 7): it is used as it is only while the approved map is unchanged since (its fingerprint); otherwise the carry
 * is made again from the approved map now, and the student's own edits on the draft win over it: item edits
 * (`edited`) and, replayed in order after the carry, link and unlink edits (`linkEdits`, review 3), so nothing the
 * student decided on the draft becomes a suggestion or disappears because the approved map changed elsewhere. Null
 * without a draft.
 */
export function approvalProposal(raw: CourseRecord, glossary: CoverageGlossary | null): (CoverageMapping & Partial<DraftCoverage>) | null {
	const course = safeCourse(raw);
	if (!course.draft) return null;
	const own = course.draft.coverage;
	const earlier = course.coverage;
	const skills = course.draft.skills;
	if (!own?.carried) return { ...(own ?? {}), ...carryForward(earlier, own, skills, glossary) };
	if (own.carriedFrom !== undefined && own.carriedFrom === mappingFingerprint(earlier)) return own;
	// the approved map changed after the carry: carry again from it; the draft's own proposal and edits stay
	const carriedKeys = new Set(own.carriedKeys ?? (earlier?.items ?? []).map(itemKey));
	const edited = new Set(own.edited ?? []);
	const fromDraft = (k: string) => edited.has(k) || !carriedKeys.has(k);
	const again = carryForward(
		earlier,
		{ items: own.items.filter((i) => fromDraft(itemKey(i))), links: own.links.filter((g) => g.every(fromDraft)), ...(own.suggested ? { suggested: own.suggested } : {}) },
		skills,
		glossary,
	);
	const editedItems = new Map(own.items.filter((i) => edited.has(itemKey(i))).map((i) => [itemKey(i), i]));
	// an edited key with no item on the draft was removed there: it stays removed
	const items = again.items.filter((i) => !edited.has(itemKey(i)) || editedItems.has(itemKey(i))).map((i) => editedItems.get(itemKey(i)) ?? i);
	for (const [k, i] of editedItems) if (!items.some((x) => itemKey(x) === k)) items.push(i);
	const { suggested: _stale, ...rest } = own;
	const replayed = replayLinkEdits({ items, links: again.links, ...(again.suggested ? { suggested: again.suggested } : {}) }, own.linkEdits, glossary);
	const { suggested: _carried, ...carried } = again;
	return { ...rest, ...carried, items, links: replayed.links, ...(replayed.suggested ? { suggested: replayed.suggested } : {}), ...stampOf(course) };
}

/** What a draft records about the approved map it carried in (see approvalProposal). */
function stampOf(course: CourseRecord): Pick<DraftCoverage, "carried" | "carriedFrom" | "carriedKeys"> {
	return { carried: true, carriedFrom: mappingFingerprint(course.coverage), carriedKeys: (course.coverage?.items ?? []).map(itemKey) };
}

/** The stamp a new draft gets when the class's earlier decisions are carried into it (server/courses.ts re-draft). */
export function carriedStamp(earlier: CourseCoverage | null | undefined): Pick<DraftCoverage, "carried" | "carriedFrom" | "carriedKeys"> {
	const mapping = readCourseCoverage(earlier);
	return { carried: true, carriedFrom: mappingFingerprint(mapping), carriedKeys: (mapping?.items ?? []).map(itemKey) };
}

/** The approval screen's view of a draft's proposal (what approval would check now). */
function draftView(course: CourseRecord, glossary: CoverageGlossary | null): NonNullable<CourseCoverageView["draft"]> {
	const proposal = approvalProposal(course, glossary)!;
	const resolved = resolveCoverage(proposal, glossary, new Set(course.draft!.skills.map((s) => s.key)));
	const skills: Record<string, CoverageEntryView[]> = {};
	for (const s of course.draft!.skills) {
		skills[s.key] = resolved.items.filter((i) => i.status === "assigned" && i.skills.includes(s.key)).map((i) => i.view).sort(coreFirst);
	}
	const linkedTogether = (a: string, b: string) => resolved.group(a).includes(b);
	const duplicates = (glossary?.suggestedDuplicates ?? [])
		.flatMap((g) => g.pairs ?? [])
		.filter((p) => p.ids.every((id) => glossary!.terms[id]) && p.ids.some((id) => glossary!.terms[id]!.tier === "core"))
		.map((p) => ({ a: entryView(glossary!.terms[p.ids[0]]!), b: entryView(glossary!.terms[p.ids[1]]!), reasons: p.reasons, linked: linkedTogether(p.ids[0], p.ids[1]) }));
	const nameOf = (k: string) => resolved.byKey.get(k)?.view.name ?? glossary?.terms[k]?.term ?? k;
	const suggested = suggestedView(proposal.suggested, nameOf);
	return {
		...(course.draft!.coverage ? {} : { empty: true }),
		skills,
		unassigned: resolved.unassigned.map((e) => entryView(e)).sort(coreFirst),
		excluded: resolved.items.filter((i) => i.status === "excluded").map((i) => ({ key: i.key, name: i.view.name, reason: i.item.excluded ?? "" })),
		duplicates,
		dropped: course.draft!.coverage?.dropped ?? [],
		incomplete: course.draft!.coverage?.incomplete ?? (glossary?.incomplete ?? []).map((m) => m.name),
		shown: course.draft!.coverage?.shown ?? { full: 0, names: 0, omitted: 0 },
		...(suggested ? { suggested } : {}),
		...(proposal.displaced?.length ? { displaced: proposal.displaced } : {}),
	};
}

// ─── approval ───────────────────────────────────────────────────────────────

/** The core entries a pending draft would leave unassigned, read against the glossary NOW, whether or not the draft
 *  carries a proposal ([] when the class glossary has no core term: approval is then exactly as before). */
export function draftUnassigned(raw: CourseRecord): Array<{ id: string; name: string }> {
	const course = safeCourse(raw);
	const glossary = coverageGlossary(course.id);
	if (!course.draft || !hasCoreEntries(glossary)) return [];
	return resolveCoverage(approvalProposal(course, glossary)!, glossary, new Set(course.draft.skills.map((s) => s.key))).unassigned.map((e) => ({ id: e.id, name: e.term }));
}

// ─── a session's pieces ─────────────────────────────────────────────────────

/** Every assigned item of one skill as the prompt shows it, with its state as of the other sessions (this one left
 *  out, so its own progress never changes its prompt mid-session). */
function promptItemsOf(cc: ClassCoverage, courseId: string, skillId: string, chatId: string | undefined): { items: VocabularyPromptItem[]; others: Map<string, ItemLedger> } {
	const others = ledgerOf(cc, courseId, chatId);
	const skillSessions = cc.chats.filter((c) => c.chatId !== chatId && c.skillIds.includes(skillId) && (c.mode === "learn" || c.mode === "practice"));
	const skillChats = new Set(skillSessions.map((c) => c.chatId));
	// how many earlier sessions of this skill each key was listed to (their stored listings), for the list order
	const listings = new Map<string, number>();
	for (const c of skillSessions) for (const k of new Set(c.listed ?? [])) listings.set(k, (listings.get(k) ?? 0) + 1);
	const startOf = new Map(cc.chats.map((c) => [c.chatId, c.startedAt ?? Number.MAX_SAFE_INTEGER]));
	const orderOf = teachingOrder(cc.glossary);
	const learnChats = new Set(cc.chats.filter((c) => c.chatId !== chatId && c.skillIds.includes(skillId) && c.mode === "learn").map((c) => c.chatId));
	const nameOf = (k: string) => cc.resolved.byKey.get(k)?.view.name ?? k;
	const assigned = cc.resolved.items.filter((i) => i.status === "assigned" && i.skills.includes(skillId));
	const items = assigned.map((i): VocabularyPromptItem => {
		const l = others.get(i.key);
		const deferredCount = l ? [...l.deferredIn].filter((c) => learnChats.has(c)).length : 0;
		const carried = deferredCount > 0 || (!!l && [...l.seenIn].some((c) => skillChats.has(c)));
		const linked = cc.resolved.group(i.key).filter((k) => k !== i.key).map(nameOf);
		const senses = i.item.sense ? assigned.filter((o) => o.item.sense && o.item.entryId === i.item.entryId).length : 0;
		return {
			key: i.key,
			name: i.view.name,
			tier: i.view.tier,
			definition: i.view.definition,
			page: i.view.page,
			material: i.view.material,
			state: itemState(l),
			carried,
			...(deferredCount > 0 ? { deferredCount } : {}),
			...(l?.level ? { level: l.level } : {}),
			...(l?.right !== undefined ? { right: l.right } : {}),
			...(linked.length > 0 ? { linked } : {}),
			...(senses > 1 ? { senses } : {}),
			...(listings.get(i.key) ? { listedBefore: listings.get(i.key)! } : {}),
			order: orderOf(i.key),
			...(l && l.introducedIn.size > 0 ? { introducedAt: Math.min(...[...l.introducedIn].map((c) => startOf.get(c) ?? Number.MAX_SAFE_INTEGER)) } : {}),
		};
	});
	return { items, others };
}

/** The item keys a new Learn or Practice session on one skill is listed (and, for Learn, owes), to store with the session
 *  when it starts. Undefined when the class has no vocabulary mapping (the session owes none). */
export function listedVocabularyFor(course: CourseRecord, skillId: string): string[] | undefined {
	return guarded("listing a new session's vocabulary", course.id, undefined, () => {
		const cc = classCoverage(course);
		if (!cc) return undefined;
		return listVocabulary(promptItemsOf(cc, course.id, skillId, undefined).items);
	});
}

/** How the turn timeline reads a question's tags: known when they resolve to an item of the class (resolveConceptId). */
export interface ConceptIdReader {
	has: (id: string) => boolean;
}

/** What a Learn or Practice session on one skill gets: its prompt block (the items `listed` to it when it started), the
 *  finish check over exactly those (Learn), and the reader of question tags. Undefined without coverage. */
export function sessionVocabulary(
	course: CourseRecord,
	chatId: string,
	skill: { id: string; name: string },
	mode: CourseMode,
	storedListing: unknown,
	opts: { refuseFinish?: boolean } = {},
): { section: string; lesson?: LessonVocabulary; known: ConceptIdReader } | undefined {
	return guarded("a session's vocabulary", course.id, undefined, () => sessionVocabularyOf(course, chatId, skill, mode, readListedVocabulary(storedListing), opts.refuseFinish === true));
}

function sessionVocabularyOf(course: CourseRecord, chatId: string, skill: { id: string; name: string }, mode: CourseMode, listed: readonly string[] | undefined, refuseFinish: boolean) {
	const cc = classCoverage(course);
	if (!cc) return undefined;
	const known: ConceptIdReader = {
		has: (id) => {
			try {
				return resolveConceptId(id, cc.glossary, cc.resolved).length > 0;
			} catch {
				return false;
			}
		},
	};
	// a session started before the class had a mapping (or whose stored listing is malformed) was listed nothing: it owes nothing
	if (!listed) return { section: "", known };
	const { items, others } = promptItemsOf(cc, course.id, skill.id, chatId);
	const byKey = new Map(items.map((i) => [i.key, i]));
	const shown = listed.map((k) => byKey.get(k)).filter((i): i is VocabularyPromptItem => i !== undefined);
	const shownKeys = new Set(shown.map((i) => i.key));
	const done = items.filter((i) => i.state === "checked" && !shownKeys.has(i.key));
	const later = items.filter((i) => i.state !== "checked" && !shownKeys.has(i.key)).length;
	const section = vocabularySection(skill.name, shown, mode, { done, later, refuseFinish });
	if (mode !== "learn") return { section, known };
	const introducedElsewhere = new Set([...others].filter(([, l]) => l.introduced).map(([k]) => k));
	const lesson: LessonVocabulary = {
		items: shown.filter((i) => i.tier === "core").map((i) => ({ key: i.key, name: i.name, group: cc.resolved.group(i.key) })),
		refuse: refuseFinish,
		introduced: (messages: readonly LhMessage[]) => {
			const live = foldLedger(cc.resolved, cc.glossary, [{ chatId, mode, skillIds: [skill.id], vocabulary: chatVocabularyOf(messages, cc.matcher) }]);
			const out = new Set(introducedElsewhere);
			for (const [k, l] of live) if (l.introduced) out.add(k);
			return out;
		},
	};
	return { section, lesson, known };
}

/** The lesson result's coverage line, as recorded by the lesson's clean finish (fixed as of the end of that lesson;
 *  later lessons never change it). Undefined when the finish recorded none (no coverage, no listed core term, or a
 *  lesson finished before this was recorded). */
export function lessonCoverage(messages: readonly LhMessage[], language: LessonLanguage): SessionResult["coverage"] | undefined {
	try {
		return lessonCoverageOf(messages, language);
	} catch {
		return undefined;
	}
}

function lessonCoverageOf(messages: readonly LhMessage[], language: LessonLanguage): SessionResult["coverage"] | undefined {
	const finish = sessionFinishOf(messages);
	if (!finish?.callId) return undefined;
	const result = messages.find((m) => (m as { role?: string }).role === "toolResult" && (m as ToolResultMessage).toolCallId === finish.callId && !(m as ToolResultMessage).isError) as ToolResultMessage | undefined;
	const c = (result?.details as { coverage?: { total?: unknown; covered?: unknown; left?: unknown } } | null | undefined)?.coverage;
	if (!c || typeof c !== "object" || typeof c.total !== "number" || typeof c.covered !== "number" || !Array.isArray(c.left)) return undefined;
	return { total: c.total, covered: c.covered, left: c.left.filter((x): x is string => typeof x === "string"), language };
}

// ─── the student's edits ────────────────────────────────────────────────────

/** Edit the approved mapping ("approved"; started empty on a class that has core terms and none) or the draft's
 *  proposal ("draft"; started from the proposal approval would check, so a draft with none gets one). */
export function editCourseCoverage(courseId: string, target: "approved" | "draft", edit: CoverageEdit): Result<CourseRecord> {
	// nothing in one record may break the class (review 3): a failure is a refused edit, never a thrown request
	return guarded<Result<CourseRecord>>("a mapping edit", courseId, { ok: false, status: 409, error: "The class's vocabulary mapping could not be read; the edit was not saved" }, () => editCoverageOf(courseId, target, edit));
}

function editCoverageOf(courseId: string, target: "approved" | "draft", edit: CoverageEdit): Result<CourseRecord> {
	const stored = stores.courseStore.getCourse(courseId);
	if (!stored) return { ok: false, status: 404, error: "Unknown course" };
	const course = safeCourse(stored);
	const glossary = coverageGlossary(courseId);
	if (target === "draft") {
		if (!course.draft) return { ok: false, status: 409, error: "There is no draft" };
		if (!course.draft.coverage && !hasCoreEntries(glossary)) return { ok: false, status: 409, error: "The class has no indexed terms to map" };
		const base = approvalProposal(course, glossary)!;
		const applied = applyCoverageEdit(base, edit, { glossary, skills: new Set(course.draft.skills.map((s) => s.key)) });
		if (!applied.ok) return { ok: false, status: 400, error: applied.error };
		const edited = [...new Set([...(course.draft.coverage?.edited ?? []), ...editedKeys(edit)])];
		const linkEdits = withLinkEdit(course.draft.coverage?.linkEdits ?? [], edit);
		const coverage: DraftCoverage = {
			dropped: course.draft.coverage?.dropped ?? [],
			incomplete: course.draft.coverage?.incomplete ?? (glossary?.incomplete ?? []).map((m) => m.name),
			shown: course.draft.coverage?.shown ?? { full: 0, names: 0, omitted: 0 },
			...applied.value,
			...stampOf(course),
			...(edited.length > 0 ? { edited } : {}),
			...(linkEdits.length > 0 ? { linkEdits } : {}),
		};
		// the stored draft as it is, with its new proposal (what this package sanitised for reading is not written back)
		const updated = stores.courseStore.updateCourse(courseId, { draft: { ...(stored.draft as CourseDraft), coverage } })!;
		return { ok: true, value: updated };
	}
	if (course.skills.length === 0) return { ok: false, status: 409, error: "Approve the skill map first" };
	if (!course.coverage && !hasCoreEntries(glossary)) return { ok: false, status: 409, error: "The class has no indexed terms to map" };
	const base: CourseCoverage = course.coverage ?? { updatedAt: new Date().toISOString(), items: [], links: [] };
	const applied = applyCoverageEdit(base, edit, { glossary, skills: new Set(course.skills) });
	if (!applied.ok) return { ok: false, status: 400, error: applied.error };
	const updated = stores.courseStore.updateCourse(courseId, { coverage: { updatedAt: new Date().toISOString(), ...applied.value } })!;
	return { ok: true, value: updated };
}

/** A draft's link decisions with this edit's added (review 3): a link or an unlink as it is; a removed item as an unlink
 *  of its key; a remap renames the key in the earlier entries. */
function withLinkEdit(earlier: readonly CoverageLinkEdit[], edit: CoverageEdit): CoverageLinkEdit[] {
	switch (edit.action) {
		case "link":
			return [...earlier, { link: [...new Set(edit.keys)] }];
		case "unlink":
		case "remove":
			return [...earlier, { unlink: edit.key }];
		case "remap": {
			const rename = (k: string) => (k === edit.key ? edit.to : k);
			return earlier.map((e) => ("link" in e ? { link: e.link.map(rename) } : { unlink: rename(e.unlink) }));
		}
		default:
			return [...earlier];
	}
}

/** The item keys an edit changes the item of (recorded on a draft so they win when approval carries again). */
function editedKeys(edit: CoverageEdit): string[] {
	switch (edit.action) {
		case "assign":
		case "unassign":
		case "exclude":
		case "remove":
			return [edit.key];
		case "remap":
			return [edit.key, edit.to];
		default:
			return [];
	}
}

// ─── "Map the class's terms" (the only model work) ──────────────────────────

const RUNS_KEY = Symbol.for("lh.courseTermMapRuns");
function mapRuns(): Map<string, AbortController> {
	const g = globalThis as Record<symbol, Map<string, AbortController> | undefined>;
	g[RUNS_KEY] ??= new Map();
	return g[RUNS_KEY];
}

/** Is a mapping pass running for this course? */
export const courseTermMapping = (courseId: string): boolean => mapRuns().has(courseId);
/** How many mapping passes are running (the idle check). */
export const courseTermMapCount = (): number => mapRuns().size;
/** Stop a course's mapping pass (its deletion). */
export function abortCourseTermMapping(courseId: string): void {
	mapRuns().get(courseId)?.abort();
}

/** True when the active course has core glossary terms that are still undecided and have not already been suggested for exclusion. */
export function hasUnassignedCoreTerms(raw: CourseRecord): boolean {
	return guarded("checking unassigned terms", raw.id, false, () => {
		const course = safeCourse(raw);
		const glossary = coverageGlossary(course.id);
		if (course.skills.length === 0 || !hasCoreEntries(glossary)) return false;
		const resolved = resolveCoverage(course.coverage ?? { updatedAt: "", items: [], links: [] }, glossary, new Set(course.skills));
		const suggestedExcluded = new Set((course.coverage?.suggested?.excluded ?? []).map((x) => x.key));
		return resolved.unassigned.some((e) => !suggestedExcluded.has(e.id));
	});
}

/** Start the mapping-only pass on the approved map ("approved") or the pending draft ("draft"). It changes no skill, and
 *  it may only ADD assignments for terms that have no decision now; the exclusions and links it proposes are stored as
 *  suggestions the student accepts one by one (core/vocabulary-items.ts mergeMappingPass). Returns at once. */
export function startCourseTermMapping(courseId: string, language: LessonLanguage, target: "approved" | "draft" = "approved", opts?: { onFinish?: () => void }): Result<CourseRecord> {
	const course = stores.courseStore.getCourse(courseId);
	if (!course) return { ok: false, status: 404, error: "Unknown course" };
	if (target === "approved" && course.skills.length === 0) return { ok: false, status: 409, error: "Approve the skill map first" };
	if (target === "draft" && !course.draft) return { ok: false, status: 409, error: "There is no draft" };
	if (mapRuns().has(courseId)) return { ok: false, status: 409, error: "The terms are already being mapped" };
	if (!hasCoreEntries(coverageGlossary(courseId))) return { ok: false, status: 409, error: "The class has no indexed terms to map (index its PDFs first)" };
	const controller = new AbortController();
	mapRuns().set(courseId, controller);
	const updated = stores.courseStore.updateCourse(courseId, { coverageError: undefined })!;
	void runMapping(courseId, language, target, controller).finally(() => {
		mapRuns().delete(courseId);
		try {
			opts?.onFinish?.();
		} catch {}
	});
	return { ok: true, value: updated };
}

async function runMapping(courseId: string, language: LessonLanguage, target: "approved" | "draft", controller: AbortController): Promise<void> {
	const settle = (patch: Partial<CourseRecord>) => {
		if (stores.courseStore.getCourse(courseId)) stores.courseStore.updateCourse(courseId, patch);
	};
	try {
		const stored = stores.courseStore.getCourse(courseId);
		const course = stored ? safeCourse(stored) : undefined;
		const glossary = coverageGlossary(courseId);
		if (!course || !glossary || controller.signal.aborted) return;
		const spec = resolveRoleSpec("coursePlanner", stores.settingsStore.readSettings());
		if (!spec) {
			settle({ coverageError: "No model is configured for the course planner (Settings → Models and agent: the strong slot or a Course planner override)" });
			return;
		}
		let skills: Array<{ id: string; name: string; statement: string }>;
		if (target === "draft") {
			skills = (course.draft?.skills ?? []).map((s) => ({ id: s.key, name: s.name, statement: s.statement }));
		} else {
			const byId = new Map<string, { name: string; statement: string }>();
			for (const line of stores.skillStore.readSkillLines()) if (!byId.has(line.id) || line.reworded) byId.set(line.id, { name: line.name, statement: line.statement });
			skills = course.skills.filter((id) => byId.has(id)).map((id) => ({ id, ...byId.get(id)! }));
		}
		const tools: Record<string, AgentTool<any>> = { ...materialTools({ chatId: courseId, store: stores.materialStore }) };
		const proposal = await mapCourseTerms({ title: course.title, skills, glossary, language }, { engine: piEngineForSpec(spec), signal: controller.signal, tools, onStep: () => {}, courseId });
		const freshStored = stores.courseStore.getCourse(courseId);
		const fresh = freshStored ? safeCourse(freshStored) : undefined;
		if (!fresh || controller.signal.aborted) return;
		const error = proposal.dropped.length > 0 ? `The planner named ${proposal.dropped.length} term id(s) that are not in the glossary; they were dropped: ${proposal.dropped.slice(0, 8).join(", ")}` : undefined;
		if (target === "draft") {
			if (!fresh.draft) return;
			const base = approvalProposal(fresh, glossary)!;
			const merged = mergeMappingPass(base, proposal, new Set(fresh.draft.skills.map((s) => s.key)));
			const coverage: DraftCoverage = {
				dropped: [...new Set([...(fresh.draft.coverage?.dropped ?? []), ...proposal.dropped])],
				incomplete: proposal.incomplete,
				shown: proposal.shown,
				...merged,
				...stampOf(fresh),
				...(fresh.draft.coverage?.edited?.length ? { edited: fresh.draft.coverage.edited } : {}),
				...(fresh.draft.coverage?.linkEdits?.length ? { linkEdits: fresh.draft.coverage.linkEdits } : {}),
			};
			settle({ draft: { ...(freshStored!.draft as CourseDraft), coverage }, coverageError: error });
			return;
		}
		// the pass only adds assignments for terms with no decision; what would change one is a suggestion
		const existing = fresh.coverage ?? { updatedAt: "", items: [], links: [] };
		const merged = mergeMappingPass(existing, proposal, new Set(fresh.skills));
		settle({ coverage: { ...merged, updatedAt: new Date().toISOString() }, coverageError: error });
	} catch (err) {
		if (controller.signal.aborted) return;
		settle({ coverageError: err instanceof Error ? err.message : String(err) });
	}
}

/** The leave-unassigned reason, in the class's language. */
export const leftAtApprovalReason = (language: LessonLanguage): string => lessonLabels(language).coverage.leftAtApproval;
