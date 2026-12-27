/**
 * The two model jobs behind a course's cards (docs/cards.md): write the cards of one skill, and answer them blind so that a
 * wrong key never reaches the learner.
 */
import { Type, type Static } from "typebox";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { CARD_TYPES, submittedCardProblems, type Card, type SubmittedCard } from "../../core/cards.ts";
import { withLanguageDirective, type LessonLanguage } from "../../core/language.ts";
import type { PiEngine } from "../models.ts";
import { invalidInputResult, toToolResult } from "../tool-execute.ts";
import { runSubmitAgent } from "./submit-agent.ts";

/** The owner approved this wording (2026-12-27). */
const WRITE = `You write flashcards for ONE skill of a university course. The student has had or will have the lesson; the cards keep it fresh in spare minutes on a phone, without pen, paper or calculator. They supplement real problem solving and do not replace it.

Write 6 to 10 cards. Choose the types that suit the skill:
- fact: a definition, formula, condition, name or relationship to recall. One point per card, one clear answer.
- trueFalse: a claim as exams and lecturers pose them, aimed at a typical misconception, a forgotten condition or a swapped direction. Give at least one true and one false version of the same point. The explanation says why in one or two sentences.
- choice: one question, 3 or 4 short options, one correct. Every wrong option is a mistake students really make.
- mental: a small problem solved in the head in under 30 seconds: one or two steps, friendly numbers. Give 4 variants of the same idea and difficulty with different numbers or functions. The answer shows the result first, then the step that gives it.

Every card is understood alone, without the lesson or the source. Use the course's own notation and terms; look them up with material_search / material_read. Do not ask about page numbers, examples or the course itself. Do not give the answer away in the wording. Leave out what needs a long calculation, a drawing or a proof. Keep each side short enough for a phone screen: a question under 200 characters where possible, no wide tables, no long formulas on one line.

Do not repeat a card in EXISTING CARDS. Do not ask the same thing in two cards. Say which method or sequence a symbol belongs to. Write in the course's language.`;

const cardsSchema = Type.Object({
	cards: Type.Array(Type.Object({
		type: Type.Union(CARD_TYPES.map((t) => Type.Literal(t))),
		variants: Type.Array(Type.Object({
			question: Type.String({ minLength: 1, description: "Markdown with LaTeX ($...$). For trueFalse: the claim" }),
			answer: Type.String({ minLength: 1, description: "The answer; for trueFalse and choice the explanation" }),
			truth: Type.Optional(Type.Boolean({ description: "trueFalse only: is the claim true?" })),
			options: Type.Optional(Type.Array(Type.Object({ text: Type.String({ minLength: 1 }), correct: Type.Boolean() }), { description: "choice only: 3 or 4, one correct" })),
		}), { minItems: 1, maxItems: 6, description: "One for fact and choice, two or more for trueFalse, four for mental" }),
	}), { minItems: 1 }),
});

export interface CardWriterInput {
	course: string;
	skill: { name: string; statement: string };
	/** What its last lesson showed. */
	note?: string;
	propositions: ReadonlyArray<{ name: string; statement: string }>;
	terms: ReadonlyArray<{ name: string; definition: string | null }>;
	existing: readonly Card[];
	/** The course's sources by name, for the lookup tools. */
	sources: readonly string[];
	language: LessonLanguage;
}

const lines = (items: readonly string[]) => (items.length > 0 ? items.map((l) => `- ${l}`).join("\n") : "(none)");

export function cardPrompt(input: CardWriterInput): string {
	return [
		`COURSE: ${input.course}`,
		`SKILL: ${input.skill.name}\n${input.skill.statement}`,
		`WHAT THE LESSON SHOWED:\n${input.note?.trim() || "(no lesson yet)"}`,
		`FACTS IT RESTS ON:\n${lines(input.propositions.map((p) => `${p.name}: ${p.statement}`))}`,
		`THE COURSE'S TERMS FOR IT:\n${lines(input.terms.map((t) => (t.definition ? `${t.name}: ${t.definition}` : t.name)))}`,
		`SOURCES:\n${lines(input.sources)}`,
		`EXISTING CARDS:\n${lines(input.existing.flatMap((c) => c.variants.map((v) => v.question.replace(/\s+/g, " "))))}`,
	].join("\n\n");
}

