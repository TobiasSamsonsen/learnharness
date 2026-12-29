"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { CheckIcon, PencilIcon, Trash2Icon, XIcon } from "lucide-react";
import { CardEditorSheet } from "@/components/card-editor";
import { plural } from "@/components/day-rows";
import { RichText } from "@/components/rich-text";
import { useStartSession } from "@/components/study-start";
import { Button } from "@/components/ui/button";
import { ACTION } from "@/components/ui/styles";
import { cn } from "@/lib/utils";
import { isMarked, randomHex, roundHref, shuffled, type Card, type CardReview, type CardRoundView, type CardType, type Grade, type RoundCard, type RoundQuery } from "@/src/core";

/**
 * A ROUND OF CARDS (docs/cards.md), made for one thumb: the card in the middle, the answers at the bottom. True/false and
 * multiple choice are marked here; facts and mental problems are thought through, revealed and rated. Every answer is saved as
 * it is given, so a round can be left at any time.
 */

const KIND: Record<CardType, string> = { fact: "Recall", trueFalse: "True or false?", choice: "Choose one", mental: "In your head" };
const RATINGS: ReadonlyArray<{ grade: Grade; label: string; tone: string }> = [
	{ grade: "again", label: "Again", tone: "bg-error-container text-on-error-container" },
	{ grade: "hard", label: "Hard", tone: "bg-container-highest text-foreground" },
	{ grade: "good", label: "Good", tone: "bg-success-container text-on-success-container" },
	{ grade: "easy", label: "Easy", tone: "bg-primary-container text-on-primary-container" },
];
const BIG = "lh-press flex min-h-14 w-full items-center justify-center rounded-2xl px-4 py-2 text-base font-semibold active:rounded-xl disabled:pointer-events-none";

type Answer = CardReview & { courseId: string; skillId: string };
const UNSENT_KEY = "lh-card-answers";

function readUnsent(): Answer[] {
	try {
		const kept = JSON.parse(window.localStorage.getItem(UNSENT_KEY) ?? "[]") as unknown;
		return Array.isArray(kept) ? (kept as Answer[]) : [];
	} catch {
		return [];
	}
}

/** Sends answers one after the other and keeps those the app did not take, also when the page is closed. */
function useAnswers() {
	const unsent = useRef<Answer[]>([]);
	const sending = useRef<Promise<void> | null>(null);
	const [waiting, setWaiting] = useState(0);
	const keep = () => {
		setWaiting(unsent.current.length);
		try {
			if (unsent.current.length > 0) window.localStorage.setItem(UNSENT_KEY, JSON.stringify(unsent.current));
			else window.localStorage.removeItem(UNSENT_KEY);
		} catch {
			// they are still on this page
		}
	};
	const flush = useCallback((): Promise<void> => {
		sending.current ??= (async () => {
			while (unsent.current.length > 0) {
				const next = unsent.current[0]!;
				const res = await fetch("/api/cards/round", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next) }).catch(() => null);
				// a refused answer (its card or course is gone) will never be taken: only a silent or failing app is asked again
				if (!res || res.status >= 500) break;
				unsent.current = unsent.current.filter((a) => a.id !== next.id);
				keep();
			}
		})().finally(() => { sending.current = null; });
		return sending.current;
	}, []);
	useEffect(() => {
		unsent.current = readUnsent();
		void flush();
		const timer = setInterval(() => { if (unsent.current.length > 0) void flush(); }, 4000);
		return () => clearInterval(timer);
	}, [flush]);
	const add = (a: Answer) => { unsent.current = [...unsent.current, a]; keep(); void flush(); };
	return { add, flush, waiting };
}

/** One turn of a card in the round. A missed card gets another turn, in another wording. */
interface Turn { key: string; item: RoundCard; again: boolean; order: number[] }
const turnOf = (item: RoundCard, again: boolean): Turn => ({ key: randomHex(6), item, again, order: shuffled((item.card.variants[item.variant]?.options ?? []).map((_, i) => i)) });

