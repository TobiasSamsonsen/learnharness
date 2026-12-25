"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { openChoices, reviewSetup, type CompareItem, type SetupChoice, type SetupComparison, type SetupMode, type SyncStatus } from "@/src/core";
import { notifySettingsSaved } from "@/components/settings-signal";
import { compareSync, runSetup, saveSyncRepo, saveSyncToken } from "@/components/settings/sync-client";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { Steps } from "@/components/ui/steps";
import { cn } from "@/lib/utils";
import { VersionPair, day, factLine } from "./versions.tsx";

/**
 * Setting up sync, one step at a time (owner, 2026-12-26): connect, compare,
 * choose, review, done. Nothing is changed on either side before the button
 * of the review step, and the server refuses to run on anything but the
 * versions compared here (src/server/sync/setup.ts).
 */

const FIELD = "h-11 w-full rounded-xl border border-transparent bg-container-high px-3 font-mono text-sm text-foreground outline-none placeholder:text-muted-foreground focus:border-primary";
const STEPS = ["Connect", "Compare", "Choose", "Review", "Done"] as const;
type Step = 1 | 2 | 3 | 4 | 5;

const countOf = (items: readonly CompareItem[]): string => {
	const courses = items.filter((i) => i.kind === "course").length;
	const chats = items.length - courses;
	return [courses > 0 && `${courses} ${courses === 1 ? "course" : "courses"}`, chats > 0 && `${chats} ${chats === 1 ? "session" : "sessions"}`].filter(Boolean).join(" and ") || "None";
};

export function Card({ children, className, testid }: { children: ReactNode; className?: string; testid?: string }) {
	return <section data-testid={testid} className={cn("flex flex-col gap-3 rounded-2xl bg-container-low p-4", className)}>{children}</section>;
}

function Group({ title, note, items, show }: { title: string; note: string; items: readonly CompareItem[]; show: (i: CompareItem) => string }) {
	return (
		<Card>
			<div className="flex items-baseline justify-between gap-3">
				<h3 className="text-base font-semibold">{title}</h3>
				<span className="shrink-0 text-sm text-muted-foreground tabular-nums">{countOf(items)}</span>
			</div>
			{items.length > 0 && (
				<>
					<p className="text-sm text-muted-foreground">{note}</p>
					<details open={items.length <= 6}>
						<summary className="cursor-pointer py-1 text-sm font-medium text-primary">Show them</summary>
						<ul className="mt-1 flex flex-col gap-1.5">
							{items.map((i) => (
								<li key={i.key} className="text-sm">
									<span className="font-medium">{i.title}</span> <span className="text-muted-foreground">{show(i)}</span>
								</li>
							))}
						</ul>
					</details>
				</>
			)}
		</Card>
	);
}

function Sentences({ title, lines }: { title: string; lines: readonly string[] }) {
	return (
		<Card>
			<h3 className="text-base font-semibold">{title}</h3>
			<ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm leading-relaxed">
				{lines.map((l) => <li key={l}>{l}</li>)}
			</ul>
		</Card>
	);
}

function ModeCard({ on, title, children, disabled, onPick, testid }: { on: boolean; title: string; children: ReactNode; disabled?: boolean; onPick: () => void; testid: string }) {
	return (
		<button
			type="button"
			role="radio"
			aria-checked={on}
			disabled={disabled}
			data-testid={testid}
			onClick={onPick}
			className={cn("lh-press flex flex-col gap-1 rounded-2xl border p-4 text-left disabled:opacity-45", on ? "border-primary bg-primary/10" : "border-border hover:bg-accent")}
		>
			<span className="text-base font-semibold">{title}</span>
			<span className="text-sm leading-relaxed text-muted-foreground">{children}</span>
		</button>
	);
}

