"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckIcon, ChevronRightIcon, FileTextIcon } from "lucide-react";
import { ExamTaskPage, type SaveTask } from "@/components/exam-task";
import { ExamRulesCard, GradeScaleCard } from "@/components/exam-setup";
import { sendTaskInk } from "@/components/exam-work";
import { MessageResponse } from "@/components/ai-elements/message";
import { plural } from "@/components/day-rows";
import { RichLine } from "@/components/rich-text";
import { useServerEvent } from "@/components/server-events";
import { SidebarToggle } from "@/components/sidebar";
import { SourceSheet, SourceView } from "@/components/source-viewer";
import { ACTION, ACTION_MD, ACTION_PRIMARY, filterChip } from "@/components/ui/styles";
import { cn } from "@/lib/utils";
import { gradeName, isAnswered, isBetween, isMiss, minutesFor, minutesLabel, paperMinutes, repairMathForDisplay, scoreOf, tasksThatFit, timeLeft, totalPoints, type ExamSetup, type PaperAttempt, type PaperTask, type PaperView, type SketchRef, type TaskAnswer, type TaskResult } from "@/src/core";

/**
 * AN OLD EXAM (docs/student-tools.md 1): choose all of it or a part that fits, take it on a clock without help, hand it in, and see
 * the points for each task beside the solution. Any one task can also be practiced with the tutor.
 */

const CARD = "rounded-[24px] bg-container-low p-5";
const PART_TIMES = [30, 60, 90, 120, 180];
const PROSE = "h-auto [--lh-prose-size:1rem]";
const points = (n: number) => `${n} ${n === 1 ? "point" : "points"}`;

async function post(url: string, method: string, body?: unknown): Promise<{ value: unknown } | { error: string }> {
	try {
		const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
		const value = (await res.json().catch(() => null)) as { error?: string } | null;
		return res.ok ? { value } : { error: value?.error ?? "That did not work" };
	} catch {
		return { error: "The app did not answer. Your work is kept on this page" };
	}
}

/** The page itself, for a task whose figure the text cannot carry; pressed, it opens large beside the work. */
function figureOf(view: PaperView, task: PaperTask, onPage?: (n: number) => void): React.ReactNode {
	const { source } = view;
	if (!task.figure || !source || (source.kind !== "pdf" && source.kind !== "image")) return undefined;
	const page = task.pages[0] ?? 1;
	const base = `/api/sources/${encodeURIComponent(source.owner)}/${encodeURIComponent(source.id)}`;
	return (
		<button type="button" data-testid="exam-figure" onClick={() => onPage?.(page)} className="mt-3 block w-full overflow-hidden rounded-2xl bg-white text-left">
			{/* eslint-disable-next-line @next/next/no-img-element -- the learner's own source, served by this app */}
			<img src={source.kind === "pdf" ? `${base}/page/${page}` : base} alt={`Page ${page} of the paper`} loading="lazy" className="h-auto w-full" />
			<span className="block bg-container-high px-3 py-2 text-sm font-semibold text-foreground">Open page {page}</span>
		</button>
	);
}

