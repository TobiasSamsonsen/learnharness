import { randomBytes } from "node:crypto";
import { CARDS_PER_MINUTE, cardCounts, cardRound, cardsFromSubmitted, cardsTomorrow, editedVariants, readCardReview, withoutDisputed, type Card, type CardListView, type CardRoundView, type CardSet, type RoundQuery } from "../core/cards.ts";
import type { CourseRecord } from "../core/contracts.ts";
import { sessionFinishOf } from "../core/course-session.ts";
import { emit } from "../core/events.ts";
import { daysUntil } from "../core/exam-plan.ts";
import { resolveRoleSpec } from "../core/settings-resolution.ts";
import { piEngineForSpec, type PiEngine } from "../agent/models.ts";
import { checkCards, writeCards } from "../agent/subagents/card-writer.ts";
import { materialTools } from "../agent/tools/materials.ts";
import { scanChats } from "../store/chats.ts";
import { cardStore } from "../store/cards.ts";
import { cancelCourseCards, cardCourseOf, cardRunKey, cardRuns, type CardRun } from "./card-courses.ts";
import { courseLanguageOf, skillBackground } from "./courses.ts";
import { effectiveSettings, stores } from "./stores.ts";
import { activeCourses, buildCourseContext } from "./today-overview.ts";

/**
 * A course's cards (docs/cards.md): making them in the background, skill by skill, and taking a round. Answers only add to the
 * list of answers; nothing here touches what a skill's understanding is.
 */

type Result<T> = { ok: true; value: T } | { ok: false; status: number; error: string };
const fail = (status: number, error: string) => ({ ok: false, status, error }) as const;

const AT_ONCE = 3;
const WRITE_MS = 5 * 60_000;
const CHECK_MS = 4 * 60_000;
const newCardId = () => `card_${randomBytes(8).toString("hex")}`;

/** Test seams: the model jobs, and the engine they run on. */
export const cardAgents: { write: typeof writeCards; check: typeof checkCards } = { write: writeCards, check: checkCards };
export const cardEngineOverride: { current?: PiEngine } = {};

function engineOf(role: "cardWriter" | "checker"): PiEngine | undefined {
	if (cardEngineOverride.current) return cardEngineOverride.current;
	const spec = resolveRoleSpec(role, stores.settingsStore.readSettings());
	if (!spec) return undefined;
	try { return piEngineForSpec(spec); } catch { return undefined; }
}

// ─── making cards ───────────────────────────────────────────────────────────

const ACTIVE_KEY = Symbol.for("lh.cardRunsActive");
const active = (): Set<CardRun> => { const g = globalThis as Record<symbol, Set<CardRun> | undefined>; return (g[ACTIVE_KEY] ??= new Set()); };

function pump(): void {
	for (const [key, run] of cardRuns()) {
		if (active().size >= AT_ONCE) return;
		if (active().has(run)) continue;
		active().add(run);
		void makeOne(run).finally(() => {
			active().delete(run);
			if (cardRuns().get(key) === run) cardRuns().delete(key);
			emit("courses-changed", {});
			pump();
		});
	}
}