export function SyncSetup({ savedRepo, sources, hasToken, onDone, onCancel }: {
	savedRepo: string;
	sources: boolean;
	hasToken: boolean;
	/** The setup has run: the page takes over with the new status. */
	onDone: (status: SyncStatus | null, open: "overview" | "backups") => void;
	/** Set when sync already works and this is a second look: leave without changing anything. */
	onCancel?: () => void;
}) {
	const [step, setStep] = useState<Step>(1);
	const [repo, setRepo] = useState(savedRepo);
	const [token, setToken] = useState("");
	const [tokenSaved, setTokenSaved] = useState(hasToken);
	const [comparison, setComparison] = useState<SetupComparison | null>(null);
	const [mode, setMode] = useState<SetupMode | null>(null);
	const [choices, setChoices] = useState<Record<string, SetupChoice>>({});
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [done, setDone] = useState<SyncStatus | null>(null);
	const top = useRef<HTMLDivElement>(null);
	// a new step starts at its top, also for a screen reader
	useEffect(() => {
		if (step > 1) {
			top.current?.focus({ preventScroll: true });
			top.current?.closest("main")?.scrollTo?.({ top: 0 });
		}
	}, [step]);

	async function compare(): Promise<void> {
		const r = await compareSync();
		if (!r.comparison) {
			setError(r.error ?? "Could not compare this device with the repo.");
			return;
		}
		setComparison(r.comparison);
		setMode(r.comparison.emptyRepo ? "combine" : null);
		setChoices({});
		setStep(2);
	}

	async function connect(): Promise<void> {
		setBusy(true);
		setError(null);
		try {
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
		} finally {
			setBusy(false);
		}
	}

	async function run(): Promise<void> {
		if (!comparison || !mode) return;
		setBusy(true);
		setError(null);
		try {
			const r = await runSetup(mode, choices, comparison.fingerprint);
			if (r.changed) {
				await compare();
				setError("Something changed on this device or in the repo while you were choosing, so nothing was done. Here is the new comparison.");
				return;
			}
			if (r.error) return setError(r.error);
			setDone(r.status);
			setStep(5);
		} finally {
			setBusy(false);
		}
	}

	const items = comparison?.items ?? [];
	const of = (state: CompareItem["state"]) => items.filter((i) => i.state === state);
	const only = of("device");
	const open = comparison ? openChoices(comparison, choices) : [];
	const choose = (keys: readonly string[], choice: SetupChoice) => setChoices((c) => ({ ...c, ...Object.fromEntries(keys.map((k) => [k, choice])) }));
	const review = comparison && mode ? reviewSetup(comparison, mode, choices) : null;
	const deletedNote = (i: CompareItem) => (i.deletedAt ? `Deleted from the repo ${day(i.deletedAt)}.` : "");

	return (
		<div ref={top} tabIndex={-1} className="flex flex-col gap-4 outline-none" data-testid={`sync-setup-${step}`}>
			<Steps steps={STEPS} active={step} label="Sync setup steps" testid="sync-steps" />

			{error && <p role="alert" data-testid="sync-setup-error" className="rounded-xl bg-error-container p-3 text-sm text-on-error-container">{error}</p>}

			{step === 1 && (
				<>
					<p className="text-sm leading-relaxed text-muted-foreground">
						Sync keeps your courses, sessions, sketches and knowledge graph the same on all your devices, through a private GitHub repo that only you can see. Connecting changes nothing yet.
					</p>
					<Card>
						<h3 className="text-base font-semibold">1. Your private repo</h3>
						<p className="text-sm text-muted-foreground">
							Already syncing another device? Use the same repo. Otherwise{" "}
							<a href="https://github.com/new" target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-foreground">create an empty one ↗</a>{" "}
							and set it to Private.
						</p>
						<input type="text" value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="you/learnharness-sync" aria-label="Sync repository" data-testid="sync-repo-input" disabled={busy} spellCheck={false} autoCapitalize="off" className={FIELD} />
					</Card>
					<Card>
						<h3 className="text-base font-semibold">2. A token for that repo</h3>
						<ol className="flex list-decimal flex-col gap-1 pl-5 text-sm leading-relaxed text-muted-foreground">
							<li><a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-foreground">Open GitHub&apos;s token page ↗</a></li>
							<li>Under Repository access, choose Only select repositories and pick this repo.</li>
							<li>Under Permissions, set Contents to Read and write.</li>
							<li>Generate the token, copy it and paste it here.</li>
						</ol>
						<input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder={tokenSaved ? "A token is saved. Paste a new one to replace it." : "Paste the token"} aria-label="GitHub token" data-testid="sync-token-input" disabled={busy} autoComplete="off" className={FIELD} />
					</Card>
					<Footer>
						{onCancel && <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>Cancel</Button>}
						<Button type="button" data-testid="sync-connect" disabled={busy || !repo.trim() || (!tokenSaved && !token.trim())} onClick={() => void connect()}>
							{busy ? "Checking and comparing…" : "Check and compare"}
						</Button>
					</Footer>
				</>
			)}

			{step === 2 && comparison && (
				<>
					<p className="text-sm leading-relaxed text-muted-foreground">
						{comparison.emptyRepo ? `${comparison.repo} is private and empty, so nothing there can be overwritten.` : `This is what this device and ${comparison.repo} hold now. Nothing has been changed.`}
					</p>
					<Group title="Different in the two places" note="You choose which version to use." items={of("differs")} show={(i) => (i.device && i.repo ? `Here: ${factLine(i.kind, i.device)}. Repo: ${factLine(i.kind, i.repo)}.` : "")} />
					<Group title="Only on this device" note="These are not in the repo." items={only} show={deletedNote} />
					<Group title="Only in the repo" note="These are not on this device yet." items={of("repo")} show={(i) => (i.repo ? factLine(i.kind, i.repo) : "")} />
					<Group title="The same in both" note="Nothing happens to these." items={of("same")} show={() => ""} />
					<Footer>
						<Button type="button" variant="ghost" onClick={() => setStep(1)}>Back</Button>
						<Button type="button" data-testid="sync-to-choose" onClick={() => setStep(3)}>Choose what to do</Button>
					</Footer>
				</>
			)}

			{step === 3 && comparison && (
				<>
					<div role="radiogroup" aria-label="How to start" className="grid gap-3 min-[700px]:grid-cols-2">
						<ModeCard on={mode === "repo"} disabled={comparison.emptyRepo} onPick={() => setMode("repo")} title="Use the repo's data here" testid="sync-mode-repo">
							{comparison.emptyRepo ? "The repo is empty, so there is nothing to use." : "This device ends up exactly like the repo. Nothing is sent. What is only on this device goes to Backups."}
						</ModeCard>
						<ModeCard on={mode === "combine"} onPick={() => setMode("combine")} title="Combine both" testid="sync-mode-combine">
							You decide about each difference. Nothing is deleted from the repo.
						</ModeCard>
					</div>

					{mode === "combine" && of("differs").map((i) => (
						<Card key={i.key} testid="sync-differs">
							<h3 className="text-base font-semibold">{i.title}</h3>
							<p className="text-sm text-muted-foreground">
								{i.recommended ? "The recommended version holds more. " : "Neither version clearly holds more. "}The other one goes to Backups.
							</p>
							<VersionPair kind={i.kind} title={i.title} device={i.device} repo={i.repo} recommended={i.recommended} value={choices[i.key] === "device" ? "device" : choices[i.key] === "repo" ? "repo" : null} onChange={(side) => choose([i.key], side)} />
						</Card>
					))}

					{mode === "combine" && only.length > 0 && (
						<Card testid="sync-only-here">
							<h3 className="text-base font-semibold">Only on this device</h3>
							<p className="text-sm text-muted-foreground">Send them to the repo and your other devices, or leave them out so they stay here only.</p>
							{only.length > 1 && (
								<div className="flex flex-wrap gap-2">
									<Button type="button" size="sm" variant="outline" data-testid="sync-send-all" onClick={() => choose(only.map((i) => i.key), "send")}>Send all {only.length}</Button>
									<Button type="button" size="sm" variant="outline" onClick={() => choose(only.map((i) => i.key), "leave")}>Leave all out</Button>
								</div>
							)}
							<ul className="flex flex-col divide-y divide-border/50">
								{only.map((i) => (
									<li key={i.key} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
										<span className="min-w-0 flex-1 basis-48 text-sm">
											<span className="font-medium">{i.title}</span>
											<span className="block text-muted-foreground">{[i.device && factLine(i.kind, i.device), deletedNote(i)].filter(Boolean).join(". ")}</span>
										</span>
										<Segmented label={`What to do with ${i.title}`} value={(choices[i.key] ?? "") as string} onChange={(v) => choose([i.key], v as SetupChoice)} options={[{ value: "send", label: "Send to repo" }, { value: "leave", label: "Leave out" }]} />
									</li>
								))}
							</ul>
						</Card>
					)}

					<Footer note={mode === "combine" && open.length > 0 ? `${open.length} left to choose` : undefined}>
						<Button type="button" variant="ghost" onClick={() => setStep(2)}>Back</Button>
						<Button type="button" data-testid="sync-to-review" disabled={!mode || (mode === "combine" && open.length > 0)} onClick={() => setStep(4)}>Review</Button>
					</Footer>
				</>
			)}

			{step === 4 && review && (
				<>
					<p className="text-sm leading-relaxed text-muted-foreground">Nothing has been changed yet. This is what happens when you press the button.</p>
					<Sentences title="On this device" lines={review.device} />
					<Sentences title="In the repo" lines={review.repo} />
					<Footer>
						<Button type="button" variant="ghost" disabled={busy} onClick={() => setStep(3)}>Back</Button>
						<Button type="button" data-testid="sync-run-setup" disabled={busy} onClick={() => void run()}>{busy ? "Working…" : review.button}</Button>
					</Footer>
				</>
			)}

			{step === 5 && (
				<>
					<Card testid="sync-done">
						<h3 className="text-base font-semibold">This device is connected</h3>
						<p className="text-sm leading-relaxed text-muted-foreground">
							{[
								done?.last && `${done.last.pulled} files received, ${done.last.pushed} sent, ${done.last.merged} combined, ${done.last.deleted} removed from this device.`,
								(done?.last?.skipped ?? 0) > 0 && `${done?.last?.skipped} were in use or still being made and sync a little later.`,
								"From now on it syncs by itself. If a sync would remove something important, it asks you first.",
							].filter(Boolean).join(" ")}
						</p>
					</Card>
					<Footer>
						<Button type="button" variant="ghost" onClick={() => onDone(done, "backups")}>See Backups</Button>
						<Button type="button" data-testid="sync-finish" onClick={() => onDone(done, "overview")}>Finish</Button>
					</Footer>
				</>
			)}
		</div>
	);
}

function Footer({ children, note }: { children: ReactNode; note?: string }) {
	return (
		<div className="sticky bottom-0 -mx-1 flex flex-wrap items-center justify-end gap-2 bg-background px-1 py-3">
			{note && <span role="status" className="mr-auto text-sm text-muted-foreground">{note}</span>}
			{children}
		</div>
	);
}