export function CardRoundPage({ scope, initial }: { scope: RoundQuery; initial: CardRoundView }) {
	const [round, setRound] = useState({ n: 0, view: initial });
	return <Round key={round.n} scope={scope} view={round.view} onNext={(view) => setRound((r) => ({ n: r.n + 1, view }))} />;
}

function Round({ scope, view, onNext }: { scope: RoundQuery; view: CardRoundView; onNext: (view: CardRoundView) => void }) {
	// the order of the options is random: made after mount, so the server's page and this one agree
	const [turns, setTurns] = useState<Turn[] | null>(null);
	useEffect(() => setTurns(view.cards.map((c) => turnOf(c, false))), [view.cards]);
	const [at, setAt] = useState(0);
	const [shown, setShown] = useState<{ picked?: number } | null>(null);
	const [first, setFirst] = useState<ReadonlyMap<string, Grade>>(new Map());
	const [removing, setRemoving] = useState(false);
	const [editing, setEditing] = useState(false);
	const answers = useAnswers();
	const back = scope.courseId ? `/course/${scope.courseId}?tab=cards` : "/";

	const turn = turns?.[at];
	const card = turn?.item.card;
	const variant = card?.variants[turn!.item.variant];
	const onScreen = useRef<string | undefined>(undefined);
	onScreen.current = turn?.key;
	const next = () => { setShown(null); setRemoving(false); setEditing(false); setAt((n) => n + 1); };

	const record = (grade: Grade) => {
		const { item } = turn!;
		answers.add({ id: randomHex(12), courseId: item.courseId, skillId: item.skillId, cardId: item.card.id, variant: item.variant, at: Date.now(), grade });
		setFirst((old) => (old.has(item.card.id) ? old : new Map(old).set(item.card.id, grade)));
		if (grade === "again") setTurns((old) => [...old!, turnOf({ ...item, variant: (item.variant + 1) % item.card.variants.length, isNew: false }, true)]);
	};
	const rightChoice = card?.type === "trueFalse" ? (variant!.truth ? 0 : 1) : variant?.correct;
	const pick = (i: number) => {
		if (shown) return;
		setShown({ picked: i });
		record(i === rightChoice ? "good" : "again");
	};
	const rate = (grade: Grade) => { record(grade); next(); };
	const remove = async () => {
		const { item, key } = turn!;
		const res = await fetch(`/api/courses/${encodeURIComponent(item.courseId)}/cards?skill=${encodeURIComponent(item.skillId)}&card=${encodeURIComponent(item.card.id)}`, { method: "DELETE" }).catch(() => null);
		if (!res?.ok) return setRemoving(false);
		setTurns((old) => old!.filter((t) => t.key === key || t.item.card.id !== item.card.id));
		if (onScreen.current === key) next(); // it may have been answered meanwhile
	};

	/** The new words, also where the card comes back later in the round. An answer already given stays as it was marked. */
	const edited = (now: Card) => {
		setTurns((old) => old!.map((t) => (t.item.card.id === now.id ? { ...t, item: { ...t.item, card: now } } : t)));
		setEditing(false);
	};

	// the choices as they stand on the screen, for the buttons and the number keys
	const choices = useMemo(() => {
		if (!card || !variant) return [];
		return card.type === "trueFalse" ? [{ i: 0, text: "True" }, { i: 1, text: "False" }] : card.type === "choice" ? turn!.order.map((i) => ({ i, text: variant.options![i]! })) : [];
	}, [card, variant, turn]);

	const keys = useRef<(e: KeyboardEvent) => void>(() => {});
	keys.current = (e) => {
		if (!card || editing || e.ctrlKey || e.metaKey || e.altKey || e.repeat || (e.target as HTMLElement | null)?.closest("input, textarea, [role=dialog]")) return;
		const n = Number(e.key);
		if (e.key === " ") {
			e.preventDefault(); // the button that has the focus is not pressed as well
			if (!isMarked(card.type)) { if (!shown) setShown({}); } else if (shown) next();
		} else if (n >= 1 && n <= 4) {
			if (isMarked(card.type)) { const c = choices[n - 1]; if (c) pick(c.i); } else if (shown) rate(RATINGS[n - 1]!.grade);
		}
	};
	useEffect(() => {
		const on = (e: KeyboardEvent) => keys.current(e);
		window.addEventListener("keydown", on);
		return () => window.removeEventListener("keydown", on);
	}, []);

	if (!turns) return <div aria-busy="true" className="h-full bg-background" />;
	if (!turn || !card || !variant) return <RoundEnd scope={scope} view={view} first={first} back={back} flush={answers.flush} waiting={answers.waiting} onNext={onNext} />;

	const right = shown?.picked !== undefined && shown.picked === rightChoice;
	return (
		// a phone on its side: the answers stand beside the card, below it they would push the question out
		<div data-testid="card-round" className="flex h-full flex-col bg-background text-foreground short:grid short:grid-cols-2 short:grid-rows-[auto_minmax(0,1fr)]">
			<header className="lh-drag shrink-0 short:col-span-2 pt-[calc(0.5rem+var(--lh-safe-top))] pr-[var(--lh-safe-right)] pl-[var(--lh-safe-left)]">
				<div className="mx-auto flex h-14 max-w-2xl items-center gap-2 px-2">
					<Link href={back} aria-label="Leave the round" title="Leave. Your answers are saved" data-testid="round-close" className="m3-icon-button lh-press lh-no-drag grid shrink-0 place-items-center text-muted-foreground hover:bg-container-high"><XIcon className="size-5" aria-hidden /></Link>
					<div role="progressbar" aria-label="Cards done" aria-valuemin={0} aria-valuemax={turns.length} aria-valuenow={at} className="h-2.5 min-w-0 flex-1 overflow-hidden rounded-full bg-container-highest">
						<div className="lh-gauge h-full rounded-full bg-primary" style={{ width: `${(at / turns.length) * 100}%` }} />
					</div>
					<span className="shrink-0 px-1 text-sm tabular-nums text-muted-foreground" data-testid="round-left">{turns.length - at} left</span>
					{/* only with the answer on the screen: the editor shows it */}
					{shown && !removing && <button type="button" aria-label="Edit this card" title="Edit this card" data-testid="card-edit" onClick={() => setEditing(true)} className="m3-icon-button lh-press lh-no-drag grid shrink-0 place-items-center text-muted-foreground hover:bg-container-high"><PencilIcon className="size-5" aria-hidden /></button>}
					{removing
						? <button type="button" autoFocus data-testid="card-remove-sure" onBlur={() => setRemoving(false)} onClick={() => void remove()} className={cn(ACTION, "lh-no-drag bg-error-container text-on-error-container hover:bg-error-container")}>Remove card</button>
						: <button type="button" aria-label="Remove this card" title="Remove this card" data-testid="card-remove" onClick={() => setRemoving(true)} className="m3-icon-button lh-press lh-no-drag grid shrink-0 place-items-center text-muted-foreground hover:bg-container-high"><Trash2Icon className="size-5" aria-hidden /></button>}
				</div>
			</header>

			<main className="min-h-0 flex-1 overflow-y-auto pr-[var(--lh-safe-right)] pl-[var(--lh-safe-left)] short:pr-0">
				<div key={turn.key} className="mx-auto flex min-h-full max-w-2xl flex-col justify-center px-4 py-4">
					<article data-testid="card" data-type={card.type} className="rounded-xxl bg-container-low p-6 sm:p-8">
						<p className="mb-3 text-sm font-semibold text-muted-foreground">{KIND[card.type]}{turn.again ? " · once more" : turn.item.isNew ? " · new" : ""}</p>
						<div data-testid="card-question" className="text-xl leading-snug font-medium [--lh-prose-size:1.25rem]"><RichText className="h-auto">{variant.question}</RichText></div>
						{shown && (
							<div aria-live="polite" data-testid="card-answer" className="mt-5 border-t border-border/60 pt-5">
								{shown.picked !== undefined && (
									<p data-testid="card-verdict" data-right={right} className={cn("mb-2 flex items-center gap-2 text-lg font-semibold", right ? "text-success" : "text-error")}>
										{right ? <CheckIcon className="size-5" aria-hidden /> : <XIcon className="size-5" aria-hidden />}
										{right ? "Right" : card.type === "trueFalse" ? `Not quite. It is ${variant.truth ? "true" : "false"}` : "Not quite"}
									</p>
								)}
								<div className="text-base [--lh-prose-size:1.0625rem]"><RichText className="h-auto">{variant.answer}</RichText></div>
							</div>
						)}
					</article>
					<p className="mt-3 truncate px-2 text-center text-sm text-muted-foreground">{turn.item.courseTitle}</p>
				</div>
			</main>

			<footer className="shrink-0 pt-2 pr-[var(--lh-safe-right)] pb-[calc(1rem+var(--lh-safe-bottom))] pl-[var(--lh-safe-left)] short:flex short:min-h-0 short:flex-col short:overflow-y-auto short:pl-0">
				<div className="mx-auto grid max-w-2xl gap-2 px-4 short:my-auto short:w-full">
					{choices.length > 0 ? (
						<>
							<div role="group" aria-label="Your answer" className={cn("grid gap-2", card.type === "trueFalse" && "grid-cols-2")}>
								{choices.map((c) => {
									const tone = !shown ? "bg-container-high text-foreground hover:bg-container-highest" : c.i === rightChoice ? "bg-success-container text-on-success-container" : c.i === shown.picked ? "bg-error-container text-on-error-container" : "bg-container text-muted-foreground";
									return <button key={c.i} type="button" disabled={shown !== null} data-testid={`card-choice-${c.i}`} onClick={() => pick(c.i)} className={cn(BIG, tone, card.type === "choice" && "justify-start text-left")}>{card.type === "choice" ? <RichText className="h-auto [--lh-prose-size:1rem] [&_p]:my-0">{c.text}</RichText> : c.text}</button>;
								})}
							</div>
							{/* it keeps its place, so an answer does not move the buttons under the thumb */}
							<Button type="button" size="lg" data-testid="card-next" onClick={next} disabled={!shown} className={cn("w-full", !shown && "invisible")}>Continue</Button>
						</>
					) : shown ? (
						<div role="group" aria-label="How did it go?" className="grid grid-cols-4 gap-2">
							{RATINGS.map((r) => <button key={r.grade} type="button" data-testid={`card-rate-${r.grade}`} onClick={() => rate(r.grade)} className={cn(BIG, "px-1", r.tone)}>{r.label}</button>)}
						</div>
					) : (
						<Button type="button" size="lg" data-testid="card-reveal" onClick={() => setShown({})} className="min-h-14 w-full">Show answer</Button>
					)}
				</div>
			</footer>
			{editing && <CardEditorSheet courseId={turn.item.courseId} skillId={turn.item.skillId} card={card} onSaved={edited} onClose={() => setEditing(false)} />}
		</div>
	);
}

