import { cn } from "@/lib/utils";

/** Plain-text, noninteractive badge; callers supply any meaning and color. */
export function StatusBadge({ text, color }: { text: string; color?: string }) {
	return (
		<span
			data-slot="status-badge"
			className={cn(
				"inline-block rounded-md px-2 py-0.5 font-ui text-xs font-medium lh-label",
				color === undefined && "bg-muted text-muted-foreground",
			)}
			style={color === undefined ? undefined : {
				color,
				backgroundColor: `color-mix(in oklab, ${color} 15%, transparent)`,
			}}
		>
			{text}
		</span>
	);
}