export function ExamPage({ courseId, initial, minutes }: { courseId: string; initial: PaperView; minutes?: number }) {
	const [view, setView] = useState(initial);
	const [shown, setShown] = useState<string | null>(null); // a graded attempt chosen to look at
	const [again, setAgain] = useState(false);
	const [page, setPage] = useState<number | null>(null);
	const asked = useRef(0);
	const url = `/api/courses/${encodeURIComponent(courseId)}/papers/${encodeURIComponent(initial.paper.id)}`;
	const reload = useCallback(async () => {
		const n = ++asked.current;
		const res = await fetch(url, { cache: "no-store" }).catch(() => null);
		if (!res?.ok || n !== asked.current) return;
		setView((await res.json()) as PaperView);
	}, [url]);
	useServerEvent("courses-changed", () => void reload());
	// one setup for every course, kept as it is changed
	const [setup, setSetup] = useState(initial.setup);
	const saving = useRef<Promise<unknown>>(Promise.resolve()); // one after the other, so the last change is the one kept
	const changeSetup = useCallback((next: ExamSetup) => { setSetup(next); saving.current = saving.current.then(() => post("/api/exam-setup", "PUT", next)); }, []);

	const { paper, attempts } = view;
	const open = attempts.find((a) => a.status !== "graded");
	const graded = attempts.filter((a) => a.status === "graded");
	const result = again ? undefined : (graded.find((a) => a.id === shown) ?? graded[0]);
	// while the clock stands the tasks are hidden, the paper itself too
	const hidden = open?.pausedAt !== undefined && open.rules?.clock !== false;
	const showPage = view.source && !hidden ? (n: number) => setPage(n) : undefined;
	return (
		<div className="relative h-full overflow-y-auto bg-background text-foreground [--lh-prose-size:1em]">
			<header className="lh-drag sticky top-0 z-10 bg-background/95 pt-[calc(0.5rem+var(--lh-safe-top))] pr-[var(--lh-safe-right)] pb-2 pl-[var(--lh-safe-left)]">
				<div className="mx-auto flex min-h-14 max-w-3xl items-center gap-2 px-4 sm:px-6">
					<SidebarToggle />
					<div className="min-w-0 flex-1">
						<Link href={`/course/${courseId}?tab=papers`} className="lh-no-drag block w-fit max-w-full truncate text-sm font-semibold text-muted-foreground hover:text-foreground">{view.courseTitle}</Link>
						<h1 className="truncate font-title text-2xl leading-tight">{paper.title}</h1>
					</div>
					{showPage && <button type="button" data-testid="exam-original" onClick={() => showPage(1)} className={cn(ACTION, "lh-no-drag")}><FileTextIcon className="size-4" aria-hidden /><span className="max-sm:sr-only">Original</span></button>}
				</div>
			</header>
			<main className="mx-auto max-w-3xl px-4 pt-2 pb-[calc(3rem+var(--lh-safe-bottom))] sm:px-6">
				{paper.status === "reading" && paper.made ? <Waiting title="Making the exam" line="The tasks are written, and then each one is solved to check it. This can take several minutes, and you can leave the page." />
					: paper.status === "reading" ? <Waiting title="Reading the paper" line="It is split into its tasks. This can take a few minutes, and you can leave the page." />
					: paper.status === "failed" ? <Failed made={paper.made !== undefined} error={paper.error} url={url} onAgain={reload} />
					: open?.status === "grading" && !open.submittedAt ? <Waiting title={`Grading task ${paper.tasks.find((t) => t.id === lastHanded(open))?.label ?? ""}`} line={`${open.rules?.clock === false ? "" : "The clock is stopped. "}You can leave the page.`} />
					: open?.status === "grading" ? <Waiting title="Grading" line={`${view.grading?.done ?? 0} of ${plural(view.grading?.of ?? 0, "task")} done. You can leave the page.`} share={view.grading ? view.grading.done / Math.max(1, view.grading.of) : undefined} />
					: open ? <Running key={open.id} courseId={courseId} view={view} attempt={open} onChanged={reload} onPage={showPage} />
					: result ? <Graded key={result.id} setup={setup} onSetup={changeSetup} courseId={courseId} view={view} attempt={result} graded={graded} onPick={setShown} onAgain={() => setAgain(true)} onPage={showPage} />
					: <Start setup={setup} onSetup={changeSetup} courseId={courseId} view={view} minutes={minutes} onStarted={async () => { await reload(); setAgain(false); }} onResult={graded.length > 0 ? () => setAgain(false) : undefined} />}
			</main>
			{page !== null && view.source && !hidden && (
				<SourceSheet host={document.body} onClose={() => setPage(null)}>
					<SourceView source={view.source} page={page} sources={[view.source]} onShow={(_s, n) => setPage(n)} />
				</SourceSheet>
			)}
		</div>
	);
}

/** One problem at a time: the problem handed in last. */
const lastHanded = (attempt: PaperAttempt): string | undefined => Object.entries(attempt.handed ?? {}).sort(([, a], [, b]) => b.at.localeCompare(a.at))[0]?.[0];

function Waiting({ title, line, share }: { title: string; line: string; share?: number }) {
	return (
		<section aria-live="polite" data-testid="exam-waiting" className={cn(CARD, "mt-6 grid gap-3")}>
			<h2 className="text-lg font-semibold">{title}</h2>
			<p className="text-base text-muted-foreground">{line}</p>
			<div aria-hidden className="h-2 overflow-hidden rounded-full bg-container-highest"><div className={cn("h-full rounded-full bg-primary transition-[width]", share === undefined && "w-1/3 animate-pulse")} style={share === undefined ? undefined : { width: `${Math.max(4, share * 100)}%` }} /></div>
		</section>
	);
}

function Failed({ made, error, url, onAgain }: { made: boolean; error?: string; url: string; onAgain: () => void }) {
	const router = useRouter();
	return (
		<section className={cn(CARD, "mt-6 grid gap-4")}>
			<div><h2 className="text-lg font-semibold">{made ? "The exam could not be made" : "The paper could not be read"}</h2><p className="text-base text-muted-foreground">{error}.</p></div>
			<div className="flex gap-2">
				<button type="button" className={ACTION_PRIMARY} onClick={() => void post(url, "POST").then(onAgain)}>Try again</button>
				<button type="button" className={ACTION} onClick={() => void post(url, "DELETE").then(() => router.back())}>Remove</button>
			</div>
		</section>
	);
}

// ─── before ─────────────────────────────────────────────────────────────────

