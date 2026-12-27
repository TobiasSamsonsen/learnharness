"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ChevronDownIcon, Loader2Icon, PencilIcon, Trash2Icon } from "lucide-react";
import { CardEditor } from "@/components/card-editor";
import { plural } from "@/components/day-rows";
import { RichText } from "@/components/rich-text";
import { useServerEvent } from "@/components/server-events";
import { ACTION, ACTION_PRIMARY } from "@/components/ui/styles";
import { cn } from "@/lib/utils";
import { courseUnits, roundHref, type Card, type CardListView, type CardSkillRow, type CardType, type CourseView } from "@/src/core";

/** A course's cards (docs/cards.md): the tab on the course page. What there is to do now, then the units with their skills. */

const KIND: Record<CardType, string> = { fact: "Recall", trueFalse: "True or false", choice: "Multiple choice", mental: "In your head" };

const ICON = "m3-icon-button lh-press grid shrink-0 place-items-center text-muted-foreground hover:bg-container-high";

/** "12 cards to do now: 8 due, 4 new." Pure. */
export function countsLine(c: CardListView["counts"]): string {
	const now = c.due + c.fresh;
	if (c.total === 0) return "No cards yet.";
	if (now === 0) return c.waiting === c.total ? "The cards wait until you have learned their skills." : "Done for today.";
	return `${plural(now, "card")} to do now: ${[c.due > 0 ? `${c.due} due` : "", c.fresh > 0 ? `${c.fresh} new` : ""].filter(Boolean).join(", ")}.`;
}

