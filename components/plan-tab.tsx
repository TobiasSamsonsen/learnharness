"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CalendarClockIcon, CheckIcon, DownloadIcon, FlagIcon, PlusIcon, RefreshCwIcon, Trash2Icon } from "lucide-react";
import { addDays, clockMinutes, DEFAULT_STUDY, examDateLabel, hasStudyDays, minutesLabel, shorterLength, WEEKDAY_SHORT, type CourseDeadline, type CalendarView, type CourseFit, type StudyPlanView, type StudySettings } from "@/src/core";
import { plural } from "@/components/day-rows";
import { reminderState, setReminders, type ReminderState } from "@/components/study-reminder";
import { useServerEvent } from "@/components/server-events";
import { Toggle } from "@/components/settings/controls";
import { ACTION, ACTION_MD, ACTION_PRIMARY } from "@/components/ui/styles";
import { cn } from "@/lib/utils";

/**
 * PLAN on the Schedule page (docs/student-tools.md 3): when the learner studies, whether every course fits before its exam, the
 * dates on the way there and the calendars to plan around. Everything here is a wish or a date; what to do each day is worked out
 * from them again every time.
 */

type Plan = StudyPlanView & { calendars: CalendarView[] };

const CARD = "rounded-[24px] bg-container-low p-5";
const FIELD = "h-11 min-w-0 rounded-xl border border-transparent bg-container px-3 text-sm text-foreground outline-none placeholder:text-muted-foreground focus:border-primary";
const LENGTHS = [0, 15, 30, 45, 60, 90, 120, 150, 180, 240, 300, 360, 420, 480];
const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const PRESETS: ReadonlyArray<{ label: string; minutes: number[] }> = [
	{ label: "1 h on weekdays", minutes: [60, 60, 60, 60, 60, 0, 0] },
	{ label: "2 h on weekdays", minutes: [120, 120, 120, 120, 120, 0, 0] },
	{ label: "45 min every day", minutes: [45, 45, 45, 45, 45, 45, 45] },
];

/** A shorter length for the narrow day cells. */
const cell = (m: number) => (m === 0 ? "Off" : m < 60 ? `${m} m` : m % 60 === 0 ? `${m / 60} h` : `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`);