function Start({ courseId, view, minutes, setup, onSetup, onStarted, onResult }: { setup: ExamSetup; onSetup: (next: ExamSetup) => void; courseId: string; view: PaperView; minutes?: number; onStarted: () => Promise<void>; onResult?: () => void }) {
	const { paper } = view;
	const router = useRouter();
	const done = useMemo(() => new Set(view.taken), [view.taken]);
	const all = paper.tasks.map((t) => t.id);
	const whole = paperMinutes(paper);
	const [part, setPart] = useState<number | null>(minutes && minutes < whole ? minutes : null);
	const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set(minutes && minutes < whole ? tasksThatFit(paper, minutes, done) : all));
	const [busy, setBusy] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [own, setOwn] = useState<string | null>(null); // minutes the learner typed
	const pick = (m: number | null) => { setOwn(null); setPart(m); setChosen(new Set(m === null ? all : tasksThatFit(paper, m, done))); };
	const suggested = chosen.size === all.length ? whole : minutesFor(paper, [...chosen]);
	const time = own === null ? suggested : Number(own);
	const timeOk = !setup.clock || (Number.isInteger(time) && time >= 5 && time <= 720);
	const start = async () => {
		setBusy("start");
		const res = await post(`/api/courses/${courseId}/papers/${paper.id}/attempts`, "POST", { taskIds: [...chosen], minutes: setup.clock ? time : suggested, rules: { clock: setup.clock, pause: setup.pause, autoHandIn: setup.autoHandIn, counts: setup.counts, oneByOne: setup.oneByOne } });
		if ("error" in res) setError(res.error);
		else await onStarted();
		setBusy(null);
	};
	const practice = async (task: PaperTask) => {
		setBusy(task.id);
		setError(null);
		const res = await post(`/api/courses/${courseId}/papers/${paper.id}/practice`, "POST", { taskId: task.id });
		if ("error" in res) { setError(res.error); setBusy(null); } else router.push(`/chat/${(res.value as { id: string }).id}`);
	};
	return (
		<div className="space-y-7">
			<section className="grid gap-4 rounded-[28px] bg-primary-container p-6 text-on-primary-container">
				<p className="text-base leading-snug">{plural(all.length, "task")}{paper.evenPoints ? "" : `, ${points(totalPoints(paper.tasks))}`}. {setup.oneByOne ? "No hints, and you see the answer to a problem once it is handed in." : "No hints and no answers until you hand it in."} Your work is saved as you go.</p>
				<div role="group" aria-label="How much of it" className="flex flex-wrap gap-1.5">
					<button type="button" aria-pressed={part === null && chosen.size === all.length} onClick={() => pick(null)} className={cn(filterChip(false), part === null && chosen.size === all.length && "bg-primary text-primary-foreground hover:bg-primary hover:text-primary-foreground")}>All of it</button>
					{PART_TIMES.filter((m) => m < whole).map((m) => <button key={m} type="button" data-testid={`exam-part-${m}`} aria-pressed={part === m} onClick={() => pick(m)} className={cn(filterChip(false), part === m && "bg-primary text-primary-foreground hover:bg-primary hover:text-primary-foreground")}>{minutesLabel(m)}</button>)}
				</div>
				<div className="flex flex-wrap items-center justify-between gap-3">
					<p data-testid="exam-choice" className="text-base font-semibold">{chosen.size === 0 ? "Choose at least one task" : !timeOk ? "The time is 5 to 720 minutes" : `${plural(chosen.size, "task")}, ${setup.clock ? minutesLabel(time) : "no time limit"}`}</p>
					<button type="button" data-testid="exam-start" disabled={busy !== null || chosen.size === 0 || !timeOk} onClick={() => void start()} className="lh-press h-14 rounded-full bg-primary px-8 text-base font-semibold text-primary-foreground active:rounded-2xl disabled:opacity-45 max-sm:w-full">{setup.clock && !setup.oneByOne ? "Start the clock" : "Start"}</button>
				</div>
			</section>
			{paper.made && <p data-testid="exam-made" className="px-1 text-[15px] text-muted-foreground">Made by the AI, based on {paper.made.from.map((f) => f.title).join(", ")}.{paper.made.leftOut ? ` ${plural(paper.made.leftOut, "task")} ${paper.made.leftOut === 1 ? "was" : "were"} left out because ${paper.made.leftOut === 1 ? "it" : "they"} did not pass the check, so it is a little shorter than the real ones.` : ""}</p>}
			{error && <p role="alert" className="px-1 text-sm text-error">{error}</p>}
			{onResult && <button type="button" onClick={onResult} className={ACTION}>Back to your result</button>}
			<ExamRulesCard setup={setup} onChange={onSetup} time={
				<label className="flex shrink-0 items-center gap-2 text-sm text-muted-foreground"><input inputMode="numeric" data-testid="exam-minutes" aria-label="Minutes" value={own ?? String(suggested)} onFocus={(e) => e.target.select()} onChange={(e) => setOwn(e.target.value.replace(/\D/g, "").slice(0, 3))} onBlur={() => own === "" && setOwn(null)} className="h-11 w-20 rounded-xl border border-transparent bg-container text-center text-base text-foreground tabular-nums outline-none focus:border-primary" />min</label>
			} />
			<GradeScaleCard setup={setup} onChange={onSetup} />
			<section>
				<h2 className="mb-2.5 px-1 text-base font-semibold">Tasks</h2>
				<ul className="grid grid-cols-1 gap-[3px] overflow-hidden rounded-[24px]">
					{paper.tasks.map((t) => (
						<li key={t.id} className="flex min-w-0 items-center gap-3 rounded-md bg-container-low py-3 pr-3 pl-4">
							<label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
								<input type="checkbox" checked={chosen.has(t.id)} aria-label={`Task ${t.label}`} onChange={() => { setOwn(null); setPart(null); setChosen((old) => { const next = new Set(old); if (!next.delete(t.id)) next.add(t.id); return next; }); }} className="size-5 shrink-0 accent-primary" />
								<span className="min-w-0 flex-1">
									<span className="flex items-baseline gap-2"><b className="font-semibold">{t.label}</b><span className="text-sm text-muted-foreground">{[paper.evenPoints ? null : points(t.points), t.skillIds.map((s) => view.skills[s]).filter(Boolean).join(", ") || null, done.has(t.id) ? "done before" : null].filter(Boolean).join(" · ")}</span></span>
									<RichLine className="text-[15px] text-muted-foreground">{t.text}</RichLine>
								</span>
							</label>
							<button type="button" data-testid={`exam-practice-${t.id}`} disabled={busy !== null} onClick={() => void practice(t)} title="Work on this task with the tutor and hints" className={ACTION}>{busy === t.id ? "Preparing…" : "Practice"}</button>
						</li>
					))}
				</ul>
			</section>
		</div>
	);
}

