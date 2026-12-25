"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ChevronRightIcon, FileTextIcon, PlusIcon, SparklesIcon, Trash2Icon } from "lucide-react";
import { minutesLabel, solutionFor, type PaperList, type PaperRow } from "@/src/core";
import { plural } from "@/components/day-rows";
import { useServerEvent } from "@/components/server-events";
import { paperHref } from "@/components/study-start";
import { ACTION, ACTION_PRIMARY } from "@/components/ui/styles";
import { cn } from "@/lib/utils";

const FIELD = "h-11 min-w-0 rounded-xl border border-transparent bg-container px-3 text-sm text-foreground outline-none focus:border-primary";

function rowLine(p: PaperRow): string {
	if (p.status === "reading") return p.made ? "Being made" : "Being read into tasks";
	if (p.status === "failed") return `Could not be ${p.made ? "made" : "read"}: ${p.error ?? "unknown reason"}`;
	return [
		p.made ? "Made by the AI" : null, plural(p.tasks, "task"), p.kind === "exam" ? minutesLabel(p.minutes) : null,
		p.running ? "in progress" : p.taken === 0 ? "not taken" : p.taken < p.tasks ? `${p.taken} of ${p.tasks} done` : null,
		p.best ? `best ${p.best.percent}%` : null,
	].filter(Boolean).join(" · ");
}

/** The course's old exams and exercise sheets (docs/student-tools.md 1): the tab on the course page. */
export function ExamList({ courseId, onMaterials }: { courseId: string; onMaterials: () => void }) {
	const [list, setList] = useState<PaperList | null>(null);
	const [adding, setAdding] = useState(false);
	const [making, setMaking] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [removing, setRemoving] = useState<string | null>(null);
	const url = `/api/courses/${encodeURIComponent(courseId)}/papers`;
	const reload = useCallback(async () => {
		const res = await fetch(url, { cache: "no-store" }).catch(() => null);
		if (res?.ok) setList((await res.json()) as PaperList);
	}, [url]);
	useEffect(() => void reload(), [reload]);
	useServerEvent("courses-changed", () => void reload());
	const send = async (body: object, otherwise: string): Promise<boolean> => {
		setError(null);
		const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
		if (!res?.ok) setError(((await res?.json().catch(() => null)) as { error?: string } | null)?.error ?? otherwise);
		void reload();
		return res?.ok === true;
	};
	const add = async (materialId: string, solutionId?: string) => { if (await send({ materialId, ...(solutionId ? { solutionId } : {}) }, "The paper could not be added")) setAdding(false); };
	const make = async (basedOn: string[]) => { if (await send({ basedOn }, "The exam could not be made")) setMaking(false); };
	if (!list) return <div aria-busy="true" className="h-40" />;
	return (
		<div className="space-y-7" data-testid="course-papers-tab">
			<section>
				<div className="mb-2.5 flex flex-wrap items-center justify-between gap-3">
					<h2 className="text-base font-semibold">Old exams and exercise sheets</h2>
					<div className="flex flex-wrap gap-2">
						{list.papers.length + list.found.length > 0 && !making && <button type="button" data-testid="exam-make" onClick={() => { setAdding(false); setMaking(true); }} className={ACTION}><SparklesIcon className="size-4" aria-hidden />Make a new exam</button>}
						{list.sources.length > 0 && !adding && <button type="button" data-testid="paper-add" onClick={() => { setMaking(false); setAdding(true); }} className={ACTION}><PlusIcon className="size-4" aria-hidden />Add one</button>}
					</div>
				</div>
				{making && <MakeExam exams={list.papers.filter((p) => p.model)} onMake={make} onCancel={() => setMaking(false)} />}
				{adding && <AddPaper list={list} onAdd={add} onCancel={() => setAdding(false)} />}
				{error && <p role="alert" className="mb-2 text-sm text-error">{error}</p>}
				{list.papers.length === 0 ? !adding && (
					<div className="grid gap-3 rounded-[24px] bg-container-low p-5">
						<p className="text-base text-muted-foreground">Take an old exam on a clock, without help, and get points for each task. Or practice one task from it with the tutor.</p>
						{list.sources.length === 0 && <div><button type="button" onClick={onMaterials} className={ACTION_PRIMARY}>Upload an exam under Materials</button></div>}
					</div>
				) : (
					<ul className="grid grid-cols-1 gap-[3px] overflow-hidden rounded-[24px]">
						{list.papers.map((p) => (
							<li key={p.id} className="flex min-w-0 items-center rounded-md bg-container-low pr-2">
								<Link href={paperHref(courseId, p.id)} data-testid="paper-row" className="flex min-h-18 min-w-0 flex-1 items-center gap-4 px-5 py-3">
									<FileTextIcon className={cn("size-5 shrink-0", p.status === "failed" ? "text-error" : "text-primary")} aria-hidden />
									<span className="min-w-0 flex-1"><span className="block truncate text-[17px] font-semibold">{p.title}</span><span className="block text-sm text-muted-foreground">{rowLine(p)}</span></span>
									<ChevronRightIcon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
								</Link>
								{removing === p.id
									? <button type="button" onBlur={() => setRemoving(null)} onClick={() => void fetch(`${url}/${p.id}`, { method: "DELETE" }).then(() => { setRemoving(null); void reload(); })} autoFocus className={cn(ACTION, "bg-error-container text-on-error-container hover:bg-error-container")}>Remove</button>
									: <button type="button" aria-label={`Remove ${p.title}`} title="Remove" onClick={() => setRemoving(p.id)} className="m3-icon-button lh-press grid shrink-0 place-items-center text-muted-foreground hover:bg-container-high"><Trash2Icon className="size-5" aria-hidden /></button>}
							</li>
						))}
					</ul>
				)}
			</section>
			{list.found.length > 0 && (
				<section data-testid="papers-found">
					<h2 className="mb-2.5 text-base font-semibold">Found in your sources</h2>
					<ul className="grid grid-cols-1 gap-[3px] overflow-hidden rounded-[24px]">
						{list.found.map((f) => (
							<li key={f.id} className="flex min-w-0 items-center gap-4 rounded-md bg-container-low py-3 pr-3 pl-5">
								<span className="min-w-0 flex-1"><span className="block truncate text-[16px] font-semibold">{f.name}</span><span className="block truncate text-sm text-muted-foreground">{f.solutionName ? `With ${f.solutionName}` : "No solution found: the AI writes one when it is needed"}</span></span>
								<button type="button" data-testid="paper-prepare" onClick={() => void add(f.id, f.solutionId)} className={ACTION}>Use</button>
							</li>
						))}
					</ul>
				</section>
			)}
		</div>
	);
}

