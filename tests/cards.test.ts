/**
 * A course's cards (docs/cards.md): the schedule and a round of them, two devices' copies, what the writer may submit, and the
 * whole way from a finished lesson to an answer on the scripted model. LH_DATA_DIR isolates.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, beforeEach, describe, it } from "node:test";

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "lh-cards-"));
process.env.LH_DATA_DIR = TMP_DATA;
process.env.LH_FAKE_MODEL = "1";
after(() => fs.rmSync(TMP_DATA, { recursive: true, force: true }));

const core = await import("../src/core/cards.ts");
const { mergeFile } = await import("../src/core/sync-merge.ts");
const { syncScope } = await import("../src/core/sync-plan.ts");
const { itemKeyOf } = await import("../src/core/sync-setup.ts");
const { fitNow } = await import("../src/core/study-plan.ts");
const { newMessageId } = await import("../src/core/native-messages.ts");
const { skillStore } = await import("../src/store/skills.ts");
const { courseStore } = await import("../src/store/courses.ts");
const { chatStore } = await import("../src/store/chats.ts");
const { settingsStore } = await import("../src/store/settings.ts");
const { cardStore } = await import("../src/store/cards.ts");
const { fakeEngine } = await import("../src/agent/fake-model/index.ts");
const cards = await import("../src/server/cards.ts");
const { cardRunCount } = await import("../src/server/card-courses.ts");
const courses = await import("../src/server/courses.ts");
const listRoute = await import("../app/api/courses/[id]/cards/route.ts");
const roundRoute = await import("../app/api/cards/round/route.ts");

import type { Card, CardCourse, CardReview, CardSet, SubmittedCard } from "../src/core/cards.ts";
import type { LhMessage } from "../src/core/native-messages.ts";

const at = (day: number, hour = 12) => new Date(2026, 9, day, hour).getTime();
const fact = (id: string): Card => ({ id, type: "fact", variants: [{ question: `q ${id}`, answer: "a" }] });
const mental = (id: string): Card => ({ id, type: "mental", variants: [1, 2, 3, 4].map((n) => ({ question: `${id} ${n}`, answer: "a" })) });
let reviewNo = 0;
const answer = (cardId: string, when: number, grade: CardReview["grade"] = "good", variant = 0): CardReview => ({ id: `review_${++reviewNo}`, cardId, variant, at: when, grade });
const set = (id: string, list: Card[], extra: Partial<CardSet> = {}): CardSet => ({ id, courseId: "c", cards: list, removed: [], madeAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z", ...extra });
const course = (extra: Partial<CardCourse> = {}): CardCourse => ({ courseId: "c", title: "Calc", sets: [set("a", [fact("a1"), mental("a2")]), set("b", [fact("b1")])], reviews: [], skills: new Map([["a", "A"], ["b", "B"]]), learned: new Set(["a"]), ...extra });
const ids = (round: ReturnType<typeof core.cardRound>) => round.map((r) => r.card.id).sort();

describe("the schedule", () => {
	it("offers cards on learned skills; the others wait", () => {
		assert.deepEqual(core.cardCounts(course(), at(1)), { due: 0, fresh: 2, waiting: 1, total: 3, answeredToday: 0 });
		assert.deepEqual(ids(core.cardRound([course()], {}, at(1))), ["a1", "a2"]);
	});
	it("Study anyway takes them all, but not one answered today", () => {
		assert.deepEqual(ids(core.cardRound([course()], { early: true }, at(1))), ["a1", "a2", "b1"]);
		assert.deepEqual(ids(core.cardRound([course({ reviews: [answer("b1", at(1, 8))] })], { early: true, skillIds: ["b"] }, at(1))), []);
	});
	it("a missed card is due the next day, a known one later, and neither again the same day", () => {
		const c = course({ reviews: [answer("a1", at(1), "again"), answer("a2", at(1), "easy")] });
		assert.equal(core.cardCounts(c, at(1, 20)).due, 0);
		assert.deepEqual(ids(core.cardRound([c], {}, at(2, 7))), ["a1"]);
		assert.deepEqual(ids(core.cardRound([c], {}, at(30))), ["a1", "a2"]);
		assert.equal(core.cardsTomorrow(c, at(1)), 1);
	});
	it("only the first answer of a day moves the schedule", () => {
		const once = core.cardMemories([answer("a1", at(1), "again")]).get("a1")!;
		const twice = core.cardMemories([answer("a1", at(1), "again"), answer("a1", at(1, 13), "good", 1)]).get("a1")!;
		assert.equal(twice.state.stability, once.state.stability);
		assert.equal(twice.shown.size, 2, "but it counts as shown");
	});
	it("takes at most 20 new cards a day, and the rest the day after", () => {
		const many = Array.from({ length: 30 }, (_, i) => fact(`n${i}`));
		const c = course({ sets: [set("a", many)] });
		assert.equal(core.cardCounts(c, at(1)).fresh, 20);
		const reviews = many.slice(0, 5).map((m) => answer(m.id, at(1), "easy"));
		assert.equal(core.cardCounts({ ...c, reviews }, at(1, 15)).fresh, 15);
		assert.equal(core.cardCounts({ ...c, reviews }, at(2)).fresh, 20);
	});
	it("brings a card forward when it would be forgotten by the exam", () => {
		const c = course({ sets: [set("a", [fact("a1")])], reviews: [answer("a1", at(1), "easy")] });
		assert.equal(core.cardCounts(c, at(6)).due, 0);
		assert.equal(core.cardCounts({ ...c, examAt: at(12) }, at(6)).due, 1);
	});
	it("shows a wording not seen, then the one seen longest ago", () => {
		const m = mental("m");
		assert.equal(core.pickVariant(m, new Map([[0, 1], [1, 2], [3, 3]])), 2);
		assert.equal(core.pickVariant(m, new Map([[0, 4], [1, 2], [2, 9], [3, 3]])), 1);
	});
	it("a round has a limit when there is a time, and reads its address back", () => {
		assert.equal(core.cardRound([course()], { limit: 1 }, at(1)).length, 1);
		const scope = { courseId: "c", skillIds: ["a", "b"], early: true, minutes: 5 };
		assert.deepEqual(core.parseRoundScope(Object.fromEntries(new URLSearchParams(core.roundHref(scope).split("?")[1]))), scope);
		assert.equal(core.roundHref({}), "/cards");
	});
	it("fills a short while with cards, and leaves a long one to the sessions", () => {
		assert.deepEqual(fitNow(5, [], 30), [{ kind: "cards", courseId: "", title: "All courses", cards: 20, minutes: 5 }]);
		assert.deepEqual(fitNow(5, [], 3).map((b) => b.minutes), [1]);
		const lesson = { courseId: "c", title: "Calc", reviewDue: 0, reviewMinutes: 3, practice: 0, lesson: { skillId: "a", name: "A", weight: 1, minutes: 30, lengths: [{ length: 20, minutes: 20 }] } };
		assert.deepEqual(fitNow(40, [lesson], 30).map((b) => b.kind), ["lesson", "cards"]);
		assert.deepEqual(fitNow(40, [lesson]).map((b) => b.kind), ["lesson"]);
	});
});

describe("two devices", () => {
	const merge = (file: string, local: unknown, remote: unknown) => JSON.parse(mergeFile({ path: file, base: null, local: JSON.stringify(local), remote: JSON.stringify(remote), prefer: "local" }).content!);
	it("both folders travel and belong to their course", () => {
		for (const file of ["cards/course_1/sk_1.json", "card-reviews/course_1/2026-10.json"]) {
			assert.equal(syncScope(file), "include");
			assert.equal(itemKeyOf(file), "course_1");
		}
	});
	it("every answer is kept once", () => {
		const [x, y, z] = [answer("a1", at(1)), answer("a1", at(2)), answer("a2", at(1, 15))] as [CardReview, CardReview, CardReview];
		const out = merge("card-reviews/c/2026-10.json", { id: "2026-10", reviews: [x, y] }, { id: "2026-10", reviews: [x, z] });
		assert.deepEqual(out.reviews.map((r: CardReview) => r.id), [x.id, z.id, y.id]);
	});
	it("cards from both are kept, and one that was removed stays away", () => {
		const out = merge("cards/c/a.json", set("a", [fact("1"), fact("2")]), set("a", [fact("2"), fact("3")], { removed: ["1"], updatedAt: "2026-09-01T00:00:00Z" }));
		assert.deepEqual([out.cards.map((c: Card) => c.id).sort(), out.removed], [["2", "3"], ["1"]]);
	});
	it("the latest edit of a card is kept, whichever file is newer, and a removed card stays away", () => {
		const says = (id: string, question: string, editedAt?: string): Card => ({ id, type: "fact", variants: [{ question, answer: "a" }], ...(editedAt ? { editedAt } : {}) });
		const phone = set("a", [says("1", "old"), says("2", "second", "2026-10-03T00:00:00Z")], { removed: ["3"], updatedAt: "2026-10-05T00:00:00Z" });
		const pc = set("a", [says("1", "mine", "2026-10-02T00:00:00Z"), says("2", "first", "2026-10-02T00:00:00Z"), says("3", "edited", "2026-10-04T00:00:00Z")], { updatedAt: "2026-10-04T00:00:00Z" });
		for (const out of [merge("cards/c/a.json", phone, pc), merge("cards/c/a.json", pc, phone)]) {
			assert.deepEqual(out.cards.map((c: Card) => [c.id, c.variants[0]!.question, c.editedAt]), [["1", "mine", "2026-10-02T00:00:00Z"], ["2", "second", "2026-10-03T00:00:00Z"]]);
		}
	});
});

describe("the learner's own words", () => {
	const claim: Card = { id: "t", type: "trueFalse", variants: [{ question: "t", answer: "a", truth: true }, { question: "u", answer: "a", truth: false }] };
	const choice: Card = { id: "c", type: "choice", variants: [{ question: "c", answer: "a", options: ["x", "y", "z"], correct: 1 }] };
	const why = (card: Card, variants: unknown) => { const r = core.editedVariants(card, variants); return r.ok ? "" : r.error; };
	it("takes each kind, also what the writer may not submit", () => {
		const two: Card = { id: "m", type: "mental", variants: [{ question: "m1", answer: "a" }, { question: "m2", answer: "a" }] };
		assert.equal(why(two, [{ question: "y_{n+1}", answer: "b" }, { question: "m2", answer: "a" }]), "", "two wordings, and a bare formula");
		assert.deepEqual(core.editedVariants(claim, claim.variants.map((v) => ({ ...v, truth: !v.truth }))), { ok: true, variants: claim.variants.map((v) => ({ ...v, truth: !v.truth })) });
		assert.deepEqual(core.editedVariants(choice, [{ question: " c2 ", answer: "4. Halve it", options: ["x", "y", "w"], correct: 2 }]), { ok: true, variants: [{ question: "c2", answer: "4\\. Halve it", options: ["x", "y", "w"], correct: 2 }] });
		assert.equal(core.typedCardText("4\\. Halve it"), "4. Halve it");
	});
	it("refuses what would break the card", () => {
		const [t, u] = claim.variants;
		const c = choice.variants[0]!;
		assert.match(why(claim, [t, { ...u, truth: true }]), /one true and one false/);
		assert.match(why(claim, [t]), /has changed/);
		assert.match(why(claim, [t, { ...u, answer: "  " }]), /need text/);
		assert.match(why(claim, [t, { ...u, question: "q".repeat(501) }]), /at most 500/);
		assert.match(why(claim, [t, { ...u, answer: "q".repeat(901) }]), /at most 900/);
		assert.match(why(choice, [{ ...c, options: ["x", "X ", "z"] }]), /the same/);
		assert.match(why(choice, [{ ...c, options: ["x", " ", "z"] }]), /Every option/);
		assert.match(why(choice, [{ ...c, options: ["x", "y"] }]), /has changed/);
		assert.match(why(choice, [{ ...c, correct: 3 }]), /has changed/);
		assert.match(why(choice, "no"), /has changed/);
	});
});

describe("what the writer may submit", () => {
	const v = (question: string, more: object = {}) => ({ question, answer: "because", ...more });
	const options = (...right: boolean[]) => right.map((correct, i) => ({ text: `o${i}`, correct }));
	const good: SubmittedCard[] = [
		{ type: "fact", variants: [v("f")] },
		{ type: "trueFalse", variants: [v("t", { truth: true }), v("u", { truth: false })] },
		{ type: "choice", variants: [v("c", { options: options(false, true, false) })] },
		{ type: "mental", variants: [v("m1"), v("m2"), v("m3"), v("m4")] },
	];
	it("takes one of each kind", () => {
		assert.deepEqual(core.submittedCardProblems(good, [], 4), []);
		let n = 0;
		const stored = core.cardsFromSubmitted(good, () => `card_${++n}`);
		assert.deepEqual(stored[2]!.variants[0], { question: "c", answer: "because", options: ["o0", "o1", "o2"], correct: 1 });
		assert.deepEqual(core.readCardSet(set("a", stored))!.cards, stored, "and reads them back");
	});
	it("sends back what would not work", () => {
		const bad = (card: SubmittedCard) => core.submittedCardProblems([card], [fact("x")], 1).join("; ");
		assert.match(bad({ type: "trueFalse", variants: [v("t", { truth: true })] }), /one true and one false/);
		assert.match(bad({ type: "choice", variants: [v("c", { options: options(true, true, false) })] }), /exactly one option/);
		assert.match(bad({ type: "mental", variants: [v("m")] }), /4 variants/);
		assert.match(bad({ type: "fact", variants: [v("Q  x")] }), /already used/);
		assert.match(core.submittedCardProblems([], [], 4).join(), /at least 4/);
	});
	it("sends back a formula that would show as code", () => {
		for (const bare of ["Hva er y_{n+1}?", "tiden fra t_0 til 1", "x^2 vokser", "\\frac{1}{2} av a"]) assert.ok(core.bareMath(bare), bare);
		for (const fine of ["Hva er $y_{n+1}$?", "$$x^2$$ og $t_0$", "m₂₁ = 1/4", "Hva gjør `a_b[x_1]`?", "navnet my_list i Python", "skriv \\n til slutt", "y' = y, h = 0,5"]) assert.equal(core.bareMath(fine), null, fine);
		assert.match(core.submittedCardProblems([{ type: "choice", variants: [v("c", { options: [{ text: "y_n", correct: true }, { text: "b", correct: false }, { text: "c", correct: false }] })] }], [], 1).join(), /every formula in/);
	});
	it("an answer that starts with a number is not a list", () => {
		const answerOf = (answer: string) => core.cardsFromSubmitted([{ type: "fact", variants: [{ question: "q", answer }] }], () => "card_1")[0]!.variants[0]!.answer;
		assert.deepEqual(["4. Halve it.", "0,5. Halve it.", "1. One\n2. Two"].map(answerOf), ["4\\. Halve it.", "0,5. Halve it.", "1. One\n2. Two"]);
	});
	it("drops what the second model finds wrong, and a card that no longer works", () => {
		let n = 0;
		const stored = core.cardsFromSubmitted(good, () => `card_${++n}`);
		const left = core.withoutDisputed(stored, (c, i) => (c.type === "trueFalse" && i === 0) || (c.type === "mental" && i === 2));
		assert.deepEqual(left.map((c) => [c.type, c.variants.length]), [["fact", 1], ["choice", 1], ["mental", 3]]);
	});
});

describe("from a lesson to an answer", () => {
	cards.cardEngineOverride.current = fakeEngine();
	const real = { ...cards.cardAgents };
	let courseId = "";
	const settle = async () => { for (let i = 0; cardRunCount() > 0; i++) { assert.ok(i < 500, "the cards were never finished"); await new Promise((r) => setTimeout(r, 10)); } };
	const ctx = () => ({ params: Promise.resolve({ id: courseId }) });
	beforeEach(() => {
		Object.assign(cards.cardAgents, real);
		settingsStore.writeSettings({ version: 1 });
		const made = courseStore.createCourse("Calculus");
		courseId = made.id;
		const skills = ["one", "two"].map((n) => `sk_${n}_${courseId.slice(-6)}`);
		skillStore.appendSkillLines(skills.map((id) => ({ id, name: id, statement: `Do ${id}`, requires: [], restsOn: [], createdAt: "2026-10-01T00:00:00Z" })));
		courseStore.updateCourse(courseId, { skills, status: "active" });
	});
	const skill = (i: number) => courseStore.getCourse(courseId)!.skills[i]!;
	const finishedLesson = (skillId: string) => {
		const chat = chatStore.createChat("Lesson", undefined, { courseId, mode: "learn", skillIds: [skillId] });
		const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
		chatStore.saveMessages(chat.id, [
			{ id: newMessageId(), role: "assistant", content: [{ type: "toolCall", id: "f1", name: "finish_lesson", arguments: { summary: "It held." } }], api: "faux", provider: "faux", model: "faux", usage, stopReason: "toolUse", timestamp: Date.now() },
			{ id: newMessageId(), role: "toolResult", toolCallId: "f1", toolName: "finish_lesson", content: [{ type: "text", text: "ok" }], details: null, isError: false, timestamp: Date.now() },
		] as unknown as LhMessage[]);
		return chat.id;
	};

	it("a finished lesson gets its cards once, checked, and its ending says so", async () => {
		const chatId = finishedLesson(skill(0));
		cards.triggerLessonCards(chatId);
		assert.equal(courses.sessionResult(chatId)?.cards?.status, "making");
		await settle();
		assert.deepEqual(courses.sessionResult(chatId)?.cards, { status: "ready", count: 4 });
		assert.deepEqual(cardStore.set(courseId, skill(0))!.cards.map((c) => c.type), ["fact", "trueFalse", "choice", "mental"]);
		cards.triggerLessonCards(chatId);
		assert.equal(cardRunCount(), 0, "a later turn makes no more");
		const today = courses.todayOverview().cards!;
		assert.ok(today.fresh >= 4 && today.courses.includes("Calculus"));
	});
	it("not when it is switched off, and not before the lesson is finished", () => {
		settingsStore.writeSettings({ version: 1, general: { cardsAfterLesson: false } });
		cards.triggerLessonCards(finishedLesson(skill(0)));
		settingsStore.writeSettings({ version: 1 });
		cards.triggerLessonCards(chatStore.createChat("Open", undefined, { courseId, mode: "learn", skillIds: [skill(0)] }).id);
		assert.equal(cardRunCount(), 0);
	});
	it("the buttons skip skills with cards, Make more adds, and an answer sent twice counts once", async () => {
		const make = (body: object) => listRoute.POST(new Request("http://x", { method: "POST", body: JSON.stringify(body) }), ctx());
		assert.equal((await make({ skillIds: [skill(0), "nobody"] })).status, 202);
		await settle();
		assert.deepEqual(await (await make({ skillIds: [skill(0), skill(1)] })).json(), { started: 1 });
		await settle();
		await make({ skillIds: [skill(0)], more: true });
		await settle();
		const list = await (await listRoute.GET(new Request("http://x"), ctx())).json();
		assert.deepEqual(list.skills.map((s: { cards: Card[] }) => s.cards.length), [8, 4]);
		assert.deepEqual([list.counts.waiting, list.counts.fresh], [12, 0], "no lesson yet");

		const url = `http://x/api/cards/round?course=${courseId}&early=1&skills=${skill(0)}`;
		const round = await (await roundRoute.GET(new Request(url))).json();
		assert.equal(round.cards.length, 8);
		const card = round.cards[0].card as Card;
		const body = JSON.stringify({ id: "answer_0001", courseId, skillId: skill(0), cardId: card.id, variant: 0, at: Date.now(), grade: "good" });
		const send = (b: string) => roundRoute.POST(new Request(url, { method: "POST", body: b }));
		assert.deepEqual([(await send(body)).status, (await send(body)).status, (await send("{}")).status], [200, 200, 400]);
		assert.equal(cardStore.reviews(courseId).length, 1);
		assert.equal((await (await roundRoute.GET(new Request(url))).json()).cards.length, 7);

		const gone = await listRoute.DELETE(new Request(`http://x/?skill=${skill(0)}&card=${card.id}`, { method: "DELETE" }), ctx());
		assert.equal(gone.status, 204);
		assert.deepEqual(cardStore.set(courseId, skill(0))!.removed, [card.id]);
		courses.deleteCourse(courseId);
		assert.equal(cardStore.sets(courseId).length + cardStore.reviews(courseId).length, 0, "they go with the course");
	});
	it("an edit changes the words and not the schedule", async () => {
		cards.makeCards(courseId, [skill(0)]);
		await settle();
		const before = cardStore.set(courseId, skill(0))!.cards;
		const card = before[0]!;
		assert.ok(cards.answerCard({ id: "answer_edit", courseId, skillId: skill(0), cardId: card.id, variant: 0, at: Date.now(), grade: "good" }).ok);
		const reviews = cardStore.reviews(courseId);
		const patch = (body: object) => listRoute.PATCH(new Request("http://x", { method: "PATCH", body: JSON.stringify(body) }), ctx());
		const variants = card.variants.map((v) => ({ ...v, question: "In my words" }));
		const res = await patch({ skillId: skill(0), cardId: card.id, variants });
		assert.equal(res.status, 200);
		const now = cardStore.set(courseId, skill(0))!.cards;
		assert.deepEqual(now[0], await res.json());
		assert.ok(now[0]!.editedAt);
		assert.deepEqual([now[0]!.id, now[0]!.variants[0]!.question], [card.id, "In my words"]);
		assert.deepEqual(now.slice(1), before.slice(1), "the others are as they were");
		assert.deepEqual(cardStore.reviews(courseId), reviews);
		assert.equal((await patch({ skillId: skill(0), cardId: card.id, variants: [] })).status, 400);
		assert.equal((await patch({ skillId: skill(0), cardId: "nobody", variants })).status, 404);
		assert.equal((await patch({})).status, 404);
	});
	it("answering changes nothing about the skill", async () => {
		finishedLesson(skill(0));
		cards.makeCards(courseId, [skill(0)]);
		await settle();
		const before = JSON.stringify(courses.courseView(courseId)!.skills.map((s) => s.understanding));
		for (const c of cardStore.set(courseId, skill(0))!.cards) assert.ok(cards.answerCard({ id: `answer_${c.id}`, courseId, skillId: skill(0), cardId: c.id, variant: 0, at: Date.now(), grade: "again" }).ok);
		assert.equal(JSON.stringify(courses.courseView(courseId)!.skills.map((s) => s.understanding)), before);
	});
	it("a check that fails stops nothing; a writer that fails says why and can be asked again", async () => {
		cards.cardAgents.check = async () => { throw new Error("no credit"); };
		cards.makeCards(courseId, [skill(0)]);
		await settle();
		assert.equal(cardStore.set(courseId, skill(0))!.cards.length, 4);
		cards.cardAgents.write = async () => { throw new Error("no credit"); };
		cards.makeCards(courseId, [skill(1)]);
		await settle();
		assert.equal(cardStore.set(courseId, skill(1))!.error, "no credit");
		Object.assign(cards.cardAgents, real, { check: async (list: readonly Card[]) => new Set(list.flatMap((c, i) => (c.type === "fact" ? [`${i + 1}.1`] : []))) });
		cards.makeCards(courseId, [skill(1)]);
		await settle();
		const now = cardStore.set(courseId, skill(1))!;
		assert.deepEqual([now.error, now.cards.map((c) => c.type)], [undefined, ["trueFalse", "choice", "mental"]]);
	});
	it("stopping leaves nothing behind", async () => {
		cards.cardAgents.write = (_i, { signal }) => new Promise((_, no) => signal!.addEventListener("abort", () => no(new Error("aborted"))));
		cards.makeCards(courseId, [skill(0), skill(1)]);
		cards.stopCards(courseId);
		await settle();
		await new Promise((r) => setTimeout(r, 20));
		assert.equal(cardStore.sets(courseId).length, 0);
	});
});