// ─── on the clock ───────────────────────────────────────────────────────────

/** The time, read again at once when `since` changes: a clock that starts again must not count from an old reading. */
function useNow(everyMs: number, since?: string): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => { setNow(Date.now()); const t = setInterval(() => setNow(Date.now()), everyMs); return () => clearInterval(t); }, [everyMs, since]);
	return now;
}
const clock = (ms: number) => { const s = Math.max(0, Math.ceil(ms / 1000)); const h = Math.floor(s / 3600); return `${h > 0 ? `${h}:` : ""}${String(Math.floor((s % 3600) / 60)).padStart(h > 0 ? 2 : 1, "0")}:${String(s % 60).padStart(2, "0")}`; };

function Clock({ attempt }: { attempt: PaperAttempt }) {
	const left = timeLeft(attempt, useNow(1000, attempt.pausedAt));
	return <span role="timer" data-testid="exam-clock" suppressHydrationWarning className={cn("text-3xl font-bold tabular-nums", left <= 0 ? "text-error" : left < 10 * 60_000 && "text-review")}>{left > 0 ? clock(left) : `+${clock(-left)}`}</span>;
}

function Running({ courseId, view, attempt, onChanged, onPage }: { courseId: string; view: PaperView; attempt: PaperAttempt; onChanged: () => Promise<void>; onPage?: (n: number) => void }) {
	const { paper } = view;
	const tasks = paper.tasks.filter((t) => attempt.taskIds.includes(t.id));
	/** Handed in, and some task still waits for its points: the work is closed and the clock has stopped. */
	const handedIn = attempt.submittedAt !== undefined;
	// this window's answers are the newest: a reading of the paper that comes back late must not put older ones over them
	const [answers, setAnswers] = useState(attempt.answers);
	useEffect(() => setAnswers((mine) => { const next = { ...mine }; for (const [id, a] of Object.entries(attempt.answers)) if (!next[id] || next[id].at < a.at) next[id] = a; return next; }), [attempt.answers]);
	const [openId, setOpenId] = useState<string | null>(null);
	const [asking, setAsking] = useState<"hand-in" | "hand-in-one" | "give-up" | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(attempt.error ?? null);
	const now = useNow(15_000, attempt.pausedAt);
	const left = timeLeft(attempt, now);
	const noClock = attempt.rules?.clock === false;
	const paused = attempt.pausedAt !== undefined;
	const auto = attempt.rules?.autoHandIn === true && !noClock;
	// one problem at a time: what is closed, what is left, and whether the clock waits for the next
	const one = attempt.rules?.oneByOne === true;
	const between = isBetween(attempt);
	const isHanded = (id: string) => attempt.handed?.[id] !== undefined;
	const url = `/api/courses/${encodeURIComponent(courseId)}/attempts/${encodeURIComponent(attempt.id)}`;
	const save: SaveTask = useCallback(async (taskId, change) => {
		const res = await post(url, "PUT", { taskId, ...change });
		if ("error" in res) return res;
		const answer = res.value as TaskAnswer;
		setAnswers((old) => ({ ...old, [taskId]: answer }));
		return { answer };
	}, [url]);
	const remaining = tasks.filter((t) => !isHanded(t.id));
	const blank = remaining.filter((t) => !isAnswered(answers[t.id]));
	const task = tasks.find((t) => t.id === openId);
	const lastId = one ? lastHanded(attempt) : undefined;
	const current = one && !handedIn ? remaining.find((t) => t.id === attempt.current) : undefined;
	const upNext = remaining.find((t) => tasks.indexOf(t) > tasks.findIndex((x) => x.id === lastId)) ?? remaining[0];
	/** Saves the open task's typing before the exam is handed in by itself. */
	const flushOpen = useRef<(() => Promise<boolean>) | null>(null);
	const pause = async (on: boolean) => {
		setBusy(true);
		setError(null);
		const res = await post(url, "POST", { action: on ? "pause" : "resume" });
		if ("error" in res) setError(res.error);
		await onChanged();
		setBusy(false);
	};
	const handIn = async () => {
		setBusy(true);
		setError(null);
		// a page that was drawn on and left without Done, or while the app was away, goes with it
		for (const t of handedIn ? [] : remaining) {
			const failed = await sendTaskInk(attempt.id, t.id, answers[t.id]?.ink, save);
			if (failed) { setError(`Task ${t.label}: ${failed}`); setBusy(false); return; }
		}
		const res = await post(url, "POST", { action: "submit" });
		if ("error" in res) setError(res.error);
		setAsking(null);
		await onChanged();
		setBusy(false);
	};
	/** One problem at a time: open one, which starts the clock. */
	const openOne = async (id: string) => {
		if (attempt.current !== id) {
			setBusy(true);
			setError(null);
			const res = await post(url, "POST", { action: "open", taskId: id });
			if ("error" in res) { setError(res.error); setBusy(false); return; }
			await onChanged();
			setBusy(false);
		}
		setAsking(null);
		setOpenId(id);
	};
	/** Hand one problem in. Null when it went, else why not. */
	const handInOne = async (id: string): Promise<string | null> => {
		setBusy(true);
		setError(null);
		const unsent = isHanded(id) ? null : await sendTaskInk(attempt.id, id, answers[id]?.ink, save);
		const res = unsent === null ? await post(url, "POST", { action: "hand-in", taskId: id }) : { error: unsent };
		const refused = "error" in res ? res.error : null;
		setError(refused);
		setAsking(null);
		if (refused === null) { setOpenId(null); await onChanged(); }
		setBusy(false);
		return refused;
	};
	const handInRef = useRef(handIn);
	handInRef.current = handIn;
	const [timeUp, setTimeUp] = useState(false);
	useEffect(() => {
		if (!auto || handedIn || (paused && timeLeft(attempt, Date.now()) > 0)) return;
		const t = setTimeout(() => {
			setTimeUp(true);
			void (async () => { await flushOpen.current?.(); setOpenId(null); await handInRef.current(); })();
		}, Math.max(0, timeLeft(attempt, Date.now())));
		return () => clearTimeout(t);
		// armed once per clock: the attempt object is new at every reading
	}, [auto, paused, handedIn, attempt.id, attempt.pausedMs]);
	const closed = handedIn || timeUp;
	const nothing = timeUp && !handedIn && !busy && blank.length === tasks.length;
	if (paused && !handedIn && !between) {
		return (
			<section data-testid="exam-paused" className={cn(CARD, "mt-6 grid gap-4")}>
				<div><h2 className="text-lg font-semibold">Paused</h2><p className="text-base text-muted-foreground">{minutesLabel(Math.max(1, Math.ceil(left / 60_000)))} left. The tasks are hidden until you go on.</p></div>
				{error && <p role="alert" className="text-[15px] text-error">{error}.</p>}
				<div><button type="button" data-testid="exam-resume" disabled={busy} onClick={() => void pause(false)} className={cn(ACTION_PRIMARY, "h-12 px-6 text-base")}>Go on</button></div>
			</section>
		);
	}
	return (
		<div className="space-y-5" data-testid="exam-running">
			<section className={cn(CARD, "sticky top-[calc(4.5rem+var(--lh-safe-top))] z-[5] flex flex-wrap items-center justify-between gap-x-4 gap-y-3")}>
				<div>{handedIn ? <p className="text-lg font-semibold">Handed in</p> : noClock ? <p className="text-lg font-semibold">No time limit</p> : timeUp ? <p className="text-lg font-semibold">The time is up</p> : <Clock attempt={attempt} />}<p className="text-sm text-muted-foreground">{handedIn ? `${plural(tasks.filter((t) => !attempt.results?.[t.id]).length, "task")} left to grade` : between && !timeUp ? `${plural(remaining.length, "problem")} left${noClock ? "" : lastId ? ". The clock is stopped until the next one" : ". The clock starts with the first one"}` : noClock ? one ? `${plural(remaining.length, "problem")} left` : "Hand in when you are done" : left > 0 ? `of ${minutesLabel(attempt.minutes)}${auto ? ". Handed in when the time is up" : ""}` : auto ? (nothing ? "Every task is blank, so there is nothing to grade" : busy ? "Being handed in" : "It is not handed in yet") : "over time. You can go on, but the exam would have ended"}</p></div>
				<div className="flex flex-wrap gap-2">
				{attempt.rules?.pause && !noClock && !closed && !between && left > 0 && <button type="button" data-testid="exam-pause" disabled={busy} onClick={() => void pause(true)} className={cn(ACTION_MD, "h-12 px-6 text-base")}>Pause</button>}
				{one && !closed && current && <button type="button" data-testid="exam-hand-in-one" disabled={busy} onClick={() => (isAnswered(answers[current.id]) ? void handInOne(current.id) : setAsking("hand-in-one"))} className={cn(ACTION_MD, "h-12 px-6 text-base")}>Hand in {current.label}</button>}
				{one && !closed && (current ?? upNext) && <button type="button" data-testid="exam-next" disabled={busy} onClick={() => void openOne((current ?? upNext)!.id)} className={cn(ACTION_PRIMARY, "h-12 px-6 text-base")}>{current ? `Go on with ${current.label}` : lastId ? "Next problem" : "First problem"}</button>}
				<button type="button" data-testid="exam-hand-in" hidden={nothing || (one && !closed)} disabled={busy} onClick={() => (blank.length > 0 && !handedIn ? setAsking("hand-in") : void handIn())} className={cn(ACTION_PRIMARY, "h-12 px-6 text-base")}>{busy ? "Handing in…" : handedIn ? "Grade the rest" : "Hand in"}</button>
				</div>
			</section>
			{asking === "hand-in-one" && current && !isAnswered(answers[current.id]) && (
				<section role="alertdialog" aria-label={`Hand in ${current.label}`} data-testid="exam-confirm" className="grid gap-3 rounded-[24px] bg-review-container p-5 text-on-review-container">
					<p className="text-base">{current.label} is blank and will get no points. You see its solution, and cannot go back to it.</p>
					<div className="flex flex-wrap gap-2"><button type="button" data-testid="exam-hand-in-anyway" disabled={busy} onClick={() => void handInOne(current.id)} className={ACTION_PRIMARY}>Hand in anyway</button><button type="button" onClick={() => setAsking(null)} className={ACTION}>Keep working</button></div>
				</section>
			)}
			{asking === "hand-in" && blank.length > 0 && (
				<section role="alertdialog" aria-label="Hand in" data-testid="exam-confirm" className="grid gap-3 rounded-[24px] bg-review-container p-5 text-on-review-container">
					<p className="text-base">{blank.length === tasks.length ? "Every task is blank, so there is nothing to grade. Give up below if you started by mistake." : `${blank.map((t) => t.label).join(", ")} ${blank.length === 1 ? "is" : "are"} blank and will get no points.`}</p>
					<div className="flex flex-wrap gap-2">{blank.length < tasks.length && <button type="button" data-testid="exam-hand-in-anyway" disabled={busy} onClick={() => void handIn()} className={ACTION_PRIMARY}>Hand in anyway</button>}<button type="button" onClick={() => setAsking(null)} className={ACTION}>Keep working</button></div>
				</section>
			)}
			{error && !nothing && <p role="alert" className="px-1 text-[15px] text-error">{error}.</p>}
			{between && lastId && attempt.results?.[lastId] && <ul data-testid="exam-last" className="overflow-hidden rounded-[24px]"><TaskResultRow view={view} task={tasks.find((t) => t.id === lastId)!} result={attempt.results[lastId]} owner={attempt.id} answer={answers[lastId]} open /></ul>}
			<section>
			{one && remaining.length > 0 && <h2 className="mb-2.5 px-1 text-base font-semibold">Left</h2>}
			<ul className="grid grid-cols-1 gap-[3px] overflow-hidden rounded-[24px]">
				{remaining.map((t) => {
					const answered = isAnswered(answers[t.id]);
					// between problems the clock stands, so what is left is not shown yet
					const covered = between && !noClock;
					return (
						<li key={t.id} className="min-w-0">
							<button type="button" data-testid={`exam-task-${t.id}`} data-answered={answered || undefined} disabled={closed || busy} onClick={() => (one ? void openOne(t.id) : setOpenId(t.id))} className="flex w-full min-w-0 items-center gap-4 rounded-md bg-container-low px-4 py-3.5 text-left enabled:hover:bg-container">
								<span className={cn("grid h-11 min-w-11 shrink-0 place-items-center rounded-xl px-2 text-base font-bold", answered ? "bg-primary-container text-on-primary-container" : "bg-container-high")}>{t.label}</span>
								<span className="min-w-0 flex-1">{covered ? <span className="block text-[16px]">Task {t.label}</span> : <RichLine className="text-[16px]">{t.text}</RichLine>}<span className="text-sm text-muted-foreground">{[paper.evenPoints ? null : points(t.points), `about ${minutesLabel(minutesFor(paper, [t.id]))}`].filter(Boolean).join(" · ")}</span></span>
								{answered ? <CheckIcon className="size-5 shrink-0 text-success" aria-label="Has an answer" /> : closed ? null : <ChevronRightIcon className="size-5 shrink-0 text-muted-foreground" aria-hidden />}
							</button>
						</li>
					);
				})}
			</ul>
			</section>
			{one && tasks.some((t) => isHanded(t.id) && !(between && t.id === lastId && attempt.results?.[t.id])) && (
				<section>
					<h2 className="mb-2.5 px-1 text-base font-semibold">Handed in</h2>
					<ul data-testid="exam-handed" className="grid grid-cols-1 gap-[3px] overflow-hidden rounded-[24px]">
						{tasks.filter((t) => isHanded(t.id) && !(between && t.id === lastId && attempt.results?.[t.id])).map((t) => {
							const r = attempt.results?.[t.id];
							return r ? <TaskResultRow key={t.id} view={view} task={t} result={r} owner={attempt.id} answer={answers[t.id]} /> : (
								<li key={t.id} className="flex min-w-0 items-center justify-between gap-4 rounded-md bg-container-low px-4 py-3.5">
									<span className="min-w-0"><b className="font-semibold">Task {t.label}</b><span className="block text-sm text-muted-foreground">Not graded yet{handedIn ? "" : ". It can also wait until the end"}</span></span>
									{!handedIn && <button type="button" data-testid={`exam-grade-${t.id}`} disabled={busy} onClick={() => void handInOne(t.id)} className={ACTION}>Grade it</button>}
								</li>
							);
						})}
					</ul>
				</section>
			)}
			<div className="flex flex-wrap items-center gap-2">
				{one && !closed && attempt.handed && <button type="button" data-testid="exam-finish" disabled={busy} onClick={() => (blank.length > 0 ? setAsking("hand-in") : void handIn())} className={ACTION}>Finish now</button>}
				{onPage && <button type="button" onClick={() => onPage(1)} className={ACTION}>See the original paper</button>}
				{asking === "give-up" ? (
					<><span className="px-1 text-sm">Delete this attempt and everything you wrote?</span><button type="button" data-testid="exam-give-up-yes" onClick={() => void post(url, "DELETE").then((r) => ("error" in r ? setError(r.error) : onChanged()))} className={cn(ACTION, "bg-error-container text-on-error-container hover:bg-error-container")}>Delete</button><button type="button" onClick={() => setAsking(null)} className={ACTION}>Keep it</button></>
				) : <button type="button" data-testid="exam-give-up" onClick={() => setAsking("give-up")} className={ACTION}>Give up</button>}
			</div>
			{task && !handedIn && <ExamTaskPage key={task.id} flushRef={flushOpen} attempt={attempt} task={task} statement={task.text} figure={figureOf(view, task, onPage)} minutesLeft={noClock ? null : left > 0 ? Math.ceil(left / 60_000) : -1} answer={answers[task.id]} onSave={save} onClose={() => setOpenId(null)} onHandIn={one ? () => handInOne(task.id) : undefined} />}
		</div>
	);
}

