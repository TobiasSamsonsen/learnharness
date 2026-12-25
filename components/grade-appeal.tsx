"use client";

import { useState } from "react";
import { ScaleIcon } from "lucide-react";
import { RichText } from "@/components/rich-text";
import { ACTION } from "@/components/ui/styles";
import { cn } from "@/lib/utils";
import { APPEAL_MAX_CHARS, gradeAppealOf, solutionCheckOf } from "@/src/core";

/** Whether anything besides the tutor stands behind the model solution (docs/student-tools.md 6). */
export function SolutionCheckNote({ details }: { details: unknown }) {
	const check = solutionCheckOf(details);
	if (!check) return null;
	if (check.agrees) return <p data-testid="solution-check" className="mt-2 text-xs text-muted-foreground">{check.by === "python" ? "Answer checked by running a program." : "A second model solved it and got the same."}</p>;
	return (
		<div data-testid="solution-check" className="mt-2 rounded-xl bg-review-container px-3 py-2 text-sm text-on-review-container">
			A second model got another answer, so check this solution before you trust it.
			{check.note && <RichText className="mt-1 [--lh-prose-size:1em] [&_.lh-prose]:text-inherit [&_p]:my-0">{check.note}</RichText>}
		</div>
	);
}

/**
 * "I disagree with this grade" (docs/student-tools.md 6): say what was missed, and a second grader reads the work again and
 * answers. It can raise the grade and never lowers it. Once per problem.
 */
export function GradeAppeal({ chatId, toolCallId, details }: { chatId: string; toolCallId: string; details: unknown }) {
	const [open, setOpen] = useState(false);
	const [reason, setReason] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const done = gradeAppealOf(details);
	if (done) {
		return (
			<div data-testid="appeal-answer" className="mt-3 rounded-xl bg-container px-3.5 py-3 text-sm">
				<div className="font-medium text-foreground">{done.raised ? "Your objection was right: the grade went up" : "A second grader read it again: the grade stays"}</div>
				<RichText className="mt-1 text-muted-foreground [--lh-prose-size:1em] [&_p]:my-0">{done.answer}</RichText>
			</div>
		);
	}
	const send = async () => {
		if (busy || reason.trim() === "") return;
		setBusy(true);
		setError(null);
		try {
			const res = await fetch(`/api/chats/${encodeURIComponent(chatId)}/appeal`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ toolCallId, reason: reason.trim() }) });
			// the record changes, and the answer comes with it
			if (!res.ok) setError(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? `Could not read it again (${res.status})`);
		} catch {
			setError("Could not reach the server — try again.");
		} finally {
			setBusy(false);
		}
	};
	if (!open) {
		return (
			<button type="button" data-testid="appeal-open" onClick={() => setOpen(true)} className="lh-touch mt-3 inline-flex items-center gap-1.5 rounded-full px-1 py-1 text-xs text-muted-foreground hover:text-foreground">
				<ScaleIcon className="size-3.5" aria-hidden />I disagree with this grade
			</button>
		);
	}
	return (
		<div className="mt-3 grid gap-2">
			<label className="grid gap-1.5 text-sm">
				What was missed?
				<textarea autoFocus data-testid="appeal-reason" value={reason} maxLength={APPEAL_MAX_CHARS} disabled={busy} rows={2} onChange={(e) => setReason(e.target.value)} placeholder="For example: I had the right rule before the hint, see line 2"
					className="field-sizing-content min-h-16 w-full resize-none rounded-xl bg-container px-3 py-2 text-base outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring" />
			</label>
			<div className="flex flex-wrap items-center gap-2">
				<button type="button" data-testid="appeal-send" className={ACTION} disabled={busy || reason.trim() === ""} onClick={() => void send()}>{busy ? "Reading it again…" : "Grade it again"}</button>
				<button type="button" className={cn(ACTION, "bg-transparent")} disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
				<span className="text-xs text-muted-foreground">The grade cannot go down.</span>
			</div>
			{error && <p role="alert" className="text-sm text-error">{error}</p>}
		</div>
	);
}