/** The skills with the most cards missed at the first try, most first. Pure. */
export function missedSkills(cards: readonly RoundCard[], first: ReadonlyMap<string, Grade>): Array<{ courseId: string; skillId: string; name: string; missed: number }> {
	const out = new Map<string, { courseId: string; skillId: string; name: string; missed: number }>();
	for (const c of cards) {
		if (first.get(c.card.id) !== "again") continue;
		const key = `${c.courseId}/${c.skillId}`;
		const had = out.get(key);
		if (had) had.missed++;
		else out.set(key, { courseId: c.courseId, skillId: c.skillId, name: c.skillName, missed: 1 });
	}
	return [...out.values()].sort((a, b) => b.missed - a.missed).slice(0, 3);
}

function RoundEnd({ scope, view, first, back, flush, waiting, onNext }: { scope: RoundQuery; view: CardRoundView; first: ReadonlyMap<string, Grade>; back: string; flush: () => Promise<void>; waiting: number; onNext: (view: CardRoundView) => void }) {
	const [after, setAfter] = useState<CardRoundView | null>(null);
	const { busy, start } = useStartSession();
	useEffect(() => {
		let live = true;
		// what is left is known once the last answer is in
		void flush().then(async () => {
			const res = await fetch(`/api/cards/round?${roundHref(scope).split("?")[1] ?? ""}`, { cache: "no-store" }).catch(() => null);
			if (live && res?.ok) setAfter((await res.json()) as CardRoundView);
		});
		return () => { live = false; };
	}, [flush, scope]);
	const total = first.size;
	const right = [...first.values()].filter((g) => g !== "again").length;
	const missed = missedSkills(view.cards, first);
	const tomorrow = after?.tomorrow ?? view.tomorrow;
	return (
		<div data-testid="round-end" className="flex h-full flex-col bg-background text-foreground">
			<main className="min-h-0 flex-1 overflow-y-auto">
				<div className="mx-auto grid max-w-2xl gap-6 px-4 pt-[calc(3rem+var(--lh-safe-top))] pb-8">
					<header>
						<h1 className="font-title text-3xl leading-tight font-bold">{total > 0 ? "Round finished" : "No cards right now"}</h1>
						<p className="mt-2 text-lg" data-testid="round-score">{total > 0 ? `${right} of ${total} right the first time.` : "New ones come after your next lesson, or make some in a course under Cards."}</p>
						{after && <p className="mt-1 text-base text-muted-foreground" data-testid="round-tomorrow">{tomorrow > 0 ? `${plural(tomorrow, "card")} tomorrow.` : "Nothing is due tomorrow."}</p>}
						{waiting > 0 && <p role="status" className="mt-2 text-base text-error">{plural(waiting, "answer")} not saved yet. The app keeps trying.</p>}
					</header>
					{missed.length > 0 && (
						<section>
							<h2 className="mb-2.5 text-base font-semibold">Worth a real problem</h2>
							<ul className="grid grid-cols-1 gap-[3px] overflow-hidden rounded-[24px]">
								{missed.map((m) => (
									<li key={`${m.courseId}/${m.skillId}`} className="flex min-w-0 items-center gap-3 rounded-md bg-container-low py-3 pr-3 pl-5">
										<span className="min-w-0 flex-1"><span className="block text-base font-semibold"><RichText className="h-auto [&_p]:my-0">{m.name}</RichText></span><span className="block text-sm text-muted-foreground">{plural(m.missed, "card")} missed</span></span>
										<button type="button" disabled={busy} onClick={() => void start(m.courseId, { mode: "practice", skillId: m.skillId })} className={ACTION}>Practice</button>
									</li>
								))}
							</ul>
						</section>
					)}
				</div>
			</main>
			<footer className="shrink-0 pt-2 pb-[calc(1rem+var(--lh-safe-bottom))]">
				<div className="mx-auto grid max-w-2xl gap-2 px-4">
					{total > 0 && after && after.cards.length > 0 && !scope.early && <Button type="button" size="lg" variant="secondary" data-testid="round-again" onClick={() => onNext(after)} className="w-full">Another round, {plural(after.cards.length, "card")}</Button>}
					<Button asChild size="lg" className="w-full"><Link href={back} data-testid="round-done">Done</Link></Button>
				</div>
			</footer>
		</div>
	);
}
