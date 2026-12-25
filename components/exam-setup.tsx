"use client";

import { useState, type ReactNode } from "react";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { ThinSelect, Toggle } from "@/components/settings/controls";
import { Segmented } from "@/components/ui/segmented";
import { ACTION } from "@/components/ui/styles";
import { GRADE_SCALES, GRADE_STEPS_MAX, SCALE_NAMES, scaleOf, scaleProblem, STANDARD_SCALES, type ExamSetup, type GradeScale, type GradeScaleId } from "@/src/core";

/** HOW AN EXAM IS TAKEN AND GRADED (docs/student-tools.md 1; core/exam-setup.ts): the rows of the setup page, and the grading scale,
 *  which the result page has too. One setup for every course. */

const FIELD = "h-11 min-w-0 rounded-xl border border-transparent bg-container px-3 text-base text-foreground outline-none focus:border-primary";

function Row({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
	return (
		<div className="flex min-w-0 items-center justify-between gap-4 rounded-md bg-container-low px-5 py-3.5">
			<div className="min-w-0"><p className="text-base font-semibold">{title}</p><p className="text-sm text-muted-foreground">{hint}</p></div>
			{children}
		</div>
	);
}

export function ExamRulesCard({ setup, onChange, time }: { setup: ExamSetup; onChange: (next: ExamSetup) => void; /** The field for the minutes, shown while there is a clock. */ time: ReactNode }) {
	const row = (key: "clock" | "pause" | "autoHandIn" | "counts", title: string, on: string, off: string) => (
		<Row title={title} hint={setup[key] ? on : off}><span data-testid={`exam-rule-${key}`}><Toggle checked={setup[key]} label={title} onChange={(v) => onChange({ ...setup, [key]: v })} /></span></Row>
	);
	return (
		<section data-testid="exam-setup">
			<h2 className="mb-2.5 px-1 text-base font-semibold">Setup</h2>
			<div className="grid grid-cols-1 gap-[3px] overflow-hidden rounded-[24px]">
				<div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-md bg-container-low px-5 py-3.5">
					<div className="min-w-0"><p className="text-base font-semibold">How to take it</p><p className="text-sm text-muted-foreground">{setup.oneByOne ? "Hand in each problem, and see its points and solution before the next" : "Hand it all in when you are done, then see the points"}</p></div>
					<Segmented label="How to take it" testid="exam-way" value={setup.oneByOne ? "one" : "whole"} onChange={(v) => onChange({ ...setup, oneByOne: v === "one" })} options={[{ value: "whole", label: "Whole exam" }, { value: "one", label: "One problem at a time" }]} className="max-[420px]:[&>button]:px-3" />
				</div>
				{row("clock", "Clock", setup.oneByOne ? "The time counts down while you work, and stops between problems" : "The time counts down while you work", "No time limit")}
				{setup.clock && <Row title="Time" hint="Suggested from the tasks you chose. Change it as you like">{time}</Row>}
				{setup.clock && row("pause", "Allow pauses", "The tasks are hidden while the clock is paused", "The clock runs until you hand in, as in a real exam")}
				{setup.clock && row("autoHandIn", "Hand in when the time is up", "It is handed in by itself", "You can go on, and see how far over time you were")}
				{row("counts", "Count toward your skills", "The result changes your skills, and what you miss comes back in reviews", "Only practice: your skills and reviews stay as they are")}
			</div>
		</section>
	);
}

/** The scale, and its limits to change. A change is kept once the whole scale makes sense. */
export function GradeScaleCard({ setup, onChange }: { setup: ExamSetup; onChange: (next: ExamSetup) => void }) {
	return (
		<section data-testid="exam-grading">
			<h2 className="mb-2.5 px-1 text-base font-semibold">Grades</h2>
			<div className="grid gap-4 rounded-[24px] bg-container-low p-5">
				<div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
					<p className="text-base font-semibold">Grading scale</p>
					<ThinSelect ariaLabel="Grading scale" testid="exam-scale" value={setup.scale} onChange={(id) => onChange({ ...setup, scale: id })} options={GRADE_SCALES.map((id) => ({ value: id, label: SCALE_NAMES[id] }))} />
				</div>
				{setup.scale === "percent"
					? <p className="text-sm text-muted-foreground">Points and percent, without a grade.</p>
					: <Limits key={setup.scale} id={setup.scale} setup={setup} onChange={onChange} />}
			</div>
		</section>
	);
}

interface Draft { steps: Array<{ name: string; from: string }>; below: string }
const draftOf = (setup: ExamSetup, id: GradeScaleId): Draft => { const s = scaleOf(setup, id)!; return { below: s.below, steps: s.steps.map((x) => ({ name: x.name, from: String(x.from) })) }; };

const parsed = (d: Draft): GradeScale => ({ below: d.below.trim(), steps: d.steps.map((s) => ({ name: s.name.trim(), from: s.from.trim() === "" ? NaN : Number(s.from.replace(",", ".")) })) });

function Limits({ id, setup, onChange }: { id: Exclude<GradeScaleId, "percent">; setup: ExamSetup; onChange: (next: ExamSetup) => void }) {
	const [draft, setDraft] = useState(() => draftOf(setup, id));
	const own = id === "own";
	const changed = setup.scales?.[id] !== undefined;
	const problem = scaleProblem(parsed(draft));
	const edit = (next: Draft) => {
		setDraft(next);
		const kept = parsed(next);
		if (scaleProblem(kept) === null) onChange({ ...setup, scales: { ...setup.scales, [id]: kept } });
	};
	const standard = () => {
		const { [id]: _was, ...rest } = setup.scales ?? {};
		const next: ExamSetup = { ...setup, scales: rest };
		onChange(next);
		setDraft(draftOf(next, id));
	};
	return (
		<div className="grid gap-3">
			<ul className={own ? "grid gap-2" : "grid grid-cols-2 gap-2 min-[560px]:grid-cols-3"}>
				{draft.steps.map((s, i) => {
					const set = (change: Partial<{ name: string; from: string }>) => edit({ ...draft, steps: draft.steps.map((x, k) => (k === i ? { ...x, ...change } : x)) });
					return (
						<li key={i} className="flex min-w-0 items-center gap-2">
							{own ? <input value={s.name} maxLength={24} aria-label={`Name of grade ${i + 1}`} onChange={(e) => set({ name: e.target.value })} className={`${FIELD} flex-1`} /> : <b className="w-9 shrink-0 text-base font-semibold min-[560px]:w-11">{s.name}</b>}
							<span className="hidden shrink-0 text-sm text-muted-foreground min-[560px]:inline">from</span>
							<input value={s.from} inputMode="decimal" data-testid={`exam-limit-${i}`} aria-label={`Percent for ${s.name || `grade ${i + 1}`}`} onFocus={(e) => e.target.select()} onChange={(e) => set({ from: e.target.value })} className={`${FIELD} w-16 shrink-0 text-center tabular-nums`} />
							<span className="text-sm text-muted-foreground">%</span>
							{own && <button type="button" aria-label={`Remove ${s.name || `grade ${i + 1}`}`} disabled={draft.steps.length === 1} onClick={() => edit({ ...draft, steps: draft.steps.filter((_, k) => k !== i) })} className="m3-icon-button lh-press grid shrink-0 place-items-center text-muted-foreground hover:bg-container-high disabled:opacity-45"><Trash2Icon className="size-5" aria-hidden /></button>}
						</li>
					);
				})}
			</ul>
			{own ? (
				<label className="flex items-center gap-2 text-sm text-muted-foreground">Anything lower is<input value={draft.below} maxLength={24} aria-label="Name of the lowest grade" onChange={(e) => edit({ ...draft, below: e.target.value })} className={`${FIELD} flex-1`} /></label>
			) : <p className="text-sm text-muted-foreground">Anything lower is {STANDARD_SCALES[id].below}.</p>}
			{problem && <p role="alert" data-testid="exam-scale-problem" className="text-sm text-error">{problem}. Not saved yet.</p>}
			<div className="flex flex-wrap gap-2">
				{own && draft.steps.length < GRADE_STEPS_MAX && <button type="button" onClick={() => edit({ ...draft, steps: [...draft.steps, { name: "", from: "" }] })} className={ACTION}><PlusIcon className="size-4" aria-hidden />Add a grade</button>}
				{(changed || problem) && <button type="button" data-testid="exam-scale-standard" onClick={standard} className={ACTION}>Back to the standard limits</button>}
			</div>
		</div>
	);
}