async function makeOne(run: CardRun): Promise<void> {
	const { courseId, skillId, controller } = run;
	// read again before each write: a card may be removed while the model works
	const save = (change: (set: CardSet) => CardSet) => {
		if (controller.signal.aborted || !stores.courseStore.getCourse(courseId)) return;
		cardStore.saveSet({ ...change(cardStore.set(courseId, skillId) ?? emptySet(courseId, skillId)), updatedAt: new Date().toISOString() });
	};
	try {
		const course = stores.courseStore.getCourse(courseId);
		const background = skillBackground(courseId, skillId);
		if (!course || !background) return;
		const engine = engineOf("cardWriter");
		if (!engine) throw new Error("No model is set up for writing cards (Settings, Models and agent)");
		const existing = cardStore.set(courseId, skillId)?.cards ?? [];
		const submitted = await cardAgents.write(
			{ course: course.title, ...background, existing, sources: stores.materialStore.list(courseId).map((m) => m.name), language: courseLanguageOf(course) },
			{ engine, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(WRITE_MS)]), tools: materialTools({ chatId: courseId, store: stores.materialStore }) },
		);
		let cards = cardsFromSubmitted(submitted, newCardId);
		const checker = process.env.LH_ANSWER_CHECK === "0" || effectiveSettings().general.secondModelCheck === false ? undefined : engineOf("checker");
		if (checker) {
			try {
				const wrong = await cardAgents.check(cards, { engine: checker, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(CHECK_MS)]) });
				const number = new Map(cards.map((c, i) => [c.id, i + 1]));
				cards = withoutDisputed(cards, (c, v) => wrong.has(`${number.get(c.id)}.${v + 1}`));
			} catch (err) {
				if (controller.signal.aborted) return;
				// like the check of a quiz: one that cannot run stops nothing
				console.error(`[cards] ${courseId}/${skillId}: the check did not run:`, err);
			}
		}
		if (cards.length === 0) throw new Error("The second model disagreed with every card");
		save(({ error: _error, ...set }) => ({ ...set, cards: [...set.cards, ...cards], madeAt: set.madeAt ?? new Date().toISOString() }));
	} catch (err) {
		if (controller.signal.aborted) return;
		const text = err instanceof Error ? err.message : String(err);
		console.error(`[cards] ${courseId}/${skillId}:`, err);
		save((set) => ({ ...set, error: /abort|timed? ?out/i.test(text) ? "The model took too long" : text.slice(0, 300) }));
	}
}
const emptySet = (courseId: string, skillId: string): CardSet => ({ id: skillId, courseId, cards: [], removed: [], updatedAt: "" });

/** Make cards for these skills. Those that have cards are left out, unless `more` asks for additional ones. */
export function makeCards(courseId: string, rawSkills: unknown, more = false): Result<{ started: number }> {
	const course = stores.courseStore.getCourse(courseId);
	if (!course) return fail(404, "Unknown course");
	if (!Array.isArray(rawSkills) || rawSkills.length === 0) return fail(400, "Choose at least one skill");
	const own = new Set(course.skills);
	const skills = [...new Set(rawSkills)].filter((id): id is string => typeof id === "string" && own.has(id));
	if (skills.length === 0) return fail(400, "These skills are not in the course");
	if (!engineOf("cardWriter")) return fail(503, "No model is set up for writing cards (Settings, Models and agent)");
	const has = new Set(cardStore.sets(courseId).filter((s) => s.cards.length > 0).map((s) => s.id));
	const todo = skills.filter((id) => (more || !has.has(id)) && !cardRuns().has(cardRunKey(courseId, id)));
	for (const skillId of todo) cardRuns().set(cardRunKey(courseId, skillId), { courseId, skillId, more, controller: new AbortController() });
	pump();
	if (todo.length > 0) emit("courses-changed", {});
	return { ok: true, value: { started: todo.length } };
}

/** A finished lesson's cards. Once per skill: one that has a card file, also a failed or emptied one, is left alone. */
export function cardsAfterLesson(courseId: string, skillIds: readonly string[]): void {
	if (effectiveSettings().general.cardsAfterLesson === false || !engineOf("cardWriter")) return;
	const todo = skillIds.filter((id) => cardStore.set(courseId, id) === null);
	if (todo.length > 0) makeCards(courseId, todo);
}

/** After a turn of a Learn session: once the lesson is finished its skill's cards are made. Never blocks or fails the turn. */
export function triggerLessonCards(chatId: string): void {
	// a test's scripted lessons make none unless it brings its own model
	if (process.env.NODE_ENV === "test" && !cardEngineOverride.current) return;
	try {
		const record = stores.chatStore.getChat(chatId);
		if (record?.course?.mode === "learn" && sessionFinishOf(record.messages)) cardsAfterLesson(record.course.courseId, record.course.skillIds);
	} catch (err) {
		console.error(`[chat ${chatId}] making the lesson's cards failed:`, err);
	}
}

export function stopCards(courseId: string): void {
	cancelCourseCards(courseId);
	emit("courses-changed", {});
}

