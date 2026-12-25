import type { Root } from "hast";
import type { Root as MdRoot } from "mdast";
import type { Plugin, Processor } from "unified";
import type { PluginConfig } from "streamdown";

/** Characters of source text whose trees are kept: a few long sessions. */
const LIMIT = 250_000;

/** Settled texts, by source: the finished tree, after every plugin. The one shown longest ago goes first. */
class Trees {
	private readonly trees = new Map<string, Root>();
	private size = 0;
	has(text: string): boolean { return this.trees.has(text); }
	get(text: string): Root | undefined {
		const tree = this.trees.get(text);
		if (tree) { this.trees.delete(text); this.trees.set(text, tree); }
		return tree;
	}
	set(text: string, tree: Root): void {
		if (text.length > LIMIT / 4) return;
		this.size += text.length;
		this.trees.set(text, tree);
		for (const [oldest] of this.trees) {
			if (this.size <= LIMIT) break;
			this.trees.delete(oldest);
			this.size -= oldest.length;
		}
	}
}

/**
 * The same plugins, for text that no longer changes. Streamdown parses a text again each time it mounts, and going back to a
 * session mounts all of its texts. Here a text it has parsed before gets an empty document to work on, and the last plugin
 * puts the finished tree in its place. Nothing after that changes the tree: Streamdown only reads it, as long as neither
 * `animated` nor its element filters are used.
 *
 * Streamdown tells plugin sets apart by the names of their functions, so the two names here must not be used elsewhere.
 */
export function settledPlugins(plugins: PluginConfig): PluginConfig {
	// one store per processor: a caller with other plugins gets other trees for the same text
	const stores = new WeakMap<object, Trees>();
	const storeOf = (processor: object): Trees => {
		let store = stores.get(processor);
		if (!store) stores.set(processor, store = new Trees());
		return store;
	};
	const { cjk, math } = plugins;
	if (!cjk || !math) return plugins;
	const finish = math.rehypePlugin as unknown as (this: unknown) => (tree: Root, file: unknown) => undefined | void;
	function lhSettledParse(this: Processor) {
		const trees = storeOf(this);
		const parse = this.parser as (text: string, file: unknown) => MdRoot;
		this.parser = ((text: string, file: unknown) => trees.has(text) ? { type: "root", children: [] } : parse(text, file)) as Processor["parser"];
	}
	function lhSettledTree(this: Processor) {
		const trees = storeOf(this);
		const run = finish.call(this);
		return (tree: Root, file: unknown): Root => {
			const text = String(file);
			const known = trees.get(text);
			if (known) return known;
			run(tree, file);
			trees.set(text, tree);
			return tree;
		};
	}
	return {
		...plugins,
		cjk: { ...cjk, remarkPluginsAfter: [...cjk.remarkPluginsAfter, lhSettledParse as unknown as Plugin] },
		math: { ...math, rehypePlugin: lhSettledTree as unknown as Plugin },
	} as PluginConfig;
}
