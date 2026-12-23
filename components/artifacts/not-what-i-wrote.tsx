"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** "That's not what I wrote": the learner says a reading of their handwriting is wrong, and may add what it was. In the
 *  answer's card in the conversation, and in the tutor's answer on the problem page. */
export function NotWhatIWrote({ onSend, className }: { onSend: (text?: string) => void; className?: string }) {
	const [asking, setAsking] = useState(false);
	// Uncontrolled: the words are read on submit, nothing renders from them.
	const wroteRef = useRef<HTMLInputElement>(null);
	if (!asking) {
		return (
			<button
				type="button"
				data-testid="read-sketch-dispute"
				onClick={() => setAsking(true)}
				className={cn("lh-touch mt-2 inline-flex min-h-8 items-center text-sm font-medium underline-offset-4 opacity-80 transition-opacity hover:underline hover:opacity-100", className)}
			>
				That's not what I wrote
			</button>
		);
	}
	return (
		<form
			data-testid="read-sketch-dispute-form"
			className="mt-2 flex items-center gap-2"
			onSubmit={(e) => {
				e.preventDefault();
				onSend(wroteRef.current?.value.trim() || undefined);
				setAsking(false);
			}}
		>
			<input
				ref={wroteRef}
				autoFocus
				aria-label="What did you write?"
				onKeyDown={(e) => {
					// Esc closes this field only, never the page's chain.
					if (e.key === "Escape") {
						e.preventDefault();
						e.stopPropagation();
						setAsking(false);
					}
				}}
				maxLength={2000}
				placeholder="What did you write? (optional)"
				className="lh-input h-10 min-w-0 flex-1 rounded-xl border border-border/70 bg-background px-3 text-sm text-foreground outline-none focus:border-primary/50"
			/>
			<Button type="submit" size="sm" data-testid="read-sketch-dispute-send" className="h-10 px-4">
				Send
			</Button>
		</form>
	);
}
