"use client";

import { lazyPart } from "@/components/lazy-part";

// The plugin UI host is on every page; Markdown, math, the graph table and code grammars come with the first plugin that uses them
// (preloaded when the browser is idle, plugins.tsx).
export const PluginKnowledgePicker = lazyPart(() => import("@/components/plugin-knowledge-picker").then((m) => m.PluginKnowledgePicker));
export const PluginWorkerResultSurface = lazyPart(() => import("@/components/plugin-worker-result").then((m) => m.PluginWorkerResultSurface));
export const HostMarkdown = lazyPart(() => import("@/components/host-markdown").then((m) => m.HostMarkdown));

/** Fetch them ahead, so a plugin's first widget draws at once. */
export function preloadPluginParts(): void {
	for (const part of [HostMarkdown, PluginWorkerResultSurface, PluginKnowledgePicker]) void part.preload();
}
