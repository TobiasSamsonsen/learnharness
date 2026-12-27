/**
 * A course's cards (docs/cards.md).
 *
 *   GET → CardListView
 *   POST { skillIds, more? } → { started }: make cards in the background; `more` also for skills that have some
 *   PATCH { skillId, cardId, variants } → Card: new words for a card
 *   DELETE → stop making them; DELETE ?skill=&card= → take one card away
 */
import { cardList, editCard, makeCards, removeCard, stopCards } from "@/src/server";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
	const list = cardList((await params).id);
	return list ? Response.json(list) : Response.json({ error: "Unknown course" }, { status: 404 });
}

export async function POST(req: Request, { params }: Ctx) {
	const body = (await req.json().catch(() => null)) as { skillIds?: unknown; more?: unknown } | null;
	const result = makeCards((await params).id, body?.skillIds, body?.more === true);
	return result.ok ? Response.json(result.value, { status: 202 }) : Response.json({ error: result.error }, { status: result.status });
}

export async function PATCH(req: Request, { params }: Ctx) {
	const result = editCard((await params).id, await req.json().catch(() => null));
	return result.ok ? Response.json(result.value) : Response.json({ error: result.error }, { status: result.status });
}

export async function DELETE(req: Request, { params }: Ctx) {
	const { id } = await params;
	const query = new URL(req.url).searchParams;
	const card = query.get("card");
	if (card === null) {
		stopCards(id);
		return new Response(null, { status: 204 });
	}
	return removeCard(id, query.get("skill") ?? "", card) ? new Response(null, { status: 204 }) : Response.json({ error: "Unknown card" }, { status: 404 });
}