export function removeCard(courseId: string, skillId: string, cardId: string): boolean {
	const set = cardStore.set(courseId, skillId);
	if (!set?.cards.some((c) => c.id === cardId)) return false;
	cardStore.saveSet({ ...set, cards: set.cards.filter((c) => c.id !== cardId), removed: [...set.removed, cardId], updatedAt: new Date().toISOString() });
	emit("courses-changed", {});
	return true;
}

/** The learner's own words for a card. Its answers and so its schedule stay. */
export function editCard(courseId: string, raw: unknown): Result<Card> {
	const body = (typeof raw === "object" && raw !== null ? raw : {}) as { skillId?: unknown; cardId?: unknown; variants?: unknown };
	const set = typeof body.skillId === "string" ? cardStore.set(courseId, body.skillId) : null;
	const card = set?.cards.find((c) => c.id === body.cardId);
	if (!set || !card) return fail(404, "This card is no longer there");
	const edit = editedVariants(card, body.variants);
	if (!edit.ok) return fail(400, edit.error);
	const now = new Date().toISOString();
	const edited: Card = { ...card, variants: edit.variants, editedAt: now };
	cardStore.saveSet({ ...set, cards: set.cards.map((c) => (c.id === card.id ? edited : c)), updatedAt: now });
	emit("courses-changed", {});
	return { ok: true, value: edited };
}

// ─── reading and answering ──────────────────────────────────────────────────

export function cardList(courseId: string): CardListView | null {
	const course = stores.courseStore.getCourse(courseId);
	if (!course) return null;
	const c = cardCourseOf(course, buildCourseContext(scanChats()));
	const sets = new Map(c.sets.map((s) => [s.id, s]));
	const making = (id: string) => cardRuns().has(cardRunKey(courseId, id));
	return {
		counts: cardCounts(c, Date.now()),
		making: course.skills.filter(making).length,
		skills: [...c.skills].map(([skillId, name]) => {
			const set = sets.get(skillId);
			return { skillId, name, learned: c.learned.has(skillId), cards: set?.cards ?? [], ...(making(skillId) ? { making: true as const } : set?.error ? { error: set.error } : {}) };
		}),
	};
}

const over = (course: CourseRecord, now: number) => course.examDate !== undefined && daysUntil(course.examDate, now) < 0;

/** The cards to take now: one course's, or every active course's whose exam is not over. */
export function startCardRound(scope: RoundQuery): CardRoundView | null {
	const one = scope.courseId !== undefined ? stores.courseStore.getCourse(scope.courseId) : null;
	if (scope.courseId !== undefined && !one) return null;
	const now = Date.now();
	const ctx = buildCourseContext(scanChats());
	const courses = (one ? [one] : activeCourses().filter((c) => !over(c, now))).map((c) => cardCourseOf(c, ctx));
	return {
		cards: cardRound(courses, { ...(scope.skillIds ? { skillIds: scope.skillIds } : {}), ...(scope.early ? { early: true } : {}), ...(scope.minutes ? { limit: Math.max(5, Math.round(scope.minutes * CARDS_PER_MINUTE)) } : {}) }, now),
		tomorrow: courses.reduce((n, c) => n + cardsTomorrow(c, now), 0),
	};
}

/** Save one answer; the same one sent again counts once. */
export function answerCard(raw: unknown): Result<{ saved: true }> {
	const body = (typeof raw === "object" && raw !== null ? raw : {}) as { courseId?: unknown; skillId?: unknown };
	const review = readCardReview(raw);
	if (!review || typeof body.courseId !== "string" || typeof body.skillId !== "string") return fail(400, "That is not an answer to a card");
	// an answer from the future would hide the card until then
	if (review.at > Date.now() + 60_000) review.at = Date.now();
	if (!stores.courseStore.getCourse(body.courseId)) return fail(404, "Unknown course");
	const set = cardStore.set(body.courseId, body.skillId);
	if (!set || !(set.cards.some((c) => c.id === review.cardId) || set.removed.includes(review.cardId))) return fail(404, "Unknown card");
	cardStore.addReview(body.courseId, review);
	return { ok: true, value: { saved: true } };
}
