"use client";

import { CheckIcon } from "lucide-react";
import { useImperativeHandle, useLayoutEffect, useRef, useState, type ClipboardEventHandler, type Ref } from "react";
import { RichLine } from "@/components/rich-text";
import { cn } from "@/lib/utils";
import { workLines, type LineMark } from "@/src/core";

/**
 * Typed work, one step per line (owner, 2026-12-22). To the record it is one plain text with line breaks; here every line is
 * its own field with its number, and the tutor's marks sit beside it. A mark belongs to the line as it was sent: change the
 * line and its mark is gone, so nothing old ever stands beside new work.
 */

export interface WorkLinesHandle {
	/** Put the cursor at the end of a line, counted the way marks count (1 = the first line that is not blank). */
	focusLine: (n: number) => void;
	/** Put the cursor at the end of the work, on a new line when the last one is taken. */
	focusEnd: () => void;
	insert: (text: string) => void;
}

/** The marks that still hold: by index into the lines on screen. Pure. */
export function marksByRow(rows: readonly string[], sent: string | null, marks: readonly LineMark[] | null): Map<number, LineMark> {
	const out = new Map<number, LineMark>();
	if (!marks || sent === null) return out;
	const was = workLines(sent);
	let n = 0;
	rows.forEach((row, i) => {
		if (row.trim() === "") return;
		n++;
		const mark = marks.find((m) => m.n === n);
		if (mark && was[n - 1] === row) out.set(i, mark);
	});
	return out;
}

const NUMBER: Record<LineMark["mark"], string> = {
	right: "bg-success-container text-on-success-container",
	slip: "bg-error-container text-on-error-container",
	follows: "bg-container-highest text-foreground",
	unclear: "bg-review-container text-on-review-container",
};
export const NOTE_TONE: Record<LineMark["mark"], string> = {
	right: "bg-success-container text-on-success-container",
	slip: "bg-error-container text-on-error-container",
	follows: "bg-container-high text-foreground",
	unclear: "bg-review-container text-on-review-container",
};

/** What a line's mark says when the tutor wrote no note of its own. */
export function noteOf(mark: LineMark): string | null {
	if (mark.note) return mark.note;
	if (mark.mark === "follows") return mark.from ? `Right reasoning. It changes once line ${mark.from} is fixed.` : "Right reasoning from the slip above.";
	return mark.mark === "unclear" ? "I can’t read this line. Write it again a little clearer." : null;
}

export function LineNumber({ n, mark }: { n: number | null; mark?: LineMark }) {
	return (
		<span
			aria-label={mark ? `Line ${n}: ${mark.mark === "right" ? "right" : mark.mark === "slip" ? "has a slip" : mark.mark === "follows" ? "follows from the slip" : "hard to read"}` : undefined}
			className={cn("grid size-8 shrink-0 place-items-center rounded-[10px] text-sm font-semibold tabular-nums transition-colors", mark ? NUMBER[mark.mark] : "text-muted-foreground")}
		>
			{mark?.mark === "right" ? <CheckIcon className="size-[18px]" strokeWidth={2.6} aria-hidden /> : n}
		</span>
	);
}

