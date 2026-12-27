"use client";

import { ArrowRightIcon, CheckIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useInteractionLayer } from "@/components/interaction-layers";
import { Leave } from "@/components/motion/leave";
import { RichText } from "@/components/rich-text";
import { useNotifyHub } from "@/components/server-events";
import { Button } from "@/components/ui/button";
import { ACTION, ACTION_PRIMARY } from "@/components/ui/styles";
import { MAX_UNDERSTANDING, roundHref, understandingColor, type SessionResult, type SessionSkillChange } from "@/src/core";

/**
 * THE ENDING of a course session (owner, 2026-12-22, E4): what it did, what changed and one way on. A page when the
 * session finishes in front of the learner, and the same content as a card at the end of its conversation. No points and
 * nothing to collect: understanding, review dates, and what the tutor said.
 */

const TITLES: Record<SessionResult["mode"], string> = {
	learn: "Lesson finished",
	practice: "Practice finished",
	review: "Review finished",
	placement: "Placement finished",
	check: "Check finished",
};
/** What the page is called. Pure. */
export function endingTitle(result: Pick<SessionResult, "mode">): string {
	return TITLES[result.mode];
}

/** "review in 5 days", "review tomorrow", "due for review now". Pure. */
export function reviewInLabel(reviewAt: string | null, now: number): string | null {
	if (reviewAt === null) return null;
	const days = Math.ceil((Date.parse(reviewAt) - now) / 86_400_000);
	if (days <= 0) return "due for review now";
	return days === 1 ? "review tomorrow" : `review in ${days} days`;
}

/** "3 problems: 2 solved, 1 with a hint". Null when none was finished. Pure. */
export function problemsLine(problems: SessionResult["problems"]): string | null {
	if (!problems || problems.total === 0) return null;
	const parts = [
		problems.solved > 0 ? `${problems.solved} solved` : "",
		problems.hinted > 0 ? `${problems.hinted} solved with a hint` : "",
		problems.unsolved > 0 ? `${problems.unsolved} not solved yet` : "",
	].filter(Boolean);
	return `${problems.total} problem${problems.total === 1 ? "" : "s"}: ${parts.join(", ")}`;
}

/** The main button's words. Pure. */
export function nextLabel(next: SessionResult["next"]): string {
	if (next.kind === "lesson") return `Next: ${next.skill.name}`;
	if (next.kind === "review") return `Review ${next.due} skill${next.due === 1 ? "" : "s"}`;
	return "Back to course";
}

function SkillLine({ skill, now }: { skill: SessionSkillChange; now: number }) {
	const share = (value: number) => `${Math.min(100, Math.max(0, (value / MAX_UNDERSTANDING) * 100))}%`;
	const review = reviewInLabel(skill.reviewAt, now);
	const moved = skill.before !== skill.after;
	return (
		<li data-testid="ending-skill" data-change={skill.after > skill.before ? "up" : skill.after < skill.before ? "down" : "same"} className="rounded-2xl bg-container px-4 py-3">
			<div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
				<span className="min-w-0 text-base font-semibold"><RichText>{skill.name}</RichText></span>
				<span className="text-sm tabular-nums text-muted-foreground">
					{moved ? <>{skill.before} <span aria-label="to">→</span> <span className="font-semibold text-foreground">{skill.after}</span></> : `stays ${skill.after}`}
				</span>
			</div>
			<span role="meter" aria-label={`Understanding of ${skill.name}`} aria-valuemin={0} aria-valuemax={MAX_UNDERSTANDING} aria-valuenow={skill.after} className="relative mt-2.5 block h-1.5 w-full overflow-hidden rounded-full bg-container-highest">
				<span className="block h-full rounded-full" style={{ width: share(skill.after), backgroundColor: understandingColor(skill.after) ?? "var(--lh-understanding-1)" }} />
				{moved && <span aria-hidden className="absolute inset-y-0 w-0.5 bg-foreground/70" style={{ left: share(skill.before) }} />}
			</span>
			{review && <p className="mt-2 text-sm text-muted-foreground first-letter:uppercase">{review}</p>}
		</li>
	);
}

function Found({ title, names, tone }: { title: string; names: readonly string[]; tone?: "good" }) {
	if (names.length === 0) return null;
	return (
		<section className="rounded-2xl bg-container px-4 py-3">
			<h3 className="flex items-center gap-1.5 text-base font-semibold">
				{tone === "good" && <CheckIcon className="size-4 text-success" aria-hidden />}
				{title}
				<span className="font-normal tabular-nums text-muted-foreground">{names.length}</span>
			</h3>
			<ul className="mt-1.5 grid gap-1 text-sm">
				{names.map((name) => <li key={name}><RichText>{name}</RichText></li>)}
			</ul>
		</section>
	);
}