// ─── after ──────────────────────────────────────────────────────────────────

function Work({ owner, answer }: { owner: string; answer: TaskAnswer | undefined }) {
	const pages: SketchRef[] = [...(answer?.ink ? [answer.ink] : []), ...(answer?.photos ?? [])];
	if (!isAnswered(answer)) return <p className="text-[15px] text-muted-foreground">Left blank.</p>;
	return (
		<div className="grid gap-3">
			{answer!.text.trim() && <MessageResponse className={PROSE}>{repairMathForDisplay(answer!.text)}</MessageResponse>}
			{pages.flatMap((ref) => ref.pages.map((_, i) => (
				// eslint-disable-next-line @next/next/no-img-element -- the learner's own page, served by this app
				<img key={`${ref.id}-${i}`} src={`/api/chats/${encodeURIComponent(owner)}/sketches/${ref.id}/${i}?format=png`} alt="Your handwritten work" loading="lazy" className="max-h-[70vh] w-fit max-w-full rounded-2xl bg-white" />
			)))}
		</div>
	);
}

/** One graded task: its points and why, and opened, the task, the work and the solution. */
function TaskResultRow({ view, task: t, result: r, owner, answer, open, onPage }: { view: PaperView; task: PaperTask; result: TaskResult; /** Whose sketches the handwriting is among. */ owner: string; answer: TaskAnswer | undefined; open?: boolean; onPage?: (n: number) => void }) {
	const solution = view.solutions[t.id];
	return (
		<li className="min-w-0 rounded-md bg-container-low">
			<details data-testid={`exam-result-${t.id}`} open={open} className="group">
				<summary className="flex cursor-pointer list-none items-start gap-4 px-4 py-4 [&::-webkit-details-marker]:hidden">
					<span className={cn("grid h-11 min-w-16 shrink-0 place-items-center rounded-xl px-2 text-[15px] font-bold tabular-nums", r.outOfTime ? "bg-container-high" : isMiss(r) ? r.points === 0 ? "bg-error-container text-on-error-container" : "bg-review-container text-on-review-container" : "bg-success-container text-on-success-container")}>{r.points}/{r.max}</span>
					<span className="min-w-0 flex-1"><b className="font-semibold">Task {t.label}</b><MessageResponse className={cn(PROSE, "text-muted-foreground [--lh-prose-size:0.95rem]")}>{repairMathForDisplay(r.verdict)}</MessageResponse></span>
					<ChevronRightIcon className="mt-2.5 size-5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden />
				</summary>
				<div className="grid gap-5 px-4 pb-5 sm:pl-24">
					<Block title="The task"><MessageResponse className={PROSE}>{repairMathForDisplay(t.text)}</MessageResponse>{figureOf(view, t, onPage)}</Block>
					<Block title="Your work"><Work owner={owner} answer={answer} /></Block>
					{r.reading && <Block title="Your handwriting, as it was read"><MessageResponse className={PROSE}>{repairMathForDisplay(r.reading)}</MessageResponse></Block>}
					{solution && <Block title={solution.by === "official" ? "The course's solution" : "Solution, written by the AI"}><MessageResponse className={PROSE}>{repairMathForDisplay(solution.text)}</MessageResponse></Block>}
				</div>
			</details>
		</li>
	);
}

