import { notFound } from "next/navigation";
import { CardRoundPage } from "@/components/card-round";
import { PageMotion } from "@/components/motion/pages";
import { startCardRound } from "@/src/server";
import { parseRoundScope } from "@/src/core";

export const dynamic = "force-dynamic";

/** A round of cards (docs/cards.md). ?course= and ?skills= narrow it, ?early=1 takes all of them, ?minutes= makes it short. */
export default async function CardsRoute({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
	const scope = parseRoundScope(await searchParams);
	const round = startCardRound(scope);
	if (!round) notFound();
	return <PageMotion><CardRoundPage scope={scope} initial={round} /></PageMotion>;
}
