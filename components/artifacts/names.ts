import { QUESTION_TOOLS } from "@/src/core";

/** The Markdown dispatch uses this same exclusive built-in language. */
export const BUILTIN_MERMAID_LANGUAGE = "mermaid";

/** The tools with a card of their own (artifacts/index.ts, which TypeScript holds to exactly this list). Names only: the
 *  root layout reserves them on every page and must not load the cards for it. */
export const ARTIFACT_TOOLS = [
	"research", "pdf", "demo", "visual", "show_image", "show_figure", "probe_done", "read", "ls", "find", "grep",
	"problem", "conclude", "read_sketch", "list_sessions", "list_propositions",
] as const;

/** Only actual exclusive presentation claims: not every backend/internal tool. */
export function reservedToolRendererNames(): string[] {
	return [...new Set<string>([...ARTIFACT_TOOLS, ...QUESTION_TOOLS, "plan_init"])];
}