function Graded({ courseId, view, attempt, setup, onSetup, graded, onPick, onAgain, onPage }: { setup: ExamSetup; onSetup: (next: ExamSetup) => void; onPage?: (n: number) => void; courseId: string; view: PaperView; attempt: PaperAttempt; graded: PaperAttempt[]; onPick: (id: string) => void; onAgain: () => void }) {
	const { paper } = view;
	const router = useRouter();
	const score = scoreOf(attempt)!;
	const tasks = paper.tasks.filter((t) => attempt.results?.[t.id]);
	const missed = tasks.filter((t) => isMiss(attempt.results![t.id]!));
	const [error, setError] = useState<string | null>(null);
	const over = attempt.submittedAt ? Math.round(-timeLeft(attempt, Date.parse(attempt.submittedAt)) / 60_000) : 0;
	const paused = Math.round(((attempt.pausedMs ?? 0) - (attempt.betweenMs ?? 0)) / 60_000);
	const grade = gradeName(setup, score.percent);
	const counts = attempt.rules?.counts !== false;
	const review = async () => {
		const res = await post(`/api/courses/${courseId}/attempts/${attempt.id}`, "POST", { action: "review" });
		if ("error" in res) return setError(res.error);
		const { id, prompt } = res.value as { id: string; prompt?: string };
		router.push(`/chat/${id}${prompt ? `?prompt=${encodeURIComponent(prompt)}` : ""}`);
	};
	return (
		<div className="space-y-6" data-testid="exam-graded">
			<section className="grid gap-4 rounded-[28px] bg-primary-container p-6 text-on-primary-container">
				<div>
					<p className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-4xl font-bold tabular-nums" data-testid="exam-score">{grade !== null && <span data-testid="exam-grade" className="rounded-2xl bg-primary px-3.5 py-1.5 text-primary-foreground">{grade}</span>}<span>{score.points} of {score.max}</span></p>
					<p className="text-base">{score.percent}%{tasks.length < paper.tasks.length ? `, on ${plural(tasks.length, "task")} of ${paper.tasks.length}` : ""}{over >= 1 ? `. Handed in ${minutesLabel(over)} over time` : ""}{paused >= 1 ? `. Paused for ${minutesLabel(paused)}` : ""}</p>
				</div>
				<p className="text-[15px] leading-snug">{!counts ? "Only practice: your skills and reviews stay as they are." : missed.length > 0 ? "What you lost points on comes back in your reviews." : tasks.some((t) => attempt.results![t.id]!.outOfTime) ? "What you had no time for does not count against your skills." : "Nothing to go back to here."}</p>
				<div className="flex flex-wrap gap-2">
					{attempt.chatId && missed.length > 0 && <button type="button" data-testid="exam-review" onClick={() => void review()} className={cn(ACTION_PRIMARY, "h-12 px-6 text-base")}>Go through my mistakes</button>}
					<button type="button" data-testid="exam-again" onClick={onAgain} className={cn(ACTION_MD, "h-12 px-6 text-base")}>{view.taken.length < paper.tasks.length ? "Take more of it" : "Take it again"}</button>
				</div>
				{error && <p role="alert" className="text-sm">{error}</p>}
			</section>
			{graded.length > 1 && (
				<div role="group" aria-label="Your attempts" className="flex flex-wrap gap-1.5">
					{graded.map((a) => <button key={a.id} type="button" aria-pressed={a.id === attempt.id} onClick={() => onPick(a.id)} className={filterChip(a.id === attempt.id)} suppressHydrationWarning>{new Date(a.submittedAt ?? a.startedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}, {scoreOf(a)?.percent}%</button>)}
				</div>
			)}
			<ul className="grid grid-cols-1 gap-[3px] overflow-hidden rounded-[24px]">
				{tasks.map((t) => <TaskResultRow key={t.id} view={view} task={t} result={attempt.results![t.id]!} owner={attempt.chatId ?? attempt.id} answer={attempt.answers[t.id]} onPage={onPage} />)}
			</ul>
			<GradeScaleCard setup={setup} onChange={onSetup} />
			<p className="px-1 text-sm text-muted-foreground">The points are an AI&apos;s reading of your work against the solution. If one looks wrong, say so in the session: a second model looks at the grade.</p>
		</div>
	);
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
	return <section className="min-w-0"><h3 className="mb-1.5 text-sm font-semibold text-muted-foreground">{title}</h3>{children}</section>;
}
