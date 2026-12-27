/**
 * Course cards (docs/cards.md): short questions on a course's skills for spare minutes on a phone. PURE, browser-safe.
 *
 * A supplement to the sessions: answering cards never changes what a skill's understanding is. A card has its own FSRS memory,
 * derived from the list of answers on every read, like a skill's; nothing but the cards and the answers is stored.
 */

import { needsFadingReview, retrievability, reviewAt, reviewState, type Grade, type SkillState } from "./mastery.ts";
import { localMidnight } from "./exam-plan.ts";

// ─── the cards ──────────────────────────────────────────────────────────────

export const CARD_TYPES = ["fact", "trueFalse", "choice", "mental"] as const;
export type CardType = (typeof CARD_TYPES)[number];

/** One wording of a card. Which one is shown changes from time to time, so the answer is not learned by its looks. */
export interface CardVariant {
	question: string;
	/** What is shown after the answer: the fact, the reason, or the result and its step. */
	answer: string;
	/** trueFalse: is the claim true? */
	truth?: boolean;
	/** choice: the options, and which one is right. */
	options?: string[];
	correct?: number;
}
export interface Card {
	id: string;
	type: CardType;
	variants: CardVariant[];
	/** When the learner last changed its words; of two devices' copies the latest edit is kept. */
	editedAt?: string;
}

/** The cards of one skill in one course: cards/<courseId>/<skillId>.json. */
export interface CardSet {
	/** The skill's id. */
	id: string;
	courseId: string;
	cards: Card[];
	/** Cards the learner took away; kept so another device cannot bring them back. */
	removed: string[];
	madeAt?: string;
	updatedAt: string;
	/** Why the last attempt to make cards failed. */
	error?: string;
}

/** One answer: card-reviews/<courseId>/<YYYY-MM>.json holds a month of them. */
export interface CardReview {
	/** Made by the page that shows the card, so an answer sent twice counts once. */
	id: string;
	cardId: string;
	variant: number;
	/** ms */
	at: number;
	grade: Grade;
}

/** The app marks these itself; the others are revealed and rated by the learner. */
export const isMarked = (type: CardType): boolean => type === "trueFalse" || type === "choice";

export const CARDS_NEW_PER_DAY = 20;
/** A card takes about a quarter of a minute. */
export const CARDS_PER_MINUTE = 4;
const CARDS_MAX = 12;
const MENTAL_MIN_VARIANTS = 3;
const QUESTION_MAX = 500;
const ANSWER_MAX = 900;

// ─── what a model may submit ────────────────────────────────────────────────

/** A card as the writer submits it. */
export interface SubmittedCard {
	type: CardType;
	variants: Array<{ question: string; answer: string; truth?: boolean; options?: Array<{ text: string; correct: boolean }> }>;
}

const plain = (s: string): string => s.toLowerCase().replace(/\s+/g, " ").trim();

