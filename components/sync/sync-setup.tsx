"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArchiveIcon, ArrowLeftRightIcon, ArrowRightIcon, BookOpenIcon, ChevronDownIcon, CloudDownloadIcon, CloudIcon, CloudUploadIcon, LockIcon, MessageSquareIcon, ShieldCheckIcon, type LucideIcon } from "lucide-react";
import { openChoices, reviewSetup, setupCounts, type CompareItem, type SetupChoice, type SetupComparison, type SetupMode, type SyncStatus } from "@/src/core";
import { notifySettingsSaved } from "@/components/settings-signal";
import { compareSync, runSetup, saveSyncRepo, saveSyncToken } from "@/components/settings/sync-client";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Badge, SyncPicture, ToBackups, useDeviceIcon, type Line } from "./picture.tsx";
import { VersionPair, day, sizeOf } from "./versions.tsx";

/**
 * Setting up sync (owner, 2026-12-26: visual, one question at a time):
 * connect, pick a way to start, answer each difference, confirm. The picture
 * on top shows what each choice moves. Nothing is changed on either side
 * before the button of the confirm step, and the server refuses to run on
 * anything but the versions compared here (src/server/sync/setup.ts). The
 * exact sentences are one tap away, under Details.
 */

const FIELD = "h-12 w-full rounded-2xl border-2 border-transparent bg-container-high px-4 font-mono text-sm text-foreground outline-none placeholder:text-muted-foreground focus:border-primary";
/** How long a picked version stays in view before the next question. */
const NEXT_MS = 420;

type Step = "connect" | "start" | "differs" | "only" | "confirm" | "done";
const PROGRESS: Record<Step, number> = { connect: 1, start: 2, differs: 3, only: 3, confirm: 4, done: 5 };

export const kindIcon = (kind: CompareItem["kind"]): LucideIcon => (kind === "course" ? BookOpenIcon : MessageSquareIcon);

export function Fold({ label, children, testid }: { label: string; children: ReactNode; testid?: string }) {
	return (
		<details data-testid={testid} className="group rounded-2xl">
			<summary className="mx-auto flex h-10 w-fit cursor-pointer list-none items-center gap-1 rounded-full px-3 text-sm font-semibold text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
				{label} <ChevronDownIcon className="size-4 transition-transform group-open:rotate-180" aria-hidden />
			</summary>
			<div className="mt-1 rounded-2xl bg-container-low p-4 text-sm">{children}</div>
		</details>
	);
}

function Title({ children }: { children: ReactNode }) {
	return <h2 className="text-center font-title text-2xl leading-tight font-bold">{children}</h2>;
}

function Way({ icon: Icon, title, note, onPick, disabled, testid }: { icon: LucideIcon; title: string; note: string; onPick: () => void; disabled?: boolean; testid: string }) {
	return (
		<button type="button" data-testid={testid} disabled={disabled} onClick={onPick} className="lh-press flex items-center gap-4 rounded-3xl bg-container-low p-4 text-left hover:bg-container disabled:opacity-40 min-[560px]:flex-col min-[560px]:p-6 min-[560px]:text-center">
			<span className="grid size-16 shrink-0 place-items-center rounded-3xl bg-primary-container text-on-primary-container"><Icon className="size-8" strokeWidth={1.7} aria-hidden /></span>
			<span className="flex flex-col gap-0.5">
				<span className="text-lg font-semibold">{title}</span>
				<span className="text-sm text-muted-foreground">{note}</span>
			</span>
		</button>
	);
}

function Count({ icon: Icon, n, label, tone }: { icon: LucideIcon; n: number; label: string; tone: string }) {
	return (
		<div className={cn("flex flex-col items-center gap-1 rounded-3xl bg-container-low px-2 py-4 text-center", n === 0 && "opacity-45")}>
			<Icon className={cn("size-6", tone)} strokeWidth={1.8} aria-hidden />
			<span className="text-3xl leading-none font-bold tabular-nums">{n}</span>
			<span className="text-xs text-muted-foreground">{label}</span>
		</div>
	);
}