export function WorkLines({ value, onChange, sent, marks, disabled = false, autoFocus = false, onSubmit, onPasteImages, handleRef, className }: {
	value: string;
	onChange: (value: string) => void;
	/** The text of the newest submission: the marks count its lines. */
	sent: string | null;
	marks: readonly LineMark[] | null;
	disabled?: boolean;
	autoFocus?: boolean;
	onSubmit: () => void;
	onPasteImages?: ClipboardEventHandler<HTMLElement>;
	handleRef?: Ref<WorkLinesHandle>;
	className?: string;
}) {
	const rows = value.split("\n");
	const [editing, setEditing] = useState<number | null>(null);
	const root = useRef<HTMLDivElement>(null);
	/** Where the cursor goes after the next render: a new or merged line exists only then. */
	const next = useRef<{ row: number; at: number } | null>(null);
	const last = useRef(0);
	const held = marksByRow(rows, sent, marks);

	const field = (row: number) => root.current?.querySelector<HTMLTextAreaElement>(`[data-row="${row}"]`) ?? null;
	const fit = (el: HTMLTextAreaElement) => {
		el.style.height = "0";
		el.style.height = `${el.scrollHeight}px`;
	};
	useLayoutEffect(() => {
		for (const el of root.current?.querySelectorAll<HTMLTextAreaElement>("textarea") ?? []) fit(el);
		const to = next.current;
		if (!to) return;
		next.current = null;
		const el = field(to.row);
		el?.focus();
		el?.setSelectionRange(to.at, to.at);
	});
	const put = (all: string[], row: number, at: number) => {
		next.current = { row, at };
		setEditing(row);
		onChange(all.join("\n"));
	};
	const goTo = (row: number, at = rows[row]?.length ?? 0) => {
		next.current = { row, at };
		setEditing(row);
	};
	useImperativeHandle(handleRef, () => ({
		focusLine: (n) => {
			let seen = 0;
			const row = rows.findIndex((r) => r.trim() !== "" && ++seen === n);
			goTo(row < 0 ? rows.length - 1 : row);
		},
		focusEnd: () => (rows.at(-1)?.trim() ? put([...rows, ""], rows.length, 0) : goTo(rows.length - 1)),
		insert: (text) => {
			const row = Math.min(last.current, rows.length - 1);
			const el = field(row);
			const line = rows[row] ?? "";
			const from = el && document.activeElement === el ? el.selectionStart : line.length;
			const to = el && document.activeElement === el ? el.selectionEnd : from;
			put(rows.map((r, i) => (i === row ? line.slice(0, from) + text + line.slice(to) : r)), row, from + text.length);
		},
	}));

	let n = 0;
	return (
		<div ref={root} data-testid="work-lines" className={cn("grid gap-0.5", className)}>
			{rows.map((row, i) => {
				const number = row.trim() === "" ? null : ++n;
				const mark = held.get(i);
				const note = mark ? noteOf(mark) : null;
				// math in dollars is shown as math until the line is edited
				const pretty = editing !== i && /\$[^$]+\$/.test(row);
				return (
					<div key={i} data-testid="work-line" data-mark={mark?.mark} className="grid grid-cols-[2rem_minmax(0,1fr)] items-start gap-x-3 rounded-2xl px-1.5 focus-within:bg-container">
						<span className="pt-2.5"><LineNumber n={number ?? i + 1} mark={mark} /></span>
						{pretty ? (
							<button type="button" disabled={disabled} onClick={() => goTo(i)} aria-label={`Edit line ${number}`} className="min-h-[52px] py-3 text-left text-[19px] leading-7 [--lh-prose-size:1em]">
								<RichLine className="whitespace-normal">{row}</RichLine>
							</button>
						) : (
							<textarea
								data-row={i}
								rows={1}
								value={row}
								disabled={disabled}
								autoFocus={autoFocus && i === rows.length - 1}
								spellCheck={false}
								aria-label={`Line ${i + 1}`}
								placeholder={rows.length === 1 ? "Start with the first step" : undefined}
								onFocus={() => {
									last.current = i;
									setEditing(i);
								}}
								onBlur={() => setEditing((now) => (now === i ? null : now))}
								onPaste={onPasteImages}
								onChange={(e) => {
									// a paste of several lines becomes several lines
									const text = e.target.value.replace(/\r\n?/g, "\n");
									const all = [...rows.slice(0, i), ...text.split("\n"), ...rows.slice(i + 1)];
									if (text.includes("\n")) put(all, i + text.split("\n").length - 1, text.split("\n").at(-1)!.length);
									else onChange(all.join("\n"));
								}}
								onKeyDown={(e) => {
									if (e.nativeEvent.isComposing) return;
									const el = e.currentTarget;
									if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
										e.preventDefault();
										e.stopPropagation();
										onSubmit();
									} else if (e.key === "Enter") {
										e.preventDefault();
										e.stopPropagation();
										put([...rows.slice(0, i), row.slice(0, el.selectionStart), row.slice(el.selectionEnd), ...rows.slice(i + 1)], i + 1, 0);
									} else if (e.key === "Backspace" && i > 0 && el.selectionStart === 0 && el.selectionEnd === 0) {
										e.preventDefault();
										const above = rows[i - 1]!;
										put([...rows.slice(0, i - 1), above + row, ...rows.slice(i + 1)], i - 1, above.length);
									} else if (e.key === "ArrowUp" && i > 0 && el.selectionStart === 0) {
										e.preventDefault();
										goTo(i - 1);
									} else if (e.key === "ArrowDown" && i < rows.length - 1 && el.selectionStart === row.length) {
										e.preventDefault();
										goTo(i + 1);
									}
								}}
								className="min-h-[52px] w-full resize-none overflow-hidden bg-transparent py-3 text-[19px] leading-7 text-foreground outline-none placeholder:text-muted-foreground"
							/>
						)}
						{note && (
							<p data-testid="line-note" className={cn("lh-card-enter col-start-2 mb-2.5 justify-self-start rounded-2xl rounded-tl-md px-3.5 py-2 text-[15px] leading-snug", NOTE_TONE[mark!.mark])}>
								<RichLine className="whitespace-normal [--lh-prose-size:1em]">{note}</RichLine>
							</p>
						)}
					</div>
				);
			})}
		</div>
	);
}

const SYMBOLS = ["²", "√", "/", "·", "−", "±", "π", "=", "≤", "∫", "₁", "₂", "₃"];

/** The characters a keyboard hides. */
export function SymbolRow({ onInsert, className }: { onInsert: (text: string) => void; className?: string }) {
	return (
		<div role="group" aria-label="Symbols" className={cn("flex gap-1.5 overflow-x-auto [scrollbar-width:none]", className)}>
			{SYMBOLS.map((s) => (
				<button
					key={s}
					type="button"
					aria-label={`Insert ${s}`}
					// the field keeps the cursor
					onPointerDown={(e) => e.preventDefault()}
					onClick={() => onInsert(s)}
					className="lh-press h-11 min-w-11 shrink-0 rounded-xl bg-container text-center text-lg hover:bg-container-high active:rounded-lg"
				>
					{s}
				</button>
			))}
		</div>
	);
}