export function CardList({ course, now }: { course: CourseView; now: number }) {
	const courseId = course.course.id;
	const [list, setList] = useState<CardListView | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [asking, setAsking] = useState(false);
	const url = `/api/courses/${encodeURIComponent(courseId)}/cards`;
	const reload = useCallback(async () => {
		const res = await fetch(url, { cache: "no-store" }).catch(() => null);
		if (res?.ok) setList((await res.json()) as CardListView);
	}, [url]);
	useEffect(() => void reload(), [reload]);
	useServerEvent("courses-changed", () => void reload());
	const units = useMemo(() => courseUnits(course, now), [course, now]);
	const send = async (method: "POST" | "DELETE", target: string, body?: object) => {
		setError(null);
		const res = await fetch(target, { method, headers: { "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) }).catch(() => null);
		if (!res?.ok) setError(((await res?.json().catch(() => null)) as { error?: string } | null)?.error ?? "That did not work. Try again");
		void reload();
	};
	const make = (skillIds: string[], more = false) => { setAsking(false); void send("POST", url, { skillIds, ...(more ? { more } : {}) }); };
	const remove = (skillId: string, cardId: string) => void send("DELETE", `${url}?skill=${encodeURIComponent(skillId)}&card=${encodeURIComponent(cardId)}`);
	if (!list) return <div aria-busy="true" className="h-40" />;

	const rows = new Map(list.skills.map((s) => [s.skillId, s]));
	const without = (ids: readonly string[]) => ids.filter((id) => { const r = rows.get(id); return r && r.cards.length === 0 && !r.making; });
	const all = without(list.skills.map((s) => s.skillId));
	const { counts } = list;
	const canStart = counts.due + counts.fresh > 0;
	return (
		<div className="space-y-7" data-testid="course-cards-tab">
			<section className="grid gap-4 rounded-[24px] bg-container-low p-5">
				<div>
					<h2 className="text-lg font-semibold" data-testid="cards-counts">{countsLine(counts)}</h2>
					<p className="mt-1 text-base text-muted-foreground">Facts, true or false and problems for the head, for spare minutes. They have their own schedule and do not change your skills.</p>
				</div>
				<div className="flex flex-wrap gap-2">
					{canStart && <Link href={roundHref({ courseId })} data-testid="cards-start" className={ACTION_PRIMARY}>Start</Link>}
					{all.length > 0 && <button type="button" data-testid="cards-make-course" onClick={() => setAsking(true)} className={canStart ? ACTION : ACTION_PRIMARY}>Make cards for the course</button>}
					{counts.total > 0 && <Link href={roundHref({ courseId, early: true })} data-testid="cards-early" className={ACTION}>Study anyway</Link>}
				</div>
				{asking && all.length > 0 && <AskMake count={all.length} where="the whole course" onYes={() => make(all)} onNo={() => setAsking(false)} />}
				{list.making > 0 && (
					<p role="status" data-testid="cards-making" className="flex flex-wrap items-center gap-3 text-base text-muted-foreground">
						<Loader2Icon className="size-5 shrink-0 animate-spin text-primary" aria-hidden />
						<span className="min-w-0 flex-1">Making cards for {plural(list.making, "skill")}. You can leave the page.</span>
						<button type="button" data-testid="cards-stop" onClick={() => void send("DELETE", url)} className={ACTION}>Stop</button>
					</p>
				)}
				{error && <p role="alert" className="text-sm text-error">{error}</p>}
			</section>

			<div className="space-y-3">
				{units.map((u, i) => {
					const skills = u.skills.flatMap((s) => rows.get(s.skill.id) ?? []);
					const label = u.label ?? "Skills";
					return <UnitCards key={label + i} index={i} label={label} skills={skills} missing={without(skills.map((s) => s.skillId))} courseId={courseId} onMake={make} onRemove={remove} onEdited={reload} />;
				})}
			</div>
		</div>
	);
}

/** Says how much will be made before it is made, right where it was asked for. */
function AskMake({ count, where, onYes, onNo }: { count: number; where: string; onYes: () => void; onNo: () => void }) {
	return (
		<div role="group" aria-label="Make cards" data-testid="cards-ask" className="grid gap-3 rounded-[18px] bg-container-high p-4">
			<p className="text-base">Make cards for {plural(count, "skill")} in {where}? Skills that have cards are left as they are. Cards on skills you have not learned wait until you have.</p>
			<div className="flex gap-2"><button type="button" data-testid="cards-ask-yes" onClick={onYes} className={ACTION_PRIMARY}>Make cards</button><button type="button" onClick={onNo} className={ACTION}>Cancel</button></div>
		</div>
	);
}

function UnitCards({ index, label, skills, missing, courseId, onMake, onRemove, onEdited }: { index: number; label: string; skills: CardSkillRow[]; missing: string[]; courseId: string; onMake: (skillIds: string[], more?: boolean) => void; onRemove: (skillId: string, cardId: string) => void; onEdited: () => Promise<void> }) {
	const [open, setOpen] = useState(false);
	const [asking, setAsking] = useState(false);
	const cards = skills.reduce((n, s) => n + s.cards.length, 0);
	return (
		<section data-testid={`cards-unit-${index}`} className="rounded-[24px] bg-container-low p-2">
			<h3>
				<button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="lh-press flex min-h-14 w-full items-center gap-4 rounded-[20px] px-3 py-2 text-left hover:bg-container">
					<span className="min-w-0 flex-1">
						<span className="block text-lg leading-snug font-semibold">{label}</span>
						<span className="block text-sm font-normal text-muted-foreground">{cards > 0 ? `${plural(cards, "card")} on ${skills.filter((s) => s.cards.length > 0).length} of ${plural(skills.length, "skill")}` : `${plural(skills.length, "skill")}, no cards yet`}</span>
					</span>
					<ChevronDownIcon aria-hidden className={cn("size-5 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
				</button>
			</h3>
			{open && (
				<div className="grid gap-3 px-1 pt-2 pb-1">
					<div className="flex flex-wrap gap-2 px-2">
						{missing.length > 0 && <button type="button" data-testid={`cards-make-unit-${index}`} onClick={() => setAsking(true)} className={ACTION}>Make cards for the unit</button>}
						{cards > 0 && <Link href={roundHref({ courseId, skillIds: skills.filter((s) => s.cards.length > 0).map((s) => s.skillId), early: true })} className={ACTION}>Study anyway</Link>}
					</div>
					{asking && missing.length > 0 && <AskMake count={missing.length} where={label} onYes={() => { setAsking(false); onMake(missing); }} onNo={() => setAsking(false)} />}
					<ul className="grid grid-cols-1 gap-[3px] overflow-hidden rounded-[18px]">
						{skills.map((s) => <SkillCards key={s.skillId} courseId={courseId} row={s} onMake={onMake} onRemove={onRemove} onEdited={onEdited} />)}
					</ul>
				</div>
			)}
		</section>
	);
}

function SkillCards({ courseId, row, onMake, onRemove, onEdited }: { courseId: string; row: CardSkillRow; onMake: (skillIds: string[], more?: boolean) => void; onRemove: (skillId: string, cardId: string) => void; onEdited: () => Promise<void> }) {
	const [open, setOpen] = useState(false);
	const has = row.cards.length > 0;
	const note = row.making ? "Making cards…" : row.error ? `Could not be made: ${row.error}` : [has ? plural(row.cards.length, "card") : "No cards", row.learned ? "" : has ? "waiting for the lesson" : "not learned yet"].filter(Boolean).join(", ");
	return (
		<li data-testid={`cards-skill-${row.skillId}`} className="rounded-md bg-container">
			<div className="flex min-h-16 flex-wrap items-center gap-x-3 gap-y-2 py-2 pr-3 pl-4">
				<button type="button" disabled={!has} aria-expanded={has ? open : undefined} onClick={() => setOpen((v) => !v)} className="min-h-11 min-w-28 flex-1 text-left">
					<span className="block text-base font-semibold"><RichText className="h-auto [&_p]:my-0">{row.name}</RichText></span>
					<span className={cn("block text-sm", row.error && !row.making ? "text-error" : "text-muted-foreground")}>{note}</span>
				</button>
				{!row.making && <button type="button" data-testid={`cards-make-${row.skillId}`} onClick={() => onMake([row.skillId], has)} className={ACTION}>{row.error ? "Try again" : has ? "Make more" : "Make cards"}</button>}
			</div>
			{open && has && <ul className="grid grid-cols-1 gap-2 px-3 pb-3">{row.cards.map((c) => <CardRow key={c.id} courseId={courseId} skillId={row.skillId} card={c} onEdited={onEdited} onRemove={() => onRemove(row.skillId, c.id)} />)}</ul>}
		</li>
	);
}

/** A card with every version of it, and its answers. */
function CardRow({ courseId, skillId, card, onRemove, onEdited }: { courseId: string; skillId: string; card: Card; onRemove: () => void; onEdited: () => Promise<void> }) {
	const [sure, setSure] = useState(false);
	const [editing, setEditing] = useState(false);
	if (editing) {
		return (
			<li className="rounded-2xl bg-container-low px-3 py-3">
				<p className="mb-3 px-1 text-sm text-muted-foreground">{KIND[card.type]}</p>
				<CardEditor courseId={courseId} skillId={skillId} card={card} onCancel={() => setEditing(false)} onSaved={() => void onEdited().finally(() => setEditing(false))} />
			</li>
		);
	}
	return (
		<li className="flex items-start gap-2 rounded-2xl bg-container-low py-3 pr-2 pl-4">
			<div className="min-w-0 flex-1 text-[15px]">
				<p className="text-sm text-muted-foreground">{KIND[card.type]}</p>
				{card.variants.map((v, i) => (
					<div key={i} className={cn(i > 0 && "mt-3 border-t border-border/50 pt-3")}>
						<RichText className="h-auto font-medium">{v.question}</RichText>
						<div className="mt-1 text-muted-foreground"><RichText className="h-auto">{`${v.truth !== undefined ? `${v.truth ? "True" : "False"}. ` : ""}${v.options ? `${v.options[v.correct!]}. ` : ""}${v.answer}`}</RichText></div>
					</div>
				))}
			</div>
			{sure
				? <button type="button" autoFocus onBlur={() => setSure(false)} onClick={onRemove} className={cn(ACTION, "bg-error-container text-on-error-container hover:bg-error-container")}>Remove</button>
				: (
					<div className="flex shrink-0">
						<button type="button" aria-label="Edit this card" title="Edit this card" data-testid={`card-edit-open-${card.id}`} onClick={() => setEditing(true)} className={ICON}><PencilIcon className="size-5" aria-hidden /></button>
						<button type="button" aria-label="Remove this card" title="Remove this card" onClick={() => setSure(true)} className={ICON}><Trash2Icon className="size-5" aria-hidden /></button>
					</div>
				)}
		</li>
	);
}
