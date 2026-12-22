"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** A few choices, one on (Material 3 connected button group). The chosen one is a tinted pill. */
export function Segmented<T extends string>({ value, onChange, options, label, testid, className }: {
	value: T;
	onChange: (value: T) => void;
	options: ReadonlyArray<{ value: T; label: ReactNode; title?: string }>;
	label: string;
	testid?: string;
	className?: string;
}) {
	return (
		<div role="group" aria-label={label} data-testid={testid} className={cn("inline-flex shrink-0 rounded-full bg-container p-1", className)}>
			{options.map((o) => (
				<button
					key={o.value}
					type="button"
					title={o.title}
					aria-pressed={value === o.value}
					data-testid={testid ? `${testid}-${o.value}` : undefined}
					onClick={() => onChange(o.value)}
					className={cn(
						"lh-press m3-target inline-flex h-8 items-center gap-1.5 rounded-full px-4 text-sm font-semibold whitespace-nowrap",
						value === o.value ? "bg-primary-container text-on-primary-container" : "text-muted-foreground hover:text-foreground",
					)}
				>
					{o.label}
				</button>
			))}
		</div>
	);
}