function Names({ title, items, note }: { title: string; items: readonly CompareItem[]; note?: (i: CompareItem) => string | null }) {
	if (items.length === 0) return null;
	return (
		<div className="flex flex-col gap-1.5 not-first:mt-4">
			<h3 className="font-semibold">{title} <span className="text-muted-foreground tabular-nums">{items.length}</span></h3>
			<ul className="flex flex-col gap-1">
				{items.map((i) => {
					const Icon = kindIcon(i.kind);
					const extra = note?.(i);
					return <li key={i.key} className="flex items-center gap-2"><Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden /><span className="min-w-0 truncate">{i.title}</span>{extra && <span className="shrink-0 text-muted-foreground">{extra}</span>}</li>;
				})}
			</ul>
		</div>
	);
}

export function SyncSetup({ savedRepo, sources, hasToken, onDone, onCancel }: {
	savedRepo: string;
	sources: boolean;
	hasToken: boolean;
	/** The setup has run: the page takes over with the new status. */
	onDone: (status: SyncStatus | null) => void;
	/** Set when sync already works and this is a second look: leave without changing anything. */
	onCancel?: () => void;
}) {
	const [step, setStep] = useState<Step>("connect");
	const [repo, setRepo] = useState(savedRepo);
	const [token, setToken] = useState("");
	const [tokenSaved, setTokenSaved] = useState(hasToken);
	const [comparison, setComparison] = useState<SetupComparison | null>(null);
	const [mode, setMode] = useState<SetupMode>("combine");
	const [choices, setChoices] = useState<Record<string, SetupChoice>>({});
	const [at, setAt] = useState(0);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [done, setDone] = useState<SyncStatus | null>(null);
	const Device = useDeviceIcon();
	const top = useRef<HTMLDivElement>(null);
	const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
	const stay = () => {
		if (timer.current) clearTimeout(timer.current);
		timer.current = null;
	};
	useEffect(() => stay, []);
	// a new step starts at its top, also for a screen reader
	useEffect(() => {
		if (step === "connect") return;
		top.current?.focus({ preventScroll: true });
		top.current?.closest("main")?.scrollTo?.({ top: 0 });
	}, [step, at]);

	const items = comparison?.items ?? [];
	const of = (state: CompareItem["state"]) => items.filter((i) => i.state === state);
	const differs = of("differs");
	const only = of("device");
	const go = (next: Step, index = 0) => {
		stay();
		setAt(index);
		setStep(next);
	};
	const afterDiffers = (): Step => (only.length > 0 ? "only" : "confirm");

	async function compare(): Promise<void> {
		const r = await compareSync();
		if (!r.comparison) return setError(r.error ?? "Could not compare this device with the repo.");
		setComparison(r.comparison);
		setChoices({});
		go("start");
	}

	/** Run one step's request with the busy flag and error line around it. */
	async function working(job: () => Promise<void>): Promise<void> {
		setBusy(true);
		setError(null);
		try {
			await job();
		} finally {
			setBusy(false);
		}
	}

	const connect = () =>
		working(async () => {
			if (repo.trim() !== savedRepo) {
				const failed = await saveSyncRepo(repo, sources);
				if (failed) return setError(failed);
				notifySettingsSaved("sync");
			}
			if (token.trim()) {
				const failed = await saveSyncToken(token);
				if (failed) return setError(failed);
				setToken("");
				setTokenSaved(true);
				notifySettingsSaved("keys");
			}
			await compare();
		});

	const run = () =>
		working(async () => {
			if (!comparison) return;
			const r = await runSetup(mode, choices, comparison.fingerprint);
			if (r.changed) {
				await compare();
				setError("Something changed while you were choosing. Nothing was done. Please choose again.");
				return;
			}
			if (r.error) return setError(r.error);
			setDone(r.status);
			go("done");
		});

	function start(way: SetupMode): void {
		setError(null);
		setMode(way);
		go(way === "repo" ? "confirm" : differs.length > 0 ? "differs" : afterDiffers());
	}
	function pick(item: CompareItem, side: "device" | "repo"): void {
		setChoices((c) => ({ ...c, [item.key]: side }));
		stay();
		timer.current = setTimeout(() => (at + 1 < differs.length ? go("differs", at + 1) : go(afterDiffers())), NEXT_MS);
	}
	const choose = (list: readonly CompareItem[], choice: SetupChoice) => setChoices((c) => ({ ...c, ...Object.fromEntries(list.map((i) => [i.key, choice])) }));
	const back = () => {
		setError(null);
		if (step === "start") return go("connect");
		if (step === "differs") return at > 0 ? go("differs", at - 1) : go("start");
		if (step === "only") return differs.length > 0 ? go("differs", differs.length - 1) : go("start");
		if (mode === "repo") return go("start");
		return only.length > 0 ? go("only") : differs.length > 0 ? go("differs", differs.length - 1) : go("start");
	};

	const ready = comparison !== null && (mode === "repo" || openChoices(comparison, choices).length === 0);
	const counts = comparison ? setupCounts(comparison, mode, choices) : null;
	const review = comparison && step === "confirm" && ready ? reviewSetup(comparison, mode, choices) : null;
	const current = differs[at];
	const line: Line = step === "done" ? "ok" : step === "confirm" && counts ? (counts.sent > 0 ? (counts.arriving > 0 ? "both" : "there") : "here") : busy ? "both" : comparison && step !== "connect" ? "ask" : "off";
	const name = comparison?.repo ?? repo;

	return (
		<div ref={top} tabIndex={-1} className="mx-auto flex max-w-xl flex-col gap-5 outline-none" data-testid={`sync-step-${step}`}>
			<div role="progressbar" aria-label="Sync setup" aria-valuemin={1} aria-valuemax={5} aria-valuenow={PROGRESS[step]} className="flex gap-1.5">
				{[1, 2, 3, 4, 5].map((n) => <span key={n} className={cn("h-1.5 flex-1 rounded-full transition-colors", n <= PROGRESS[step] ? "bg-primary" : "bg-container-highest")} />)}
			</div>

			{error && <p role="alert" data-testid="sync-setup-error" className="rounded-2xl bg-error-container p-3 text-center text-sm text-on-error-container">{error}</p>}

			{(step === "connect" || step === "start" || step === "confirm" || step === "done") && (
				<SyncPicture
					line={line}
					repo={name}
					here={step === "start" ? <><b className="text-foreground">{only.length}</b> only here</> : undefined}
					there={step === "start" ? <><b className="text-foreground">{of("repo").length}</b> only there</> : undefined}
					middle={step === "start" ? (differs.length > 0 ? <Badge className="bg-warning text-background">{differs.length} differ</Badge> : <Badge className="bg-success text-background">Match</Badge>) : undefined}
				/>
			)}

			{step === "connect" && (
				<form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); if (!busy && repo.trim() && (tokenSaved || token.trim())) void connect(); }}>
					<label className="flex flex-col gap-1.5">
						<span className="flex items-center justify-between text-sm font-semibold">
							<span className="flex items-center gap-1.5"><LockIcon className="size-4" aria-hidden /> Private repo</span>
							<a href="https://github.com/new" target="_blank" rel="noreferrer" className="font-medium text-primary">New repo ↗</a>
						</span>
						<input type="text" value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="you/learnharness-sync" aria-label="Sync repository" data-testid="sync-repo-input" disabled={busy} spellCheck={false} autoCapitalize="off" className={FIELD} />
					</label>
					<label className="flex flex-col gap-1.5">
						<span className="flex items-center justify-between text-sm font-semibold">
							Token
							<a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer" className="font-medium text-primary">Get a token ↗</a>
						</span>
						<input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder={tokenSaved ? "Saved ✓" : "Paste it here"} aria-label="GitHub token" data-testid="sync-token-input" disabled={busy} autoComplete="off" className={FIELD} />
					</label>
					<Fold label="Which token settings?">
						<ul className="flex flex-col gap-1.5">
							<li>Repository access: <b>Only select repositories</b>, then this repo</li>
							<li>Permissions: <b>Contents</b>, <b>Read and write</b></li>
						</ul>
					</Fold>
					<Button type="submit" size="lg" data-testid="sync-connect" onClick={(e) => { e.preventDefault(); void connect(); }} disabled={busy || !repo.trim() || (!tokenSaved && !token.trim())}>{busy ? "Looking at both sides…" : "Connect"}</Button>
					{onCancel && <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>Cancel</Button>}
				</form>
			)}

			{step === "start" && comparison && (
				<>
					<Title>{comparison.emptyRepo ? "The repo is empty" : "How do you want to start?"}</Title>
					<div className={cn("grid gap-3", !comparison.emptyRepo && "min-[560px]:grid-cols-2")}>
						{!comparison.emptyRepo && <Way testid="sync-mode-repo" icon={CloudDownloadIcon} title="Use the repo" note="Make this device like the repo" onPick={() => start("repo")} />}
						<Way testid="sync-mode-combine" icon={comparison.emptyRepo ? CloudUploadIcon : ArrowLeftRightIcon} title={comparison.emptyRepo ? "Fill it from this device" : "Combine both"} note={comparison.emptyRepo ? "You pick what to send" : "You pick for each difference"} onPick={() => start("combine")} />
					</div>
					<p className="flex items-center justify-center gap-1.5 text-sm text-muted-foreground"><ShieldCheckIcon className="size-4 text-success" aria-hidden /> Nothing changes until you confirm</p>
					<Fold label="See what each side has" testid="sync-lists">
						<Names title="Different" items={differs} />
						<Names title="Only on this device" items={only} note={(i) => (i.deletedAt ? `deleted from the repo ${day(i.deletedAt)}` : null)} />
						<Names title="Only in the repo" items={of("repo")} />
						<Names title="The same" items={of("same")} />
					</Fold>
				</>
			)}

			{step === "differs" && current && (
				<div key={current.key} data-motion="rise" className="flex flex-col gap-6" data-testid="sync-differs">
					<div className="flex flex-col items-center gap-1">
						<span className="text-sm text-muted-foreground tabular-nums">{at + 1} of {differs.length}</span>
						<Title>{current.title}</Title>
						<span className="text-sm text-muted-foreground">Which one do you want?</span>
					</div>
					<VersionPair kind={current.kind} title={current.title} device={current.device} repo={current.repo} recommended={current.recommended} value={choices[current.key] === "device" ? "device" : choices[current.key] === "repo" ? "repo" : null} onChange={(side) => pick(current, side)} />
					<ToBackups />
				</div>
			)}

			{step === "only" && (
				<div className="flex flex-col gap-5" data-testid="sync-only-here">
					<div className="flex flex-col items-center gap-1">
						<Title>Only on this device</Title>
						<span className="text-sm text-muted-foreground">Send to the repo, or keep here only?</span>
					</div>
					{only.length > 1 && (
						<div className="flex justify-center gap-2">
							<Button type="button" variant="outline" data-testid="sync-send-all" onClick={() => choose(only, "send")}><CloudIcon aria-hidden /> Send all</Button>
							<Button type="button" variant="outline" data-testid="sync-keep-all" onClick={() => choose(only, "leave")}><Device aria-hidden /> Keep all here</Button>
						</div>
					)}
					<ul className="flex flex-col gap-2">
						{only.map((i) => {
							const Icon = kindIcon(i.kind);
							return (
								<li key={i.key} className="flex items-center gap-3 rounded-3xl bg-container-low p-3">
									<Icon className="ml-1 size-5 shrink-0 text-muted-foreground" aria-hidden />
									<span className="min-w-0 flex-1">
										<span className="line-clamp-2 text-sm font-semibold">{i.title}</span>
										<span className="block text-xs text-muted-foreground">{i.deletedAt ? `Deleted from the repo ${day(i.deletedAt)}` : i.device && sizeOf(i.kind, i.device)}</span>
									</span>
									<span role="radiogroup" aria-label={i.title} className="flex shrink-0 gap-1">
										{([["send", CloudIcon, "Send"], ["leave", Device, "Keep"]] as const).map(([choice, Mark, label]) => (
											<button key={choice} type="button" role="radio" aria-checked={choices[i.key] === choice} data-testid={`only-${choice}`} onClick={() => choose([i], choice)} className={cn("lh-press flex size-14 flex-col items-center justify-center gap-0.5 rounded-2xl text-xs font-semibold", choices[i.key] === choice ? "bg-primary text-primary-foreground" : "bg-container-high text-muted-foreground hover:text-foreground")}>
												<Mark className="size-5" aria-hidden /> {label}
											</button>
										))}
									</span>
								</li>
							);
						})}
					</ul>
				</div>
			)}

			{step === "confirm" && review && counts && comparison && (
				<>
					<div className="grid grid-cols-3 gap-2.5" data-testid="sync-counts">
						<Count icon={CloudDownloadIcon} n={counts.arriving} label="come here" tone="text-review" />
						<Count icon={CloudUploadIcon} n={counts.sent} label="go to the repo" tone="text-primary" />
						<Count icon={ArchiveIcon} n={counts.backups} label="to Backups" tone="text-muted-foreground" />
					</div>
					{differs.length > 0 && (
						<ul className="flex flex-wrap justify-center gap-2">
							{differs.map((i, index) => {
								const side = mode === "repo" ? "repo" : choices[i.key];
								const Mark = side === "device" ? Device : CloudIcon;
								return (
									<li key={i.key}>
										<button type="button" disabled={mode === "repo" || busy} onClick={() => go("differs", index)} title={side === "device" ? "This device's version" : "The repo's version"} className="lh-press flex h-10 items-center gap-2 rounded-full bg-container-high px-4 text-sm font-semibold">
											<Mark className="size-4 text-primary" aria-label={side === "device" ? "This device's version of" : "The repo's version of"} /> {i.title}
										</button>
									</li>
								);
							})}
						</ul>
					)}
					<p className="flex items-center justify-center gap-1.5 text-sm"><ShieldCheckIcon className="size-4 text-success" aria-hidden /> {mode === "repo" ? "Nothing in the repo changes" : "Nothing is deleted from the repo"}</p>
					<Fold label="Details" testid="sync-details">
						<h3 className="font-semibold">On this device</h3>
						<ul className="mt-1.5 flex list-disc flex-col gap-1 pl-5 text-muted-foreground">{review.device.map((l) => <li key={l}>{l}</li>)}</ul>
						<h3 className="mt-4 font-semibold">In the repo</h3>
						<ul className="mt-1.5 flex list-disc flex-col gap-1 pl-5 text-muted-foreground">{review.repo.map((l) => <li key={l}>{l}</li>)}</ul>
					</Fold>
					<Button type="button" size="lg" data-testid="sync-run-setup" disabled={busy} onClick={() => void run()}>{busy ? "Working…" : review.button}</Button>
				</>
			)}

			{step === "done" && (
				<div className="flex flex-col items-stretch gap-5" data-testid="sync-done">
					<Title>You&apos;re in sync</Title>
					<p className="text-center text-sm text-muted-foreground">
						{(done?.last?.skipped ?? 0) > 0 ? `${done?.last?.skipped} files were in use and follow shortly.` : "It runs by itself from now on."}
					</p>
					<Button type="button" size="lg" data-testid="sync-finish" onClick={() => onDone(done)}>Finish</Button>
				</div>
			)}

			{(step === "start" || step === "differs" || step === "only" || step === "confirm") && (
				<div className="flex items-center justify-between gap-3">
					<Button type="button" variant="ghost" data-testid="sync-back" disabled={busy} onClick={back}>Back</Button>
					{step === "only" && <Button type="button" data-testid="sync-next" disabled={!ready} onClick={() => go("confirm")}>Next <ArrowRightIcon aria-hidden /></Button>}
					{step === "differs" && current && choices[current.key] && <Button type="button" data-testid="sync-next" onClick={() => (at + 1 < differs.length ? go("differs", at + 1) : go(afterDiffers()))}>Next <ArrowRightIcon aria-hidden /></Button>}
				</div>
			)}
		</div>
	);
}
