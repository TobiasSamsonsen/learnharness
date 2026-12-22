"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** The frame of a main place: a scrolling page with its title, its one action, and content at a readable width. */
export function PlacePage({ title, action, children, testid, wide = false }: { title: string; action?: ReactNode; children: ReactNode; testid?: string; wide?: boolean }) {
	return (
		<main className="h-full overflow-y-auto [scrollbar-gutter:stable]" data-testid={testid}>
			<div className={cn("mx-auto px-4 pt-[calc(1.25rem+var(--lh-safe-top))] pb-[calc(2.5rem+var(--lh-safe-bottom))] min-[700px]:px-8 min-[700px]:pt-9", wide ? "max-w-[1080px]" : "max-w-[720px]")}>
				<header className="mb-5 flex min-h-12 items-center gap-3">
					<h1 className="min-w-0 flex-1 font-title text-3xl leading-tight font-bold">{title}</h1>
					{action}
				</header>
				{children}
			</div>
		</main>
	);
}
