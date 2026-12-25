import { CheckIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/** Where you are in a guided flow: numbered pills, the finished ones ticked. `active` counts from 1. */
export function Steps({ steps, active, label, testid }: { steps: readonly string[]; active: number; label: string; testid?: string }) {
	return (
		<nav aria-label={label} data-testid={testid} className="mb-5">
			<ol className="flex flex-wrap items-center gap-1.5 pb-1 sm:flex-nowrap sm:gap-2 sm:overflow-x-auto">
				{steps.map((step, idx) => {
					const num = idx + 1;
					const done = num < active;
					const current = num === active;
					return (
						<li key={step} className="flex shrink-0 items-center gap-1.5 sm:gap-2">
							<span
								aria-current={current ? "step" : undefined}
								className={cn(
									"inline-flex items-center gap-1 rounded-full border px-2 py-1 text-xs font-medium sm:gap-1.5 sm:px-2.5 sm:text-xs",
									current
										? "border-primary/50 bg-primary/15 text-foreground"
										: done
											? "border-border/60 bg-muted/40 text-muted-foreground"
											: "border-border/40 text-muted-foreground",
								)}
							>
								<span
									className={cn(
										"grid size-4 place-items-center rounded-full text-xs",
										current ? "bg-primary text-primary-foreground" : done ? "bg-muted text-foreground" : "border border-border/60",
									)}
								>
									{done ? <CheckIcon className="size-2.5" /> : num}
								</span>
								<span>{step}</span>
							</span>
							{idx < steps.length - 1 && <span aria-hidden className="hidden h-px w-4 bg-border/60 sm:block" />}
						</li>
					);
				})}
			</ol>
		</nav>
	);
}
