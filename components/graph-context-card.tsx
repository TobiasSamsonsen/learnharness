"use client";

import { useState } from "react";
import { ChevronRightIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { RichText } from "@/components/rich-text";
import { COURSE_MODE_LABEL, type CourseContextDetails } from "@/src/core";

/**
 * The graph-context card (owner, 2026-10-04): the session's map pick —
 * message[0] of a session started with propositions picked from the
 * graph. Scaffolding, not a turn: minimal, muted, collapsed by default;
 * expand reveals the picked propositions (name over statement, math
 * rendered — owner, 2026-11-12) and the reasoning chains among them
 * (premises → conclusion lines, plain). The model
 * reads the same content through the marker's own text (toLlmMessages);
 * this card is the learner's face of it.
 *
 * A course session (fork addition — docs/courses.md §4) carries the same
 * marker with a `course` block: the card leads with the course and mode,
 * and lists the session's skills above the propositions.
 */

/** The graph-context marker's details (native-messages.ts). */
export interface GraphContextData {
	propositions: { id: string; name: string; statement: string }[];
	chains: string[];
	/** Course sessions only. */
	course?: CourseContextDetails;
}

/** The card's own type for a rendered name or statement: text-xs, relaxed leading (see rich-text.tsx). */
const ITEM_TYPE = "[--lh-prose-size:var(--text-xs)] [--lh-prose-leading:1.625]";

export function GraphContextCard({ data }: { data: GraphContextData }) {
	const [open, setOpen] = useState(false);
	const { propositions = [], chains = [], course } = data ?? {};
	const noun = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
	return (
		<div data-testid="graph-context-card" className="my-1.5">
			<button
				type="button"
				data-testid="graph-context-toggle"
				onClick={() => setOpen((v) => !v)}
				className="flex w-full cursor-pointer items-center gap-2 rounded-xl border border-border/60 bg-card/40 px-3.5 py-2 text-left text-xs text-muted-foreground transition-colors hover:bg-card/70 hover:text-foreground"
			>
				<ChevronRightIcon aria-hidden="true" className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-90")} />
				<span className="font-medium text-foreground/90">{course ? `${course.title} · ${COURSE_MODE_LABEL[course.mode]}` : "Graph context"}</span>
				<span className="min-w-0 flex-1 truncate text-muted-foreground">
					{course ? `${noun(course.skills.length, "skill", "skills")} · ` : ""}
					{noun(propositions.length, "proposition", "propositions")}
					{chains.length > 0 ? ` · ${noun(chains.length, "chain", "chains")}` : ""}
				</span>
			</button>
			{open && (
				<div data-testid="graph-context-body" className="mt-1.5 space-y-2 rounded-xl border border-border/60 bg-card/50 px-4 py-3 text-xs">
					{course?.skills.map((s) => (
						<div key={s.id} data-testid={`graph-context-skill-${s.id}`} className="space-y-0.5">
							<RichText className={cn(ITEM_TYPE, "font-medium text-foreground")}>{s.name}</RichText>
							<RichText className={cn(ITEM_TYPE, "text-muted-foreground")}>{s.statement}</RichText>
						</div>
					))}
					{course && propositions.length > 0 && <div className="border-t border-border/40 pt-1" aria-hidden="true" />}
					{propositions.map((p) => (
						<div key={p.id} data-testid={`graph-context-prop-${p.id}`} className="space-y-0.5">
							<RichText className={cn(ITEM_TYPE, "font-medium text-foreground/85")}>{p.name}</RichText>
							<RichText className={cn(ITEM_TYPE, "text-muted-foreground")}>{p.statement}</RichText>
						</div>
					))}
					{chains.length > 0 && (
						<div className="border-t border-border/40 pt-1.5">
							{chains.map((c, i) => (
								<div key={i} className="font-mono text-[11px] text-muted-foreground">
									{c}
								</div>
							))}
						</div>
					)}
				</div>
			)}
		</div>
	);
}