/** A formula written without $ signs, which the page would show as code: "y_{n+1}", "x_0", "\\frac". Null: none. Pure. */
export function bareMath(text: string): string | null {
	const prose = text.replace(/```[\s\S]*?```|`[^`]*`|\$\$[\s\S]*?\$\$|\$[^$]*\$/g, " ");
	return /\S*(?:[_^]\{|\\[a-zA-Z]{2,}|(?<![A-Za-z0-9_])[A-Za-z][_^][A-Za-z0-9](?![A-Za-z0-9_]))\S*/.exec(prose)?.[0] ?? null;
}

/** What is wrong with submitted cards, in words the writer can act on. Empty: nothing. */
export function submittedCardProblems(cards: readonly SubmittedCard[], existing: readonly Card[], least: number): string[] {
	const problems: string[] = [];
	if (cards.length < least) problems.push(`Submit at least ${least} card${least === 1 ? "" : "s"}`);
	if (cards.length > CARDS_MAX) problems.push(`Submit at most ${CARDS_MAX} cards`);
	const seen = new Set(existing.flatMap((c) => c.variants.map((v) => plain(v.question))));
	cards.forEach((card, i) => {
		const say = (what: string) => problems.push(`Card ${i + 1} (${card.type}): ${what}`);
		if (card.variants.length === 0) say("it has no variants");
		for (const v of card.variants) {
			if (!v.question.trim() || !v.answer.trim()) say("the question and the answer must both have text");
			if (v.question.length > QUESTION_MAX) say("the question is too long for a phone screen");
			if (v.answer.length > ANSWER_MAX) say("the answer is too long for a phone screen");
			const bare = [v.question, v.answer, ...(card.type === "choice" ? (v.options ?? []).map((o) => o.text) : [])].map(bareMath).find((m) => m !== null);
			if (bare) say(`put every formula in $...$ and code in backticks; this one is in neither: ${bare}`);
			const key = plain(v.question);
			if (key && seen.has(key)) say(`this question is already used: "${v.question.slice(0, 80)}"`);
			seen.add(key);
			if (card.type === "trueFalse" && typeof v.truth !== "boolean") say("every version needs `truth`");
			if (card.type === "choice") {
				const options = v.options ?? [];
				if (options.length < 3 || options.length > 4) say("give 3 or 4 options");
				if (options.some((o) => !o.text.trim()) || new Set(options.map((o) => plain(o.text))).size !== options.length) say("the options must be different and have text");
				if (options.filter((o) => o.correct).length !== 1) say("exactly one option is correct");
			}
		}
		if (card.type === "trueFalse" && !(card.variants.some((v) => v.truth === true) && card.variants.some((v) => v.truth === false))) say("give at least one true and one false version");
		if (card.type === "mental" && card.variants.length < MENTAL_MIN_VARIANTS) say("give 4 variants");
	});
	return problems;
}

/** "4. Bring it down" is an answer, not the fourth point of a list: Markdown would indent it. */
const stored = (text: string): string => {
	const t = text.trim();
	return t.includes("\n") ? t : t.replace(/^(\d+)([.)])(?=\s)/, "$1\\$2");
};

/** Accepted cards as they are stored. */
export function cardsFromSubmitted(cards: readonly SubmittedCard[], newId: () => string): Card[] {
	return cards.map((c) => ({
		id: newId(),
		type: c.type,
		variants: c.variants.map((v) => ({
			question: stored(v.question),
			answer: stored(v.answer),
			...(c.type === "trueFalse" ? { truth: v.truth === true } : {}),
			...(c.type === "choice" ? { options: (v.options ?? []).map((o) => stored(o.text)), correct: (v.options ?? []).findIndex((o) => o.correct) } : {}),
		})),
	}));
}

/** Stored text as the learner typed or would type it: without the backslash `stored` put in. */
export const typedCardText = (text: string): string => (text.includes("\n") ? text : text.replace(/^(\d+)\\([.)])(?=\s)/, "$1$2"));

/**
 * The learner's new words for a card, or why they cannot be saved. The kind, the number of wordings and the number of options
 * stay: an answer names the wording it was given to by its place. Looser than what the writer must keep to: only what would
 * break the card is refused. Pure.
 */
export function editedVariants(card: Card, raw: unknown): { ok: true; variants: CardVariant[] } | { ok: false; error: string } {
	const no = (error: string) => ({ ok: false, error }) as const;
	if (!Array.isArray(raw) || raw.length !== card.variants.length) return no("This card has changed. Close it and open it again");
	const variants: CardVariant[] = [];
	for (const [i, had] of card.variants.entries()) {
		const v = readVariant(card.type, raw[i]);
		if (!v || v.options?.length !== had.options?.length) return no("This card has changed. Close it and open it again");
		if (!v.question.trim() || !v.answer.trim()) return no("The question and the answer need text");
		if (v.question.trim().length > QUESTION_MAX) return no(`The question is too long. Use at most ${QUESTION_MAX} characters`);
		if (v.answer.trim().length > ANSWER_MAX) return no(`The answer is too long. Use at most ${ANSWER_MAX} characters`);
		if (v.options?.some((o) => !o.trim())) return no("Every option needs text");
		if (v.options && new Set(v.options.map(plain)).size !== v.options.length) return no("Two options are the same");
		variants.push({ ...v, question: stored(v.question), answer: stored(v.answer), ...(v.options ? { options: v.options.map(stored) } : {}) });
	}
	if (card.type === "trueFalse" && !(variants.some((v) => v.truth) && variants.some((v) => !v.truth))) return no("Keep at least one true and one false version");
	return { ok: true, variants };
}

/** The cards without the variants a second model disagreed with; a card that no longer works without them goes too. */
export function withoutDisputed(cards: readonly Card[], disputed: (card: Card, variant: number) => boolean): Card[] {
	return cards.flatMap((card) => {
		const variants = card.variants.filter((_, i) => !disputed(card, i));
		if (variants.length === card.variants.length) return [card];
		const works = card.type === "trueFalse" ? variants.some((v) => v.truth) && variants.some((v) => !v.truth) : variants.length >= (card.type === "mental" ? 2 : 1);
		return works ? [{ ...card, variants }] : [];
	});
}

// ─── files ──────────────────────────────────────────────────────────────────

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

function readVariant(type: CardType, raw: unknown): CardVariant | null {
	if (!isObj(raw) || typeof raw.question !== "string" || typeof raw.answer !== "string") return null;
	const base = { question: raw.question, answer: raw.answer };
	if (type === "trueFalse") return typeof raw.truth === "boolean" ? { ...base, truth: raw.truth } : null;
	if (type !== "choice") return base;
	const options = strings(raw.options);
	return typeof raw.correct === "number" && options[raw.correct] !== undefined ? { ...base, options, correct: raw.correct } : null;
}

/** A file's cards; anything malformed is left out. Null when it is not a card file. */
export function readCardSet(raw: unknown): CardSet | null {
	if (!isObj(raw) || typeof raw.id !== "string" || typeof raw.courseId !== "string" || !Array.isArray(raw.cards)) return null;
	const cards = raw.cards.flatMap((c): Card[] => {
		if (!isObj(c) || typeof c.id !== "string" || !(CARD_TYPES as readonly unknown[]).includes(c.type) || !Array.isArray(c.variants)) return [];
		const type = c.type as CardType;
		const variants = c.variants.flatMap((v) => readVariant(type, v) ?? []);
		return variants.length > 0 ? [{ id: c.id, type, variants, ...(typeof c.editedAt === "string" ? { editedAt: c.editedAt } : {}) }] : [];
	});
	return {
		id: raw.id, courseId: raw.courseId, cards, removed: strings(raw.removed),
		updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : "",
		...(typeof raw.madeAt === "string" ? { madeAt: raw.madeAt } : {}),
		...(typeof raw.error === "string" ? { error: raw.error } : {}),
	};
}

const GRADE_SET = new Set<unknown>(["again", "hard", "good", "easy"]);
const REVIEW_ID = /^[A-Za-z0-9_-]{6,64}$/;

/** One answer from a file or a request; null when it is not one. */
export function readCardReview(raw: unknown): CardReview | null {
	if (!isObj(raw) || typeof raw.id !== "string" || !REVIEW_ID.test(raw.id) || typeof raw.cardId !== "string" || !GRADE_SET.has(raw.grade)) return null;
	if (typeof raw.at !== "number" || !Number.isFinite(raw.at) || raw.at <= 0) return null;
	const variant = typeof raw.variant === "number" && Number.isInteger(raw.variant) && raw.variant >= 0 ? raw.variant : 0;
	return { id: raw.id, cardId: raw.cardId, variant, at: raw.at, grade: raw.grade as Grade };
}
export const readCardReviews = (raw: unknown): CardReview[] => (Array.isArray(raw) ? raw.flatMap((r) => readCardReview(r) ?? []) : []);

/** Two devices' cards of one skill: every card either has in its latest wording, without those either took away. */
export function mergeCardSets(a: CardSet, b: CardSet): CardSet {
	const [newer, older] = a.updatedAt >= b.updatedAt ? [a, b] : [b, a];
	const removed = [...new Set([...older.removed, ...newer.removed])].sort();
	const cards = new Map(older.cards.map((c) => [c.id, c]));
	// the newer file may hold the older words: something else in it was changed last
	for (const c of newer.cards) if ((cards.get(c.id)?.editedAt ?? "") <= (c.editedAt ?? "")) cards.set(c.id, c);
	for (const id of removed) cards.delete(id);
	const madeAt = [a.madeAt, b.madeAt].filter((x) => x !== undefined).sort().at(-1);
	const { madeAt: _made, ...rest } = newer;
	return { ...rest, cards: [...cards.values()], removed, ...(madeAt ? { madeAt } : {}) };
}

/** Two devices' answers: all of them, each once, in time order. */
export function mergeCardReviews(a: readonly CardReview[], b: readonly CardReview[]): CardReview[] {
	return [...new Map([...a, ...b].map((r) => [r.id, r])).values()].sort((x, y) => x.at - y.at || (x.id < y.id ? -1 : 1));
}

// ─── the schedule ───────────────────────────────────────────────────────────

export interface CardMemory {
	state: SkillState;
	/** ms of the first answer ever. */
	first: number;
	/** ms of the last answer, counted or not. */
	last: number;
	/** Variant → when it was last shown. */
	shown: Map<number, number>;
}

/** Every answered card's memory. Only the first answer of a day moves it: getting a card right a minute after seeing its answer says little. */
export function cardMemories(reviews: readonly CardReview[]): Map<string, CardMemory> {
	const out = new Map<string, CardMemory>();
	for (const r of [...reviews].sort((a, b) => a.at - b.at)) {
		const m = out.get(r.cardId);
		if (!m) {
			out.set(r.cardId, { state: reviewState(undefined, r.grade, r.at), first: r.at, last: r.at, shown: new Map([[r.variant, r.at]]) });
			continue;
		}
		if (m.last < localMidnight(r.at)) m.state = reviewState(m.state, r.grade, r.at);
		m.last = r.at;
		m.shown.set(r.variant, r.at);
	}
	return out;
}

const nextMidnight = (now: number): number => {
	const d = new Date(now);
	return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
};

/** Is an answered card due today? The whole day counts, so a card does not turn up an hour after a round. */
export function cardDue(m: CardMemory, now: number, examAt?: number): boolean {
	if (m.last >= localMidnight(now)) return false;
	return reviewAt(m.state) < nextMidnight(now) || (examAt !== undefined && needsFadingReview(m.state, now, examAt));
}

/** One course as the cards see it. */
export interface CardCourse {
	courseId: string;
	title: string;
	sets: readonly CardSet[];
	reviews: readonly CardReview[];
	/** Skill id → name, for the course's own skills. */
	skills: ReadonlyMap<string, string>;
	learned: ReadonlySet<string>;
	/** The exam, when one is coming (core/exam-plan.ts examInstant). */
	examAt?: number;
}

export interface CardCounts {
	due: number;
	/** New cards still to come today. */
	fresh: number;
	/** Cards on skills that are not learned yet. */
	waiting: number;
	total: number;
	/** Cards answered today. */
	answeredToday: number;
}

interface Placed { set: CardSet; card: Card; memory?: CardMemory }

function sortOut(c: CardCourse, now: number): { due: Placed[]; fresh: Placed[]; waiting: Placed[]; all: Placed[] } {
	const memories = cardMemories(c.reviews);
	const all = c.sets
		.filter((s) => c.skills.has(s.id))
		.sort((a, b) => (a.madeAt ?? "").localeCompare(b.madeAt ?? "") || a.id.localeCompare(b.id))
		.flatMap((set) => set.cards.map((card): Placed => { const memory = memories.get(card.id); return { set, card, ...(memory ? { memory } : {}) }; }));
	const ready = all.filter((p) => c.learned.has(p.set.id));
	const today = localMidnight(now);
	const introduced = ready.filter((p) => p.memory && p.memory.first >= today).length;
	return {
		all,
		due: ready.filter((p) => p.memory && cardDue(p.memory, now, c.examAt)),
		fresh: ready.filter((p) => !p.memory).slice(0, Math.max(0, CARDS_NEW_PER_DAY - introduced)),
		waiting: all.filter((p) => !c.learned.has(p.set.id)),
	};
}

export function cardCounts(c: CardCourse, now: number): CardCounts {
	const s = sortOut(c, now);
	return { due: s.due.length, fresh: s.fresh.length, waiting: s.waiting.length, total: s.all.length, answeredToday: s.all.filter((p) => p.memory && p.memory.last >= localMidnight(now)).length };
}

/** How many cards come up on the next day: what falls due then, and the new ones that did not fit today. */
export function cardsTomorrow(c: CardCourse, now: number): number {
	const s = sortOut(c, nextMidnight(now) + 12 * 3_600_000);
	return s.due.length + s.fresh.length;
}

// ─── a round ────────────────────────────────────────────────────────────────

/** A card in a round, with every variant: one that is missed comes back in another wording. */
export interface RoundCard {
	courseId: string;
	courseTitle: string;
	skillId: string;
	skillName: string;
	card: Card;
	variant: number;
	isNew: boolean;
}

export interface RoundScope {
	/** Only these skills. */
	skillIds?: readonly string[];
	/** Everything in scope that was not answered today, learned or not ("Study anyway"). */
	early?: boolean;
	/** At most so many cards. */
	limit?: number;
}

/** A random order (Fisher-Yates); a copy, never the input. */
export function shuffled<T>(items: readonly T[], random: () => number = Math.random): T[] {
	const out = [...items];
	for (let i = out.length - 1; i > 0; i--) {
		const j = Math.floor(random() * (i + 1));
		[out[i], out[j]] = [out[j]!, out[i]!];
	}
	return out;
}

/** The variant to show: one never seen, else the one seen longest ago. */
export function pickVariant(card: Card, shown: ReadonlyMap<number, number> | undefined, random: () => number = Math.random): number {
	const all = card.variants.map((_, i) => i);
	const unseen = all.filter((i) => !shown?.has(i));
	if (unseen.length > 0) return unseen[Math.floor(random() * unseen.length)]!;
	return all.sort((a, b) => shown!.get(a)! - shown!.get(b)!)[0]!;
}

/** The cards of a round: what is due, then what is new, with the courses mixed. */
export function cardRound(courses: readonly CardCourse[], scope: RoundScope, now: number, random: () => number = Math.random): RoundCard[] {
	const wanted = scope.skillIds ? new Set(scope.skillIds) : null;
	const inScope = (p: Placed) => !wanted || wanted.has(p.set.id);
	const due: Array<Placed & { course: CardCourse }> = [];
	const fresh: typeof due = [];
	const rest: typeof due = [];
	for (const course of courses) {
		const s = sortOut(course, now);
		const of = (list: Placed[]) => list.filter(inScope).map((p) => ({ ...p, course }));
		if (!scope.early) {
			due.push(...of(s.due));
			fresh.push(...of(s.fresh));
			continue;
		}
		const today = localMidnight(now);
		for (const p of of(s.all)) {
			if (!p.memory) fresh.push(p);
			else if (p.memory.last >= today) continue;
			else (cardDue(p.memory, now, course.examAt) ? due : rest).push(p);
		}
	}
	rest.sort((a, b) => retrievability(a.memory!.state, now) - retrievability(b.memory!.state, now));
	const queue = [...shuffled(due, random), ...shuffled(fresh, random), ...rest];
	return queue.slice(0, scope.limit ?? queue.length).map(({ course, set, card, memory }) => ({
		courseId: course.courseId, courseTitle: course.title, skillId: set.id, skillName: course.skills.get(set.id) ?? set.id,
		card, variant: pickVariant(card, memory?.shown, random), isNew: memory === undefined,
	}));
}

// ─── what the pages are given ───────────────────────────────────────────────

export interface CardSkillRow {
	skillId: string;
	name: string;
	learned: boolean;
	cards: Card[];
	making?: true;
	error?: string;
}
/** GET /api/courses/[id]/cards */
export interface CardListView {
	counts: CardCounts;
	/** One per skill of the course, in the course's order. */
	skills: CardSkillRow[];
	/** Skills whose cards are being made or wait for it. */
	making: number;
}
/** What the ending of a lesson says about its cards. */
export interface LessonCards { status: "making" | "ready" | "failed"; count: number }

/** GET /api/cards/round */
export interface CardRoundView {
	cards: RoundCard[];
	/** How many come up tomorrow. */
	tomorrow: number;
}

/** What a round is asked for with, in its address. */
export interface RoundQuery {
	courseId?: string;
	skillIds?: string[];
	early?: boolean;
	minutes?: number;
}

export function parseRoundScope(q: Record<string, string | string[] | undefined>): RoundQuery {
	const one = (name: string) => (typeof q[name] === "string" ? q[name] : undefined);
	const skillIds = one("skills")?.split(",").filter(Boolean) ?? [];
	const minutes = Number(one("minutes"));
	return {
		...(one("course") ? { courseId: one("course")! } : {}),
		...(skillIds.length > 0 ? { skillIds } : {}),
		...(one("early") === "1" ? { early: true } : {}),
		...(Number.isFinite(minutes) && minutes >= 1 && minutes <= 120 ? { minutes } : {}),
	};
}

/** Where a round is. */
export function roundHref(scope: RoundQuery): string {
	const q = new URLSearchParams();
	if (scope.courseId) q.set("course", scope.courseId);
	if (scope.skillIds) q.set("skills", scope.skillIds.join(","));
	if (scope.early) q.set("early", "1");
	if (scope.minutes) q.set("minutes", String(scope.minutes));
	const query = q.toString();
	return query ? `/cards?${query}` : "/cards";
}