/** The lesson's cards (docs/cards.md): on their way, or ready to try. */
function LessonCardsLine({ cards, courseId, skillId }: { cards: NonNullable<SessionResult["cards"]>; courseId: string; skillId: string }) {
	return (
		<div data-testid="ending-cards" data-status={cards.status} className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-2xl bg-container px-4 py-2.5">
			<p role="status" className="min-w-0 text-base">{cards.status === "making" ? "Making cards for this skill…" : cards.status === "failed" ? "The cards could not be made." : `${cards.count} card${cards.count === 1 ? "" : "s"} made for this skill.`}</p>
			{cards.status === "ready" && <Link href={roundHref({ courseId, skillIds: [skillId], early: true })} data-testid="ending-cards-try" className={ACTION}>Try them</Link>}
			{cards.status === "failed" && <Link href={`/course/${courseId}?tab=cards`} className={ACTION}>Open Cards</Link>}
		</div>
	);
}

/** Everything the page and the card share. */
export function EndingBody({ result, now }: { result: SessionResult; now: number }) {
	const problems = problemsLine(result.problems);
	const { placement } = result;
	return (
		<div className="grid gap-4">
			{problems && <p data-testid="ending-problems" className="text-base">{problems}</p>}
			{result.summary && <div data-testid="ending-summary" className="max-w-[65ch] text-base text-foreground/90"><RichText prose>{result.summary}</RichText></div>}
			{result.skills.length > 0 && (
				<section>
					<h2 className="mb-2 text-sm font-semibold text-muted-foreground">Understanding, out of {MAX_UNDERSTANDING}</h2>
					<ul className="grid gap-2">{result.skills.map((skill) => <SkillLine key={skill.id} skill={skill} now={now} />)}</ul>
				</section>
			)}
			{result.cards && result.skills[0] && <LessonCardsLine cards={result.cards} courseId={result.courseId} skillId={result.skills[0].id} />}
			{placement && (
				<div className="grid gap-2 min-[700px]:grid-cols-2">
					<Found title="Solid" names={placement.solid} tone="good" />
					<Found title="Not yet" names={placement.notYet} />
					<Found title="Not tested" names={placement.untested} />
				</div>
			)}
		</div>
	);
}

/** The session's result, read again when a turn settles (the finish is in the record only then). */
export function useSessionResult(chatId: string, enabled = true): SessionResult | null {
	const [result, setResult] = useState<SessionResult | null>(null);
	const load = useCallback(() => {
		if (!enabled) return;
		fetch(`/api/chats/${encodeURIComponent(chatId)}/session-result`, { cache: "no-store" })
			.then((r) => (r.ok ? (r.json() as Promise<SessionResult>) : null))
			.then((body) => { if (body) setResult(body); })
			.catch(() => {});
	}, [chatId, enabled]);
	useEffect(() => load(), [load]);
	const hub = useNotifyHub();
	useEffect(() => {
		if (!hub) return;
		const offs = [hub.subscribe("turn-settled", () => load()), hub.subscribe("courses-changed", () => load()), hub.subscribe("record-changed", (p) => p.chatId === chatId && load())];
		return () => offs.forEach((off) => off());
	}, [hub, load, chatId]);
	return result;
}

/** The ways on from an ending: the next session (opened at once), or the course page when that fails. */
export function useEndingActions(result: SessionResult | null) {
	const router = useRouter();
	const [busy, setBusy] = useState(false);
	const toCourse = () => { if (result) router.push(`/course/${result.courseId}`); };
	const start = async (mode: "learn" | "practice" | "review", skillId?: string) => {
		if (busy || !result) return;
		setBusy(true);
		try {
			const res = await fetch(`/api/courses/${encodeURIComponent(result.courseId)}/sessions`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ mode, ...(skillId ? { skillId } : {}) }),
			});
			if (!res.ok) return toCourse();
			const { id, prompt } = (await res.json()) as { id: string; prompt: string };
			router.push(`/chat/${id}?prompt=${encodeURIComponent(prompt)}`);
		} catch {
			toCourse();
		} finally {
			setBusy(false);
		}
	};
	return {
		busy,
		toCourse,
		onNext: () => {
			if (!result) return;
			if (result.next.kind === "lesson") void start("learn", result.next.skill.id);
			else if (result.next.kind === "review") void start("review");
			else toCourse();
		},
		onPractice: result?.mode === "learn" && result.skills[0] ? () => void start("practice", result.skills[0]!.id) : undefined,
	};
}

export interface EndingViewProps { result: SessionResult; now: number; busy?: boolean; onNext: () => void; onPractice?: () => void; toCourse: () => void }