async function send(url: string, method: string, body?: unknown): Promise<string | null> {
	try {
		const res = await fetch(url, { method, ...(body !== undefined ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
		if (res.ok) return null;
		return ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "That did not work";
	} catch {
		return "The app did not answer. Try again";
	}
}

function Heading({ title, children }: { title: string; children?: React.ReactNode }) {
	return <div className="mb-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-1"><h2 className="text-base font-semibold">{title}</h2>{children}</div>;
}

// ─── study days ─────────────────────────────────────────────────────────────

function StudyDays({ settings, onSave }: { settings: StudySettings; onSave: (next: StudySettings) => void }) {
	const total = settings.minutes.reduce((a, b) => a + b, 0);
	const hours = (key: "from" | "to", value: string) => {
		const next = { ...settings, [key]: value };
		if (/^\d\d:\d\d$/.test(value) && clockMinutes(next.to) - clockMinutes(next.from) >= 30) onSave(next);
	};
	return (
		<section data-testid="plan-days">
			<Heading title="Study days"><p className="text-sm text-muted-foreground">{total > 0 ? `${minutesLabel(total)} a week` : "Choose how long, for each day"}</p></Heading>
			<div className={cn(CARD, "grid gap-4")}>
				<div className="grid grid-cols-4 gap-2 min-[560px]:grid-cols-7">
					{settings.minutes.map((m, i) => (
						<label key={i} className={cn("relative grid h-16 min-w-0 content-center justify-items-center rounded-2xl focus-within:ring-2 focus-within:ring-primary", m > 0 ? "bg-primary-container text-on-primary-container" : "bg-container text-muted-foreground")}>
							<span className="text-xs font-semibold">{WEEKDAY_SHORT[i]}</span>
							<span aria-hidden className="text-[17px] leading-tight font-bold tabular-nums">{cell(m)}</span>
							<select aria-label={DAY_NAMES[i]} data-testid={`plan-day-${i}`} value={m} onChange={(e) => onSave({ ...settings, minutes: settings.minutes.map((x, k) => (k === i ? Number(e.target.value) : x)) })} className="absolute inset-0 cursor-pointer appearance-none rounded-2xl bg-container text-sm opacity-0">
								{[...new Set([...LENGTHS, m])].sort((a, b) => a - b).map((x) => <option key={x} value={x}>{x === 0 ? "Day off" : minutesLabel(x)}</option>)}
							</select>
						</label>
					))}
				</div>
				{total === 0 && <div className="flex flex-wrap gap-2">{PRESETS.map((p) => <button key={p.label} type="button" onClick={() => onSave({ ...settings, minutes: p.minutes })} className={ACTION}>{p.label}</button>)}</div>}
				<div className="flex flex-wrap items-center gap-2 text-[15px]">
					<span>Between</span>
					<input type="time" aria-label="Earliest" data-testid="plan-from" defaultValue={settings.from} key={`f${settings.from}`} onBlur={(e) => hours("from", e.target.value)} className={cn(FIELD, "w-28")} />
					<span>and</span>
					<input type="time" aria-label="Latest" data-testid="plan-to" defaultValue={settings.to} key={`t${settings.to}`} onBlur={(e) => hours("to", e.target.value)} className={cn(FIELD, "w-28")} />
				</div>
				<p className="text-sm text-muted-foreground">One day can differ from the others: pick it under This week and change its time.</p>
			</div>
		</section>
	);
}

// ─── does it fit ────────────────────────────────────────────────────────────

const FIT: Record<CourseFit["status"], { label: string; className: string }> = {
	done: { label: "All learned", className: "bg-success-container text-on-success-container" },
	fits: { label: "Fits", className: "bg-success-container text-on-success-container" },
	tight: { label: "Tight", className: "bg-review-container text-on-review-container" },
	short: { label: "Too little time", className: "bg-error-container text-on-error-container" },
};

/** What the plan says about one course. Pure. */
export function fitLine(f: CourseFit): string {
	const exam = f.examDate ? `Exam ${examDateLabel(f.examDate)}. ` : "";
	if (f.status === "short") {
		const parts = [
			f.missingLessons ? `${plural(f.missingLessons, "lesson")} (${minutesLabel(f.missingMinutes ?? 0)}) do${f.missingLessons === 1 ? "es" : ""} not fit` : null,
			...(f.shortWork ?? []).map((w) => `${w.title} lacks ${minutesLabel(w.minutes)}`),
		].filter(Boolean);
		return `${exam}${parts.join(", ")}.`;
	}
	if (f.status === "done") return `${exam}Reviews and mixed problems from here.`;
	const last = f.finishDate ? `Last new lesson ${examDateLabel(f.finishDate)}.` : f.examDate ? "" : "No exam date, so it fills the time the others leave.";
	return `${exam}${last}${f.status === "tight" ? " That is inside the last week, which is better kept for repetition." : ""}`;
}

/** "60 min lessons in Kyb Intro and Matte 1, 25 min lessons in ADE": the next shorter length for each course. Pure. */
export function shorterLabel(courses: ReadonlyArray<{ title: string; lessonMinutes: number }>): string {
	const byLength = new Map<number, string[]>();
	for (const c of courses) {
		const next = shorterLength(c.lessonMinutes);
		if (next !== undefined) byLength.set(next, [...(byLength.get(next) ?? []), c.title]);
	}
	return [...byLength].map(([minutes, titles]) => `${minutes} min lessons in ${titles.length > 1 ? `${titles.slice(0, -1).join(", ")} and ${titles.at(-1)}` : titles[0]}`).join(", ");
}

function Fit({ plan, onSave, reload }: { plan: Plan; onSave: (next: StudySettings) => void; reload: () => void }) {
	const { fit, catchUp, settings } = plan;
	const [busy, setBusy] = useState(false);
	if (!fit || !settings) return null;
	const longer = plan.courses.filter((c) => catchUp?.courseIds.includes(c.id) && shorterLength(c.lessonMinutes) !== undefined);
	return (
		<section data-testid="plan-fit">
			<Heading title="Does it fit?" />
			{catchUp && (
				<div data-testid="plan-catch-up" className="mb-3 grid grid-cols-[minmax(0,1fr)] gap-3 rounded-[24px] bg-review-container p-5 text-on-review-container">
					<p className="text-base font-semibold">Catching up</p>
					<p className="text-[15px] leading-snug">
						{catchUp.extraMinutes !== undefined ? `${minutesLabel(catchUp.extraMinutes)} more on each study day would make everything fit.` : "More time on your study days alone does not make it fit: the calendar or the days are full."}
						{catchUp.shorterFits ? " Shorter lessons would do it too." : longer.length > 0 && catchUp.extraMinutes === undefined ? " Shorter lessons help, but not all the way. Lower the weight of skills the exam rarely asks for, or add a study day." : ""}
					</p>
					<div className="flex flex-wrap gap-2">
						{catchUp.extraMinutes !== undefined && (
							<button type="button" data-testid="plan-add-time" className={ACTION_PRIMARY} onClick={() => onSave({ ...settings, minutes: settings.minutes.map((m) => (m > 0 ? Math.min(720, m + catchUp.extraMinutes!) : 0)) })}>Add {minutesLabel(catchUp.extraMinutes)} a day</button>
						)}
						{longer.length > 0 && (
							<button type="button" data-testid="plan-shorter" disabled={busy} className={cn(ACTION, "h-auto min-h-9 max-w-full py-2 text-left whitespace-normal")} onClick={async () => {
								setBusy(true);
								await Promise.all(longer.map((c) => send(`/api/courses/${c.id}`, "PATCH", { lessonMinutes: shorterLength(c.lessonMinutes)! })));
								setBusy(false);
								reload();
							}}>{shorterLabel(longer)}</button>
						)}
					</div>
				</div>
			)}
			<ul className="grid gap-[3px] overflow-hidden rounded-[24px]">
				{fit.map((f) => (
					<li key={f.courseId} data-testid={`plan-fit-${f.courseId}`} data-status={f.status} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 rounded-md bg-container-low px-5 py-4">
						<div className="min-w-48 flex-1">
							<Link href={`/course/${f.courseId}`} className="text-[17px] font-semibold hover:text-primary">{f.title}</Link>
							<p className="text-sm text-muted-foreground">{fitLine(f)}</p>
						</div>
						<span className={cn("shrink-0 rounded-full px-3 py-1 text-xs font-semibold", FIT[f.status].className)}>{FIT[f.status].label}</span>
					</li>
				))}
			</ul>
			<p className="mt-2 px-1 text-sm text-muted-foreground">
				Counted with {`${minutesLabel(plan.basis.lessonMinutes)} a lesson${plan.basis.lessonMeasured ? `, which is what ${plan.basis.lessonLength === 0 ? "your lessons" : `your ${plan.basis.lessonLength} min lessons`} really take` : " until your own lessons say otherwise"}`}. A missed day spreads over the days that are left.
			</p>
		</section>
	);
}

// ─── the weeks ──────────────────────────────────────────────────────────────

const WEEKS_SHOWN = 6;

function Weeks({ plan }: { plan: Plan }) {
	const [all, setAll] = useState(false);
	const weeks = plan.weeks ?? [];
	if (weeks.length === 0) return null;
	const most = Math.max(1, ...weeks.map((w) => w.minutes));
	const title = new Map(plan.courses.map((c) => [c.id, c.title]));
	const short = (d: string) => examDateLabel(d).replace(/ \d{4}$/, "");
	return (
		<section data-testid="plan-weeks">
			<Heading title="Week by week" />
			<ol className="grid gap-[3px] overflow-hidden rounded-[24px]">
				{(all ? weeks : weeks.slice(0, WEEKS_SHOWN)).map((w, i) => (
					<li key={w.start} className="grid gap-2 rounded-md bg-container-low px-5 py-3.5">
						<div className="flex items-baseline justify-between gap-4">
							<p className="text-[15px] font-semibold">{i === 0 ? "This week" : `${short(w.start)} – ${short(addDays(w.start, 6))}`}</p>
							<p className="text-sm text-muted-foreground tabular-nums">{minutesLabel(w.minutes)}{i === 0 ? " left" : ""}</p>
						</div>
						<div aria-hidden className="h-1.5 overflow-hidden rounded-full bg-container-highest"><div className="h-full rounded-full bg-primary" style={{ width: `${(w.minutes / most) * 100}%` }} /></div>
						{w.byCourse.length > 0 && <p className="text-sm text-muted-foreground">{[...w.byCourse].sort((a, b) => b.minutes - a.minutes).map((c) => `${title.get(c.courseId)} ${minutesLabel(c.minutes)}`).join(" · ")}</p>}
						{[...w.exams.map((e) => ({ ...e, exam: true })), ...w.deadlines.map((d) => ({ ...d, exam: false }))].map((d) => (
							<p key={`${d.courseId}${d.title}${d.date}`} className="flex items-center gap-2 text-sm font-semibold [&_svg]:size-4 [&_svg]:text-primary">{d.exam ? <FlagIcon aria-hidden /> : <CalendarClockIcon aria-hidden />}{d.exam ? `${d.title} exam` : `${d.title}, ${title.get(d.courseId)}`}, {short(d.date)}</p>
						))}
					</li>
				))}
			</ol>
			{weeks.length > WEEKS_SHOWN && <button type="button" onClick={() => setAll(!all)} className={cn(ACTION, "mt-3")}>{all ? "Show fewer" : `Show all ${weeks.length} weeks`}</button>}
		</section>
	);
}

// ─── dates ──────────────────────────────────────────────────────────────────

function AddDate({ plan, onDone }: { plan: Plan; onDone: () => void }) {
	const [courseId, setCourseId] = useState(plan.courses[0]?.id ?? "");
	const [kind, setKind] = useState<"exam" | "test" | "work">("work");
	const [title, setTitle] = useState("");
	const [date, setDate] = useState("");
	const [hours, setHours] = useState("3");
	const [skills, setSkills] = useState<ReadonlySet<string>>(new Set());
	const [error, setError] = useState<string | null>(null);
	const course = plan.courses.find((c) => c.id === courseId);
	const save = async () => {
		if (!course) return;
		const failed = kind === "exam"
			? await send(`/api/courses/${course.id}`, "PATCH", { examDate: date })
			: await send(`/api/courses/${course.id}`, "PATCH", { deadlines: [...course.deadlines, {
				id: `d_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, title: title.trim(), date,
				...(kind === "test" && skills.size > 0 ? { skillIds: [...skills] } : {}),
				...(kind === "work" && Number(hours.replace(",", ".")) > 0 ? { minutes: Math.round(Number(hours.replace(",", ".")) * 60) } : {}),
			} satisfies CourseDeadline] });
		if (failed) setError(failed); else onDone();
	};
	return (
		<form data-testid="plan-date-form" onSubmit={(e) => { e.preventDefault(); void save(); }} className={cn(CARD, "mb-3 grid gap-3")}>
			<div className="grid gap-3 min-[560px]:grid-cols-2">
				<label className="grid gap-1 text-sm text-muted-foreground">Course<select value={courseId} onChange={(e) => { setCourseId(e.target.value); setSkills(new Set()); }} data-testid="plan-date-course" className={FIELD}>{plan.courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}</select></label>
				<label className="grid gap-1 text-sm text-muted-foreground">What it is<select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} data-testid="plan-date-kind" className={FIELD}><option value="work">Something to hand in</option><option value="test">A test or midterm</option><option value="exam">The final exam</option></select></label>
				{kind !== "exam" && <label className="grid gap-1 text-sm text-muted-foreground">Name<input required value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder={kind === "work" ? "Exercise 4" : "Midterm"} data-testid="plan-date-title" className={FIELD} /></label>}
				<label className="grid gap-1 text-sm text-muted-foreground">Date<input required type="date" min={plan.today} value={date} onChange={(e) => setDate(e.target.value)} data-testid="plan-date-day" className={FIELD} /></label>
				{kind === "work" && <label className="grid gap-1 text-sm text-muted-foreground">Hours of work<input value={hours} inputMode="decimal" onChange={(e) => setHours(e.target.value)} data-testid="plan-date-hours" className={FIELD} /></label>}
			</div>
			{kind === "test" && course && (
				<fieldset className="grid gap-2">
					<legend className="mb-1 text-sm text-muted-foreground">What it covers. These lessons, and what they build on, come first.</legend>
					<div className="grid max-h-60 gap-0.5 overflow-y-auto rounded-2xl bg-container p-2">
						{course.skills.map((s) => (
							<label key={s.id} className="lh-touch flex cursor-pointer items-center gap-3 rounded-xl px-2 text-[15px] hover:bg-container-high">
								<input type="checkbox" checked={skills.has(s.id)} onChange={() => setSkills((old) => { const next = new Set(old); if (!next.delete(s.id)) next.add(s.id); return next; })} className="size-4 accent-primary" />
								{s.name}
							</label>
						))}
					</div>
				</fieldset>
			)}
			{error && <p role="alert" className="text-sm text-error">{error}</p>}
			<div className="flex gap-2"><button type="submit" data-testid="plan-date-save" className={ACTION_PRIMARY}>Save</button><button type="button" onClick={onDone} className={ACTION}>Cancel</button></div>
		</form>
	);
}

function Dates({ plan, reload }: { plan: Plan; reload: () => void }) {
	const [adding, setAdding] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const change = async (courseId: string, deadlines: CourseDeadline[]) => { setError(await send(`/api/courses/${courseId}`, "PATCH", { deadlines })); reload(); };
	const rows = plan.courses.flatMap((c) => [
		...(c.examDate && c.examDate >= plan.today ? [{ key: `e-${c.id}`, date: c.examDate, node: { icon: <FlagIcon aria-hidden />, title: `${c.title} exam`, sub: "", c, d: null as CourseDeadline | null } }] : []),
		...c.deadlines.filter((d) => d.date >= plan.today || !d.done).map((d) => ({ key: d.id, date: d.date, node: { icon: <CalendarClockIcon aria-hidden />, title: d.title, sub: [c.title, d.skillIds ? plural(d.skillIds.length, "skill") : null, d.minutes ? `${minutesLabel(d.minutes)} of work` : null].filter(Boolean).join(" · "), c, d } })),
	]).sort((a, b) => a.date.localeCompare(b.date));
	return (
		<section data-testid="plan-dates">
			<Heading title="Exams and deadlines">{!adding && <button type="button" data-testid="plan-add-date" onClick={() => setAdding(true)} className={ACTION}><PlusIcon className="size-4" aria-hidden />Add a date</button>}</Heading>
			{adding && <AddDate plan={plan} onDone={() => { setAdding(false); reload(); }} />}
			{error && <p role="alert" className="mb-2 px-1 text-sm text-error">{error}</p>}
			{rows.length === 0 ? !adding && <p className={cn(CARD, "text-base text-muted-foreground")}>No dates yet. With exams and hand-ins here, the plan knows what to put first.</p> : (
				<ul className="grid grid-cols-1 gap-[3px] overflow-hidden rounded-[24px]">
					{rows.map(({ key, date, node: { icon, title, sub, c, d } }) => (
						<li key={key} className="flex min-h-16 min-w-0 items-center gap-3 rounded-md bg-container-low py-2 pr-2 pl-5 sm:gap-4 [&_svg]:size-5">
							<span className={cn("shrink-0", d?.done ? "text-muted-foreground" : "text-primary")}>{icon}</span>
							<div className="min-w-0 flex-1">
								<p className={cn("truncate text-[16px] font-semibold", d?.done && "text-muted-foreground line-through")}>{title}</p>
								<p className="truncate text-sm text-muted-foreground">{[examDateLabel(date), !d?.done && date < plan.today ? "overdue" : null, sub].filter(Boolean).join(" · ")}</p>
							</div>
							{d ? (
								<>
									<button type="button" aria-label={d.done ? `${d.title}: not done` : `${d.title}: done`} aria-pressed={d.done === true} title={d.done ? "Not done after all" : "Done"} onClick={() => void change(c.id, c.deadlines.map((x) => { if (x.id !== d.id) return x; const { done, ...rest } = x; return done ? rest : { ...rest, done: true as const }; }))} className={cn("m3-icon-button lh-press grid shrink-0 place-items-center hover:bg-container-high", d.done && "text-success")}><CheckIcon aria-hidden /></button>
									<button type="button" aria-label={`Remove ${d.title}`} title="Remove" onClick={() => void change(c.id, c.deadlines.filter((x) => x.id !== d.id))} className="m3-icon-button lh-press grid shrink-0 place-items-center text-muted-foreground hover:bg-container-high"><Trash2Icon aria-hidden /></button>
								</>
							) : <Link href={`/course/${c.id}`} className={cn(ACTION, "mr-2")}>Course</Link>}
						</li>
					))}
				</ul>
			)}
		</section>
	);
}

// ─── calendars ──────────────────────────────────────────────────────────────

function Calendars({ plan, reload }: { plan: Plan; reload: () => void }) {
	const [url, setUrl] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const file = useRef<HTMLInputElement>(null);
	const run = async (work: () => Promise<string | null>) => {
		setBusy(true);
		const failed = await work();
		setError(failed);
		setBusy(false);
		reload();
		return failed === null;
	};
	return (
		<section data-testid="plan-calendars">
			<Heading title="Your calendar">
				{plan.calendars.some((c) => c.source !== "File") && <button type="button" disabled={busy} onClick={() => void run(() => send("/api/study/calendars", "PUT"))} className={ACTION}><RefreshCwIcon className={cn("size-4", busy && "animate-spin")} aria-hidden />Read again</button>}
			</Heading>
			<div className={cn(CARD, "grid gap-4")}>
				<p className="text-[15px] leading-snug">Study time is planned around the events in your calendar, such as lectures and work.</p>
				{plan.calendars.length > 0 && (
					<ul className="grid gap-1">
						{plan.calendars.map((c) => (
							<li key={c.id} data-testid="plan-calendar" className="flex items-center gap-3">
								<div className="min-w-0 flex-1">
									<p className="truncate text-[15px] font-semibold">{c.name}</p>
									<p className={cn("text-sm", c.error ? "text-error" : "text-muted-foreground")}>{c.error ?? (c.off ? "Not planned around" : c.source === "File" ? "From a file, so changes do not follow" : `From ${c.source}`)}</p>
								</div>
								<Toggle checked={!c.off} label={`Plan around ${c.name}`} onChange={(on) => void run(() => send(`/api/study/calendars/${c.id}`, "PATCH", { off: !on }))} />
								<button type="button" aria-label={`Remove ${c.name}`} title="Remove" onClick={() => void run(() => send(`/api/study/calendars/${c.id}`, "DELETE"))} className="m3-icon-button lh-press grid shrink-0 place-items-center text-muted-foreground hover:bg-container-high"><Trash2Icon className="size-5" aria-hidden /></button>
							</li>
						))}
					</ul>
				)}
				<form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void run(() => send("/api/study/calendars", "POST", { url })).then((ok) => { if (ok) setUrl(""); }); }}>
					<input value={url} onChange={(e) => setUrl(e.target.value)} type="text" inputMode="url" autoComplete="off" spellCheck={false} aria-label="The calendar's iCal address" placeholder="Paste the calendar's iCal address" data-testid="plan-calendar-url" className={cn(FIELD, "min-w-52 flex-1")} />
					<button type="submit" disabled={busy || url.trim() === ""} data-testid="plan-calendar-add" className={cn(ACTION_MD, "h-11")}>{busy ? "Reading…" : "Add"}</button>
					<button type="button" disabled={busy} onClick={() => file.current?.click()} className={cn(ACTION_MD, "h-11")}>Add a file</button>
					<input ref={file} type="file" accept=".ics,text/calendar" hidden data-testid="plan-calendar-file" onChange={(e) => {
						const picked = e.currentTarget.files?.[0];
						e.currentTarget.value = "";
						if (picked) void run(async () => send("/api/study/calendars", "POST", { text: await picked.text(), name: picked.name.replace(/\.ics$/i, "") }));
					}} />
				</form>
				{error && <p role="alert" className="text-sm text-error">{error}</p>}
				<details className="text-sm text-muted-foreground">
					<summary className="lh-touch flex cursor-pointer items-center font-medium">Where to find the address</summary>
					<ul className="mt-1 grid gap-1.5 leading-snug">
						<li><b className="font-semibold text-foreground">Google Calendar</b>, on a computer: Settings, your calendar, Integrate calendar, Secret address in iCal format.</li>
						<li><b className="font-semibold text-foreground">Outlook</b>, on the web: Settings, Calendar, Shared calendars, Publish a calendar, the ICS link.</li>
						<li><b className="font-semibold text-foreground">iCloud</b>: share the calendar as a Public Calendar and copy the link.</li>
						<li><b className="font-semibold text-foreground">Timetables</b> such as TimeEdit and TP have a link named Subscribe or iCal.</li>
					</ul>
					<p className="mt-2 leading-snug">Anyone with the address can read that calendar. It is kept on this device only and is not synced, so add it on each device you plan on.</p>
				</details>
			</div>
		</section>
	);
}

function Reminders({ planned }: { planned: boolean }) {
	const [state, setState] = useState<ReminderState | null>(null);
	useEffect(() => setState(reminderState()), []);
	return (
		<section data-testid="plan-reminders">
			<Heading title="Reminders" />
			<div className={cn(CARD, "grid gap-4")}>
				{state !== null && state !== "unavailable" && (
					<div className="flex items-center gap-4">
						<div className="min-w-0 flex-1">
							<p className="text-[15px] font-semibold">Remind me when study time starts</p>
							<p className="text-sm text-muted-foreground">{state === "blocked" ? "Notifications are blocked for this app in the browser or in Windows." : "On this device, while the app is open."}</p>
						</div>
						<Toggle checked={state === "on"} label="Remind me when study time starts" onChange={(on) => void setReminders(on).then(setState)} />
					</div>
				)}
				<div className="flex flex-wrap items-center gap-x-4 gap-y-3">
					<div className="min-w-48 flex-1">
						<p className="text-[15px] font-semibold">Put the plan in your calendar</p>
						<p className="text-sm text-muted-foreground">Four weeks of study times with a reminder, exams and deadlines, as a file any calendar app opens. It reminds you with this app closed.</p>
					</div>
					<a href="/api/study/plan-file" download="study-plan.ics" data-testid="plan-export" aria-disabled={!planned} className={cn(ACTION, !planned && "pointer-events-none opacity-45")}><DownloadIcon className="size-4" aria-hidden />Get the file</a>
				</div>
			</div>
		</section>
	);
}

export function PlanTab() {
	const [plan, setPlan] = useState<Plan | null>(null);
	const [error, setError] = useState<string | null>(null);
	const asked = useRef(0);
	const reload = useCallback(async () => {
		const n = ++asked.current;
		try {
			const res = await fetch("/api/study", { cache: "no-store" });
			if (!res.ok) throw new Error();
			const next = (await res.json()) as Plan;
			if (n === asked.current) { setPlan(next); setError(null); }
		} catch {
			if (n === asked.current) setError("The plan could not be read. Try again in a moment.");
		}
	}, []);
	useEffect(() => void reload(), [reload]);
	useServerEvent("courses-changed", () => void reload());
	if (!plan) return error ? <p role="alert" className="text-base text-error">{error}</p> : <div aria-busy="true" className="h-64" />;
	const settings = plan.settings ?? DEFAULT_STUDY;
	const save = (next: StudySettings) => {
		asked.current++; // a reading on its way would put the old days back
		setPlan({ ...plan, settings: next });
		void send("/api/study", "PUT", next).then((failed) => { setError(failed); void reload(); });
	};
	return (
		<div className="space-y-8" data-testid="plan-tab">
			{error && <p role="alert" className="text-sm text-error">{error}</p>}
			<StudyDays settings={settings} onSave={save} />
			<Fit plan={plan} onSave={save} reload={() => void reload()} />
			<Dates plan={plan} reload={() => void reload()} />
			<Calendars plan={plan} reload={() => void reload()} />
			<Weeks plan={plan} />
			<Reminders planned={hasStudyDays(plan.settings)} />
		</div>
	);
}