export async function writeCards(input: CardWriterInput, deps: { engine: PiEngine | undefined; signal?: AbortSignal; tools: Record<string, AgentTool<any>> }): Promise<SubmittedCard[]> {
	const out = await runSubmitAgent({
		role: "cardWriter",
		toolName: "submit_cards",
		toolDescription: "Submit the finished cards.",
		parameters: cardsSchema,
		fill: (v: Static<typeof cardsSchema>) => v,
		systemPrompt: withLanguageDirective(WRITE, input.language, "course"),
		prompt: cardPrompt(input),
		engine: deps.engine,
		signal: deps.signal,
		onStep: () => {},
		neverSubmitted: "No cards were written",
		extraTools: input.sources.length > 0 ? deps.tools : {},
		maxTurns: 16,
		validate: (v) => {
			const problems = submittedCardProblems(v.cards, input.existing, input.existing.length > 0 ? 1 : 4);
			return problems.length > 0 ? `Fix the cards and submit all of them again:\n- ${problems.join("\n- ")}` : null;
		},
	});
	return out.cards;
}

// ─── the blind check ────────────────────────────────────────────────────────

const CHECK = `You check flashcards before a student sees them. You get the questions without their answers.

First work every item out yourself, carefully: compute each number, test each claim against its conditions. Submit your answers with answer_items, one for every item: "true" or "false" for a claim, the option's letter for a multiple-choice question, a short answer otherwise. Write "broken" for an item that has no single correct answer as it stands.

You are then shown the author's answers. Submit with submit_card_check the ids of the items where the author's answer or explanation is wrong, or where the item is broken. Another wording, an equal expression or an equal rounding is not wrong. Look again at each difference before you decide: either of you may have slipped.`;

const answersSchema = Type.Object({ answers: Type.Array(Type.Object({ id: Type.String(), answer: Type.String() })) });
const verdictSchema = Type.Object({ wrong: Type.Array(Type.String(), { description: "The ids of the wrong or broken items; empty when all are right" }) });
const LETTERS = "ABCD";

/** Which variants a second model finds wrong, as "card number.variant number", both from 1. */
export async function checkCards(cards: readonly Card[], deps: { engine: PiEngine | undefined; signal?: AbortSignal }): Promise<Set<string>> {
	const items = cards.flatMap((card, c) => card.variants.map((v, i) => ({ id: `${c + 1}.${i + 1}`, card, v })));
	const ids = new Set(items.map((i) => i.id));
	let answered = false;
	const answerItems: AgentTool<any> = {
		name: "answer_items",
		label: "answer_items",
		description: "Submit your own answers to every item, then see the author's.",
		parameters: answersSchema,
		execute: async (_id, input: Static<typeof answersSchema>) => {
			const given = new Set(input.answers.filter((a) => a.answer.trim()).map((a) => a.id));
			const missing = [...ids].filter((id) => !given.has(id));
			if (missing.length > 0) return invalidInputResult("answer_items", [`No answer for ${missing.join(", ")}`]);
			answered = true;
			return toToolResult(items.map(({ id, card, v }) => ({ id, answer: card.type === "trueFalse" ? String(v.truth) : card.type === "choice" ? LETTERS[v.correct!] : v.answer, ...(card.type === "trueFalse" || card.type === "choice" ? { explanation: v.answer } : {}) })));
		},
	};
	const out = await runSubmitAgent({
		role: "checker",
		toolName: "submit_card_check",
		toolDescription: "Submit which items are wrong.",
		parameters: verdictSchema,
		fill: (v: Static<typeof verdictSchema>) => v,
		systemPrompt: CHECK,
		prompt: `THE ITEMS:\n\n${items.map(({ id, card, v }) => `[${id}] ${card.type === "trueFalse" ? "Claim, true or false: " : ""}${v.question}${v.options ? `\n${v.options.map((o, i) => `${LETTERS[i]}: ${o}`).join("\n")}` : ""}`).join("\n\n")}`,
		engine: deps.engine,
		signal: deps.signal,
		onStep: () => {},
		neverSubmitted: "The cards were not checked",
		extraTools: { answer_items: answerItems },
		maxTurns: 8,
		validate: (v) => {
			if (!answered) return "Answer every item with answer_items first";
			const unknown = v.wrong.filter((id) => !ids.has(id));
			return unknown.length > 0 ? `Not an item: ${unknown.join(", ")}` : null;
		},
	});
	return new Set(out.wrong);
}
