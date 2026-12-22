"use client";

import { TranscriptChevron, transcriptDisclosureTriggerClass } from "@/components/transcript-entry";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import { useDisclosure } from "@/components/disclosure-store";
import { Leave } from "@/components/motion/leave";
import { cn } from "@/lib/utils";
import type { ImageContent } from "@earendil-works/pi-ai";
import type { ComponentProps } from "react";
import { SubmittedImages } from "./submitted-images";
import { PathText } from "@/components/file-path-chip";
import type { TranscriptEntry } from "./transcript-flow";

/** Saved before the question was opened, so this is a learner entry in its
 * own right. The transcript places it before the card and owns both seams. */
export function readingThinkingEntry(key: TranscriptEntry["key"], text?: string, images?: readonly Readonly<ImageContent>[]): TranscriptEntry | null {
	if (text === undefined && !images?.length) return null;
	return {
		key: `reading:${key}`, kind: "learner",
		node: <ThinkingBlock testId="reading-thinking-block" text={text ?? ""} images={images} />,
	};
}

/** Shared authorship rail; each learner passage owns its label and semantics. */
function LearnerRail({ className, ...props }: ComponentProps<"div">) {
	// fork: the band geometry lives in globals.css (.lh-learner-band), shared with the learner's message
	return <div {...props} className={cn("lh-learner-band", className)} />;
}

/** The recorded answer is not a thinking disclosure. It stays readable even
 * when the learner collapses all thinking rows. */
export function LearnerAnswer({ text, images }: { text?: string; images?: readonly Readonly<ImageContent>[] }) {
	if (!text && !images?.length) return null;
	return (
		<LearnerRail data-testid="your-answer" className="mt-2">
			<div className="font-medium lh-label text-muted-foreground">Your answer</div>
			{text && <div className="lh-prose mt-1.5 whitespace-pre-wrap text-foreground"><PathText text={text} /></div>}
			<SubmittedImages images={images} />
		</LearnerRail>
	);
}

/** The unified user-thinking row (owner round, 2026-10-05): ONE visual
 *  language for every surface where the learner's own thinking renders —
 *  practice thinking traces, the reading channel lifted above the answered
 *  card, the quiz answer's thinking inside its container. It arrives as
 *  a trigger row in the exact register of the agent's reasoning rows
 *  (muted label + chevron + hover affordance); expanding opens the quote
 *  block — rail, 50% opacity, italics. The italics + the half-opacity
 *  text are the inner-voice signature; the rail marks it as learner
 *  material. No shell, no border: document material, full width.
 *
 *  The glance-level law (owner): the learner's thinking sits in a tinted
 *  block, the tutor's does not (2026-12-22: the block replaced the left
 *  rail). Every row, in a card or not, starts at the Appearance "Your
 *  thinking" setting; ⌘T (toggle-user-thinking) sets every row through
 *  the disclosure store. */

export function ThinkingBlock({
	label = "Your thinking",
	text,
	images,
	testId,
	dataCommit,
	inCard = false,
	className,
}: {
	label?: string;
	text: string;
	images?: readonly Readonly<ImageContent>[];
	testId?: string;
	/** The practice marker's register flag (commit vs nudge). */
	dataCommit?: boolean;
	/** On the card's own background: no band (the accent read too light). */
	inCard?: boolean;
	className?: string;
}) {
	const [open, setOpen] = useDisclosure("userThinking");
	return (
		/* The tinted block marks the learner's own words; the tutor's thinking has none. */
		<LearnerRail
			data-testid={testId}
			data-commit={dataCommit === undefined ? undefined : dataCommit ? "true" : "false"}
			className={cn("lh-card-enter", inCard && "my-2", className)}
		>
			<button
				type="button"
				data-testid={testId ? `${testId}-trigger` : undefined}
				onClick={(e) => {
					setOpen((v) => !v);
					blurAfterPointerClick(e);
				}}
				aria-expanded={open}
				className={cn("lh-touch", transcriptDisclosureTriggerClass, "font-medium lh-label")}
			>
				{label}
				<TranscriptChevron />
			</button>
			<Leave>{open && (
				<div data-motion="fold">{text && <span className="lh-prose lh-learner-band-text mt-1 block whitespace-pre-wrap text-foreground/80"><PathText text={text} /></span>}<SubmittedImages images={images} /></div>
			)}</Leave>
		</LearnerRail>
	);
}
