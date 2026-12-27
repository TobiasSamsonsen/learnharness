/**
 * A round of cards (docs/cards.md).
 *
 *   GET ?course=&skills=a,b&early=1&minutes=5 → CardRoundView: the cards to take now
 *   POST { id, courseId, skillId, cardId, variant, at, grade } → one answer; sent twice it counts once
 */
import { answerCard, startCardRound } from "@/src/server";
import { parseRoundScope } from "@/src/core";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
	const round = startCardRound(parseRoundScope(Object.fromEntries(new URL(req.url).searchParams)));
	return round ? Response.json(round) : Response.json({ error: "Unknown course" }, { status: 404 });
}

export async function POST(req: Request) {
	const result = answerCard(await req.json().catch(() => null));
	return result.ok ? Response.json(result.value) : Response.json({ error: result.error }, { status: result.status });
}
