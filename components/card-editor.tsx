"use client";

import { useDeferredValue, useEffect, useId, useRef, useState } from "react";
import { useBackdropDismiss } from "@/components/backdrop-dismiss";
import { useInteractionLayer } from "@/components/interaction-layers";
import { RichText } from "@/components/rich-text";
import { Segmented } from "@/components/ui/segmented";
import { Sheet, SheetHeader } from "@/components/ui/sheet";
import { ACTION, ACTION_PRIMARY } from "@/components/ui/styles";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { typedCardText, type Card, type CardVariant } from "@/src/core";

/** Changing the words of a card (docs/cards.md): in its row on the Cards tab, and in a sheet over a round. */

const typed = (v: CardVariant): CardVariant => ({ ...v, question: typedCardText(v.question), answer: typedCardText(v.answer), ...(v.options ? { options: v.options.map(typedCardText) } : {}) });

export function CardEditor({ courseId, skillId, card, onSaved, onCancel, onChanged, className }: {
	courseId: string;
	skillId: string;
	card: Card;
	onSaved: (card: Card) => void;
	onCancel: () => void;
	/** Is there something to lose? */
	onChanged?: (changed: boolean) => void;
	className?: string;
}) {
	const [start] = useState(() => card.variants.map(typed));
	const [variants, setVariants] = useState(start);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const changed = JSON.stringify(variants) !== JSON.stringify(start);
	useEffect(() => onChanged?.(changed), [changed, onChanged]);
	const change = (i: number, more: Partial<CardVariant>) => { setError(null); setVariants((old) => old.map((v, n) => (n === i ? { ...v, ...more } : v))); };

	const save = async () => {
		if (!changed) return onCancel();
		setBusy(true);
		setError(null);
		const res = await fetch(`/api/courses/${encodeURIComponent(courseId)}/cards`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ skillId, cardId: card.id, variants }) }).catch(() => null);
		const body = (await res?.json().catch(() => null)) as (Card & { error?: string }) | null | undefined;
		setBusy(false);
		if (res?.ok && body) onSaved(body);
		else setError(body?.error ?? "The card was not saved. Try again");
	};

	return (
		<form data-testid="card-editor" onSubmit={(e) => { e.preventDefault(); void save(); }} className={cn("flex min-h-0 flex-col", className)}>
			<div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-1">
				{variants.map((v, i) => <VariantFields key={i} variant={v} index={i} count={variants.length} disabled={busy} onChange={(more) => change(i, more)} />)}
			</div>
			<div className="shrink-0 px-1 pt-4">
				{error && <p role="alert" data-testid="card-edit-error" className="mb-3 text-sm text-error">{error}</p>}
				<div className="flex gap-2">
					<button type="submit" disabled={busy} data-testid="card-edit-save" className={ACTION_PRIMARY}>{busy ? "Saving…" : "Save"}</button>
					<button type="button" disabled={busy} data-testid="card-edit-cancel" onClick={onCancel} className={ACTION}>Cancel</button>
				</div>
			</div>
		</form>
	);
}

