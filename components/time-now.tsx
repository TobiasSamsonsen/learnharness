"use client";

import { useRef, useState } from "react";
import { BookOpenIcon, FileTextIcon, LayersIcon, PencilIcon, RotateCcwIcon, ShuffleIcon } from "lucide-react";
import { minutesLabel, roundHref, TIME_CHOICES, type NowBlock } from "@/src/core";
import { DayGroup, DayRow, plural } from "@/components/day-rows";
import { LazyRichLine as RichLine } from "@/components/rich-text-lazy";
import { FINAL_TITLE, paperHref, sessionFor, useStartSession } from "@/components/study-start";
import { filterChip } from "@/components/ui/styles";

const PACE_NOTE = { efficient: "efficient pace", crash: "crash course" } as const;

/** One suggestion as a row. */
export function blockText(b: NowBlock): { title: string; sub: string } {
	const sub = (note?: string) => [b.title, minutesLabel(b.minutes), note].filter(Boolean).join(" · ");
	switch (b.kind) {
		case "cards": return { title: plural(b.cards, "card"), sub: sub() };
		case "review": return { title: `Review ${plural(b.skills, "skill")}`, sub: sub() };
		case "lesson": return { title: b.name, sub: sub(b.pace ? PACE_NOTE[b.pace] : undefined) };
		case "practice": return { title: "Practice what you have learned", sub: sub() };
		case "mixed": return { title: FINAL_TITLE.mixed, sub: sub() };
		case "paper": return { title: b.name, sub: sub(b.full ? "the whole paper" : "a part of the paper") };
	}
}
const ICON = { cards: <LayersIcon />, review: <RotateCcwIcon />, lesson: <BookOpenIcon />, practice: <PencilIcon />, mixed: <ShuffleIcon />, paper: <FileTextIcon /> };

/** HOW LONG DO YOU HAVE (docs/student-tools.md 2): the time first, then what fits in it. */
export function TimeNow() {
	const [minutes, setMinutes] = useState<number | null>(null);
	const [blocks, setBlocks] = useState<NowBlock[] | "failed" | null>(null);
	const asked = useRef(0);
	const { busy, start } = useStartSession();
	const pick = async (m: number) => {
		const n = ++asked.current;
		if (m === minutes) { setMinutes(null); setBlocks(null); return; }
		setMinutes(m);
		setBlocks(null);
		try {
			const res = await fetch(`/api/study/now?minutes=${m}`, { cache: "no-store" });
			const d = (await res.json()) as { blocks?: NowBlock[] };
			if (n === asked.current) setBlocks(res.ok && d.blocks ? d.blocks : "failed");
		} catch {
			if (n === asked.current) setBlocks("failed");
		}
	};
	return (
		<section data-testid="time-now">
			<div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 px-1">
				<h2 className="text-base font-semibold">How long do you have?</h2>
				<div role="group" aria-label="Minutes" className="flex flex-wrap gap-1.5">
					{TIME_CHOICES.map((m) => <button key={m} type="button" aria-pressed={minutes === m} data-testid={`time-${m}`} onClick={() => void pick(m)} className={filterChip(minutes === m)}>{minutesLabel(m)}</button>)}
				</div>
			</div>
			{minutes !== null && blocks !== null && (
				<div className="mt-3" data-testid="time-blocks">
					{blocks === "failed" ? <p role="alert" className="px-1 text-sm text-error">Could not look that up. Try again.</p>
						: blocks.length === 0 ? <p className="px-1 text-base text-muted-foreground">Nothing fits just now. Open a course to pick something yourself.</p>
						: (
							<DayGroup title={blocks.length === 1 ? "This fits" : "This fits, best first"} note={minutesLabel(blocks.reduce((n, b) => n + b.minutes, 0))}>
								{blocks.map((b, i) => {
									const body = sessionFor(b, true);
									const { title, sub } = blockText(b);
									return <DayRow key={`${b.kind}-${b.courseId}-${i}`} testid={`time-block-${b.kind}`} tone={b.kind === "review" ? "review" : "lesson"} icon={ICON[b.kind]} title={<RichLine>{title}</RichLine>} sub={sub} disabled={busy}
										{...(body ? { onClick: () => void start(b.courseId, body) } : b.kind === "cards" ? { href: roundHref({ minutes: b.minutes }) } : b.kind === "paper" ? { href: paperHref(b.courseId, b.paperId, b.full ? undefined : b.minutes) } : {})} />;
								})}
							</DayGroup>
						)}
				</div>
			)}
		</section>
	);
}