/** A new exam after the old ones: all of them, or those that still fit the course. */
function MakeExam({ exams, onMake, onCancel }: { exams: PaperRow[]; onMake: (basedOn: string[]) => Promise<void>; onCancel: () => void }) {
	const [without, setWithout] = useState<ReadonlySet<string>>(new Set());
	const [busy, setBusy] = useState(false);
	const chosen = exams.filter((e) => !without.has(e.id));
	return (
		<form data-testid="exam-make-form" className="mb-3 grid gap-4 rounded-[24px] bg-container-low p-5" onSubmit={(e) => { e.preventDefault(); setBusy(true); void onMake(chosen.map((x) => x.id)).finally(() => setBusy(false)); }}>
			{exams.length === 0 ? <p className="text-base text-muted-foreground">Add at least one old exam first. The new one gets its length, topics and style from it.</p> : (
				<>
					<p className="text-base text-muted-foreground">The AI writes an exam like these, with new problems, and every task is solved once more to check it. It can take several minutes and uses quite a lot of your AI usage.</p>
					<fieldset className="grid gap-1">
						<legend className="mb-1 text-base font-semibold">Based on</legend>
						{exams.map((e) => (
							<label key={e.id} className="flex min-h-11 cursor-pointer items-center gap-3">
								<input type="checkbox" checked={!without.has(e.id)} onChange={() => setWithout((old) => { const next = new Set(old); if (!next.delete(e.id)) next.add(e.id); return next; })} className="size-5 shrink-0 accent-primary" />
								<span className="min-w-0"><span className="block truncate text-[16px]">{e.title}</span><span className="block text-sm text-muted-foreground">{plural(e.tasks, "task")}, {minutesLabel(e.minutes)}</span></span>
							</label>
						))}
					</fieldset>
				</>
			)}
			<div className="flex gap-2">{exams.length > 0 && <button type="submit" data-testid="exam-make-start" disabled={busy || chosen.length === 0} className={ACTION_PRIMARY}>Make the exam</button>}<button type="button" onClick={onCancel} className={ACTION}>Cancel</button></div>
		</form>
	);
}

function AddPaper({ list, onAdd, onCancel }: { list: PaperList; onAdd: (materialId: string, solutionId?: string) => Promise<void>; onCancel: () => void }) {
	const [paper, setPaper] = useState(list.found[0]?.id ?? list.sources[0]!.id);
	const guess = (id: string) => { const s = list.sources.find((x) => x.id === id); return (s && solutionFor(s, list.sources)?.id) ?? ""; };
	const [solution, setSolution] = useState(() => guess(paper));
	return (
		<form className="mb-3 grid gap-3 rounded-[24px] bg-container-low p-5" onSubmit={(e) => { e.preventDefault(); void onAdd(paper, solution || undefined); }}>
			<div className="grid gap-3 min-[560px]:grid-cols-2">
				<label className="grid gap-1 text-sm text-muted-foreground">The paper<select value={paper} onChange={(e) => { setPaper(e.target.value); setSolution(guess(e.target.value)); }} className={FIELD}>{list.sources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
				<label className="grid gap-1 text-sm text-muted-foreground">Its solution<select value={solution} onChange={(e) => setSolution(e.target.value)} className={FIELD}><option value="">None: the AI writes one</option>{list.sources.filter((s) => s.id !== paper).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
			</div>
			<div className="flex gap-2"><button type="submit" className={ACTION_PRIMARY}>Add</button><button type="button" onClick={onCancel} className={ACTION}>Cancel</button></div>
		</form>
	);
}