function VariantFields({ variant, index, count, disabled, onChange }: { variant: CardVariant; index: number; count: number; disabled: boolean; onChange: (more: Partial<CardVariant>) => void }) {
	const group = useId();
	const options = variant.options;
	return (
		<fieldset disabled={disabled} data-testid={`card-edit-${index}`} className="min-w-0 space-y-4">
			{count > 1 && <legend className="mb-2 text-sm font-semibold text-muted-foreground">Version {index + 1} of {count}</legend>}
			<Field label="Question" testid={`card-edit-question-${index}`} value={variant.question} onChange={(question) => onChange({ question })} />
			{variant.truth !== undefined && (
				<div>
					<p className="mb-1.5 text-sm font-semibold">This version is</p>
					<Segmented label={`Version ${index + 1} is`} testid={`card-edit-truth-${index}`} value={variant.truth ? "true" : "false"} onChange={(t) => onChange({ truth: t === "true" })} options={[{ value: "true", label: "True" }, { value: "false", label: "False" }]} />
				</div>
			)}
			{options && (
				<div role="radiogroup" aria-label="Options. Choose the right one" className="space-y-2">
					<p className="text-sm font-semibold">Options, with the right one marked</p>
					{options.map((text, o) => (
						<div key={o} className="flex items-start gap-1">
							<label className="grid size-11 shrink-0 cursor-pointer place-items-center" title="This one is right">
								<input type="radio" name={group} checked={variant.correct === o} onChange={() => onChange({ correct: o })} aria-label={`Option ${o + 1} is right`} data-testid={`card-edit-correct-${index}-${o}`} className="size-5 accent-primary" />
							</label>
							<div className="min-w-0 flex-1"><Words label={`Option ${o + 1}`} testid={`card-edit-option-${index}-${o}`} value={text} onChange={(next) => onChange({ options: options.map((old, n) => (n === o ? next : old)) })} className="min-h-11" /></div>
						</div>
					))}
				</div>
			)}
			<Field label={options || variant.truth !== undefined ? "Explanation" : "Answer"} testid={`card-edit-answer-${index}`} value={variant.answer} onChange={(answer) => onChange({ answer })} />
		</fieldset>
	);
}

function Field({ label, ...words }: { label: string; testid: string; value: string; onChange: (value: string) => void }) {
	return <div><p aria-hidden className="mb-1.5 text-sm font-semibold">{label}</p><Words label={label} {...words} /></div>;
}

/** Text that the page shows as something other than what is typed: math, code, emphasis, several lines. */
const RENDERED = /[$`*_^\\\n]/;

function Words({ label, testid, value, onChange, className }: { label: string; testid: string; value: string; onChange: (value: string) => void; className?: string }) {
	const shown = useDeferredValue(value);
	return (
		<>
			<Textarea aria-label={label} data-testid={testid} rows={1} value={value} onChange={(e) => onChange(e.target.value)} className={cn("bg-container-high", className)} />
			{RENDERED.test(shown) && <div data-testid={`${testid}-preview`} className="mt-1.5 max-h-48 overflow-auto px-3 text-[15px] text-muted-foreground"><RichText className="h-auto">{shown}</RichText></div>}
		</>
	);
}

/** Over a round. Leaving with changes asks first; Cancel does not. */
export function CardEditorSheet({ onClose, ...editor }: { courseId: string; skillId: string; card: Card; onSaved: (card: Card) => void; onClose: () => void }) {
	const root = useRef<HTMLDivElement>(null);
	const [changed, setChanged] = useState(false);
	const [asking, setAsking] = useState(false);
	const leave = () => {
		if (!changed) { onClose(); return "closed" as const; }
		setAsking((v) => !v);
		return "handled-without-close" as const;
	};
	const backdrop = useBackdropDismiss(leave);
	useInteractionLayer({ kind: "modal", enabled: true, rootRef: root, onClose: leave });
	return (
		<Sheet rootRef={root} label="Edit card" testid="card-editor-sheet" backdrop={backdrop}>
			<SheetHeader title="Edit card" onClose={leave} closeLabel="Close" closeTestid="card-editor-close" />
			{asking && (
				<div role="alert" data-testid="card-edit-discard" className="mx-5 mb-3 grid shrink-0 gap-3 rounded-[18px] bg-container-high p-4">
					<p className="text-base">Discard your changes?</p>
					<div className="flex gap-2">
						<button type="button" data-testid="card-edit-discard-yes" onClick={onClose} className={ACTION_PRIMARY}>Discard</button>
						<button type="button" onClick={() => setAsking(false)} className={ACTION}>Keep editing</button>
					</div>
				</div>
			)}
			<CardEditor {...editor} onCancel={onClose} onChanged={setChanged} className="flex-1 px-4 pb-4" />
		</Sheet>
	);
}
