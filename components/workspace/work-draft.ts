/** Typed work per problem (2026-12-22): the page says "your work is saved", for typing as for ink. A small ring of the newest
 *  problems in this browser, and a copy on the server a moment after the typing stops (2026-12-25): the desktop app gets a new
 *  origin, so an empty localStorage, at every start. */
const PUSH_DELAY_MS = 800;

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;
let fetcher: Fetch | null = typeof window !== "undefined" && typeof fetch === "function" && process.env.NODE_ENV !== "test" ? (i, init) => fetch(i, init) : null;
let delay = PUSH_DELAY_MS;
const waiting = new Map<string, { text: string; timer: ReturnType<typeof setTimeout> }>();
// one request at a time, in order: a clearing must never be overtaken by the text before it
let queue: Promise<void> = Promise.resolve();

/** Test seam: a fetch to use (null switches the server copy off) and the delay. */
export function configureWorkDrafts(opts: { fetch: Fetch | null; delayMs?: number }): void {
	fetcher = opts.fetch;
	delay = opts.delayMs ?? PUSH_DELAY_MS;
	for (const { timer } of waiting.values()) clearTimeout(timer);
	waiting.clear();
	queue = Promise.resolve();
}

const url = (problem: string) => `/api/work-drafts/${encodeURIComponent(problem)}`;

function push(problem: string, keepalive = false): Promise<void> {
	const next = waiting.get(problem);
	if (!next) return queue;
	clearTimeout(next.timer);
	waiting.delete(problem);
	const f = fetcher;
	if (!f) return queue;
	const send = async () => void (await f(url(problem), { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: next.text }), ...(keepalive ? { keepalive } : {}) }));
	queue = queue.then(send, send).catch(() => {}); // the server asleep or gone: the browser's copy stands
	return queue;
}

/** Send every waiting text now (the page is being hidden, or a test). */
export async function flushWorkDrafts(keepalive = false): Promise<void> {
	for (const problem of [...waiting.keys()]) void push(problem, keepalive);
	await queue;
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") window.addEventListener("pagehide", () => void flushWorkDrafts(true));

/** The server's copy, for a browser that has none of its own. "" when there is none. */
export async function fetchWorkDraft(problem: string): Promise<string> {
	if (!fetcher) return "";
	try {
		await queue;
		const res = await fetcher(url(problem));
		const text = res.ok ? ((await res.json()) as { text?: unknown }).text : null;
		return typeof text === "string" ? text : "";
	} catch {
		return "";
	}
}

const KEY = "lh:work-drafts";
const KEEP = 24;

type Drafts = Array<[string, string]>;

function read(): Drafts {
	try {
		const raw: unknown = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? "[]");
		return Array.isArray(raw) ? raw.filter((d): d is [string, string] => Array.isArray(d) && typeof d[0] === "string" && typeof d[1] === "string") : [];
	} catch {
		return [];
	}
}

export function readWorkDraft(problem: string): string {
	return read().find(([id]) => id === problem)?.[1] ?? "";
}

export function writeWorkDraft(problem: string, text: string): void {
	const rest = read().filter(([id]) => id !== problem);
	try {
		globalThis.localStorage?.setItem(KEY, JSON.stringify([...(text === "" ? [] : [[problem, text]]), ...rest].slice(0, KEEP)));
	} catch {
		// full or missing: the server's copy stands
	}
	if (!fetcher) return;
	clearTimeout(waiting.get(problem)?.timer);
	waiting.set(problem, { text, timer: setTimeout(() => void push(problem), delay) });
}