/** The card at the end of a finished session's conversation. */
export function EndingCardView({ result, now, busy = false, onNext, onPractice, toCourse }: EndingViewProps) {
	return (
		<div data-testid="session-result" className="my-4 rounded-3xl bg-container-low p-4 sm:p-5">
			<h2 className="mb-3 flex items-center gap-2 text-lg font-semibold"><CheckIcon className="size-5 text-success" aria-hidden />{endingTitle(result)}</h2>
			<EndingBody result={result} now={now} />
			<div className="mt-4 flex flex-wrap items-center gap-2">
				<button type="button" className={`${ACTION_PRIMARY} max-w-full`} disabled={busy} data-testid="session-result-next" onClick={onNext}>
					<span className="truncate">{nextLabel(result.next)}</span>
					<ArrowRightIcon className="size-3.5 shrink-0" aria-hidden />
				</button>
				{onPractice && <button type="button" className={ACTION} disabled={busy} data-testid="session-result-practice" onClick={onPractice}>Practice this skill</button>}
				{result.next.kind !== "course" && <button type="button" className={ACTION} disabled={busy} data-testid="session-result-course" onClick={toCourse}>Back to course</button>}
			</div>
		</div>
	);
}

export function SessionResultCard({ chatId }: { chatId: string }) {
	const result = useSessionResult(chatId);
	const actions = useEndingActions(result);
	return result?.finished ? <EndingCardView result={result} now={Date.now()} {...actions} /> : null;
}

/** The page. "Look back" closes it; the conversation, with the card, is behind it. */
export function EndingPage({ chatId, open, onClose }: { chatId: string; open: boolean; onClose: () => void }) {
	const result = useSessionResult(chatId, open);
	const actions = useEndingActions(result);
	return (
		<Leave>
			{open && result?.finished && (
				<div data-motion="up" className="absolute inset-0 z-30"><EndingPageView result={result} now={Date.now()} {...actions} onClose={onClose} /></div>
			)}
		</Leave>
	);
}

export function EndingPageView({ result, now, busy = false, onNext, onPractice, toCourse, onClose }: EndingViewProps & { onClose: () => void }) {
	const root = useRef<HTMLDivElement>(null);
	useInteractionLayer({ kind: "view", enabled: true, coversPage: true, rootRef: root, onClose: () => { onClose(); return "closed"; } });
	const quiet = (label: string, testid: string, onClick: () => void): ReactNode => (
		<Button type="button" variant="ghost" size="lg" data-testid={testid} disabled={busy} onClick={onClick} className="whitespace-nowrap max-[699px]:px-2.5 max-[699px]:text-sm">{label}</Button>
	);
	return (
		<div ref={root} data-testid="ending-page" role="dialog" aria-label={endingTitle(result)} className="lh-no-drag absolute inset-0 z-30 flex flex-col bg-background">
			<div className="min-h-0 flex-1 overflow-y-auto">
				<div className="mx-auto max-w-[720px] px-4 pt-[calc(2rem+var(--lh-safe-top))] pb-8 min-[700px]:px-8 min-[700px]:pt-14">
					<header className="mb-7 flex items-center gap-5">
						<span className="lh-seal grid size-16 shrink-0 place-items-center rounded-[22px] bg-primary text-primary-foreground">
							<CheckIcon className="size-8" strokeWidth={2.6} aria-hidden />
						</span>
						<div className="min-w-0">
							<h1 className="font-title text-3xl leading-tight font-bold text-balance">{endingTitle(result)}</h1>
							<p className="mt-1 truncate text-base text-muted-foreground">{result.courseTitle}</p>
						</div>
					</header>
					<EndingBody result={result} now={now} />
				</div>
			</div>
			<footer className="shrink-0 bg-container-low pt-3 pb-[calc(0.875rem+var(--lh-safe-bottom))]">
				{/* in line with the text above it, not at the window's edges */}
				<div className="mx-auto flex max-w-[720px] flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 min-[700px]:px-8">
				<div className="flex flex-wrap items-center gap-1 max-[699px]:order-2 max-[699px]:w-full max-[699px]:justify-center">
					{quiet("Look back", "ending-look-back", onClose)}
					{result.next.kind !== "course" && quiet("Back to course", "ending-course", toCourse)}
					{onPractice && quiet("Practice this skill", "ending-practice", onPractice)}
				</div>
				<Button type="button" size="lg" data-testid="ending-next" disabled={busy} onClick={onNext} className="min-w-44 max-w-full max-[699px]:w-full">
					<span className="truncate">{nextLabel(result.next)}</span>
				</Button>
				</div>
			</footer>
		</div>
	);
}
