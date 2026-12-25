import type { ELK, ElkNode } from "elkjs/lib/elk.bundled.js";

/**
 * The layout engine of block and logic diagrams (1.4 MB). Fetched and started at the first layout, never with the module
 * that asks: every page with text loads those, and the library refuses to start on a server where something has defined a
 * global `self` (reading a PDF does).
 */
let engine: Promise<ELK> | undefined;

export async function elkLayout(root: ElkNode): Promise<ElkNode> {
	engine ??= import("elkjs/lib/elk.bundled.js").then((m) => new m.default());
	try {
		return await (await engine).layout(root);
	} catch (error) {
		// a failed download is not the engine's last word: the next figure (or Retry) fetches again
		await engine.catch(() => { engine = undefined; });
		throw error;
	}
}
