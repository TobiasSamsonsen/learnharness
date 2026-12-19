"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRightIcon, CheckCircle2Icon } from "lucide-react";
import { MAX_UNDERSTANDING, understandingColor, type LessonResult } from "@/src/core";
import { RichText } from "@/components/rich-text";
import { useNotifyHub } from "@/components/server-events";

/**
 * The card under a finished course lesson: refreshed visual language with
 * mastery progress bar, plain-English review timing, teacher summary,
 * 1-click Next skill, Practice this skill, and Back to course.
 * Vocabulary coverage UI is intentionally removed.
 */

const BTN =
	"lh-touch lh-press inline-flex items-center justify-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-50";
const BTN_PRIMARY =
	"lh-touch lh-press inline-flex items-center justify-center gap-1.5 rounded-lg border border-primary/50 bg-primary/15 px-3.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-primary/25 disabled:pointer-events-none disabled:opacity-50";

/** "review in 5 days", "review tomorrow", "due for review now". Pure. */
export function reviewInLabel(reviewAt: string | null, now: number): string | null {
	if (reviewAt === null) return null;
	const days = Math.ceil((Date.parse(reviewAt) - now) / 86_400_000);
	if (days <= 0) return "due for review now";
	return days === 1 ? "review tomorrow" : `review in ${days} days`;
}

/** The card's body, separate from the fetch so it renders in tests. */
export function LessonResultView({
	result,
	now,
	busy = false,
	onPractice,
	onNext,
	onCourse,
}: {
	result: LessonResult;
	now: number;
	busy?: boolean;
	onPractice: () => void;
	onNext: () => void;
	onCourse: () => void;
}) {
	const review = reviewInLabel(result.reviewAt, now);
	const fillColor = understandingColor(result.understanding) ?? "var(--lh-understanding-1)";
	const pct = Math.min(100, Math.max(0, (result.understanding / MAX_UNDERSTANDING) * 100));

	return (
		<div data-testid="lesson-result" className="my-4 space-y-3 rounded-2xl border border-border/70 bg-card/70 p-4 sm:p-5">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
					{result.learned && <CheckCircle2Icon className="size-3.5 text-success" />}
					Lesson complete
				</span>
				<span className="rounded-full border border-border/70 bg-background/60 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
					{result.learned ? "Learned" : "In progress"}
				</span>
			</div>

			<div className="space-y-1.5">
				<div className="font-prose text-base font-semibold text-foreground">{result.skill.name}</div>
				<div className="text-xs text-muted-foreground" data-testid="lesson-result-understanding">
					Understanding {result.understanding}/{MAX_UNDERSTANDING}
					{review ? ` · ${review}` : ""}
				</div>
				<span
					role="meter"
					aria-label="Understanding"
					aria-valuemin={0}
					aria-valuemax={MAX_UNDERSTANDING}
					aria-valuenow={result.understanding}
					className="relative block h-1.5 w-full overflow-hidden rounded-full bg-border/50"
				>
					<span className="block h-full rounded-full transition-all" style={{ width: `${pct}%`, backgroundColor: fillColor }} />
				</span>
			</div>

			{result.summary && (
				<div className="rounded-xl border border-border/50 bg-background/40 px-3.5 py-2.5 text-sm text-foreground/85" data-testid="lesson-result-summary">
					<RichText prose>{result.summary}</RichText>
				</div>
			)}

			<div className="flex flex-wrap items-center gap-2 pt-1">
				{result.next && (
					<button type="button" className={BTN_PRIMARY} disabled={busy} data-testid="lesson-result-next" onClick={onNext}>
						Next: {result.next.name}
						<ArrowRightIcon className="size-3.5" />
					</button>
				)}
				<button type="button" className={BTN} disabled={busy} data-testid="lesson-result-practice" onClick={onPractice}>
					Practice this skill
				</button>
				<button type="button" className={BTN} disabled={busy} data-testid="lesson-result-course" onClick={onCourse}>
					Back to course
				</button>
			</div>
		</div>
	);
}

export function LessonResultCard({ chatId }: { chatId: string }) {
	const router = useRouter();
	const [result, setResult] = useState<LessonResult | null>(null);
	const [busy, setBusy] = useState(false);

	const load = useCallback(() => {
		fetch(`/api/chats/${encodeURIComponent(chatId)}/lesson-result`, { cache: "no-store" })
			.then((r) => (r.ok ? (r.json() as Promise<LessonResult>) : null))
			.then((body) => {
				if (body) setResult(body);
			})
			.catch(() => {});
	}, [chatId]);
	useEffect(() => load(), [load]);
	const hub = useNotifyHub();
	useEffect(() => {
		if (!hub) return;
		const offs = [hub.subscribe("turn-settled", () => load()), hub.subscribe("record-changed", (p) => p.chatId === chatId && load())];
		return () => offs.forEach((off) => off());
	}, [hub, load, chatId]);

	if (!result) return null;

	const startSession = async (mode: "practice" | "learn", skillId: string) => {
		if (busy) return;
		setBusy(true);
		try {
			const res = await fetch(`/api/courses/${encodeURIComponent(result.courseId)}/sessions`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ mode, skillId }),
			});
			if (!res.ok) {
				router.push(`/course/${result.courseId}`);
				return;
			}
			const { id, prompt } = (await res.json()) as { id: string; prompt: string };
			router.push(`/chat/${id}?prompt=${encodeURIComponent(prompt)}`);
		} catch {
			router.push(`/course/${result.courseId}`);
		} finally {
			setBusy(false);
		}
	};

	return (
		<LessonResultView
			result={result}
			now={Date.now()}
			busy={busy}
			onPractice={() => void startSession("practice", result.skill.id)}
			onNext={() => {
				if (result.next) void startSession("learn", result.next.id);
			}}
			onCourse={() => router.push(`/course/${result.courseId}`)}
		/>
	);
}
