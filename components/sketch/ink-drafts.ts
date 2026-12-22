/**
 * The client half of the server copy of unsent ink (owner plan, 2026-11-15; server side in src/store/ink-drafts.ts).
 *
 * localStorage is the first layer, but it is 5 MB and shared by every page's ink: when it is full, or the WebView is gone, the
 * page used to be lost. Here the page's unsent strokes are also PUT to the server a few seconds after drawing stops, DELETEd
 * once the page is sent or cleared, and fetched back when the page is opened with no ink of its own. Every failure is silent
 * (the server can be asleep or killed): the local copy still stands.
 */

export const DRAFT_PUSH_DELAY_MS = 3000;
/** The cadence while a tablet is connected: the drawing shows up on the other device as it is made. */
export const COMPANION_DRAFT_PUSH_DELAY_MS = 400;

const CLIENT_ID = `cid_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
export const localClientId = (): string => CLIENT_ID;

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;
let fetcher: Fetch | null = typeof window !== "undefined" && typeof fetch === "function" && process.env.NODE_ENV !== "test" ? (i, init) => fetch(i, init) : null;
let delay = DRAFT_PUSH_DELAY_MS;
let customDelayOverride = false;
let live = false;

/** While a tablet is connected the other device is watching: is it now? */
export const draftsAreLive = (): boolean => live;

/** Speed up draft sync while a tablet is connected. */
export function setCompanionFastDrafts(on: boolean): void {
	live = on;
	if (customDelayOverride) return;
	delay = on ? COMPANION_DRAFT_PUSH_DELAY_MS : DRAFT_PUSH_DELAY_MS;
}

/** Test seam: a fetch to use (null switches the drafts off) and the push delay. */
export function configureInkDrafts(opts: { fetch: Fetch | null; delayMs?: number }): void {
	fetcher = opts.fetch;
	customDelayOverride = opts.delayMs !== undefined;
	delay = opts.delayMs ?? DRAFT_PUSH_DELAY_MS;
	timers.forEach((t) => clearTimeout(t));
	timers.clear();
	waiting.clear();
	lastPushed.clear();
	queues.clear();
}

export const inkDraftsEnabled = (): boolean => fetcher !== null;

const url = (key: string) => `/api/ink-drafts/${encodeURIComponent(key)}`;
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const waiting = new Map<string, string>();
const lastPushed = new Map<string, string>();
/** Uploads started and not finished, per key. */
const uploading = new Map<string, number>();
// one request at a time per key, in order: a DELETE (the page was sent) must never be overtaken by an older PUT
const queues = new Map<string, Promise<void>>();

function enqueue(key: string, job: () => Promise<void>): Promise<void> {
	const run = (queues.get(key) ?? Promise.resolve()).then(job, job).catch(() => {});
	queues.set(key, run);
	return run;
}

async function push(key: string, text: string): Promise<void> {
	if (!fetcher) return;
	const res = await fetcher(url(key), {
		method: "PUT",
		headers: { "Content-Type": "application/json", "X-LH-Client-Id": CLIENT_ID },
		body: text,
	});
	if (res.ok) lastPushed.set(key, text);
}

/** The page's unsent strokes JSON, to be copied to the server after a pause (the newest text per key wins). */
export function scheduleDraftPush(key: string, text: string): void {
	if (!fetcher || lastPushed.get(key) === text) return;
	waiting.set(key, text);
	if (live && timers.has(key)) return; // someone is watching: do not wait for a pause in the writing
	clearTimeout(timers.get(key));
	timers.set(
		key,
		setTimeout(() => void flushDraft(key), delay),
	);
}

/** Send what is waiting for this key now; resolves when everything sent so far has arrived. */
export function flushDraft(key: string): Promise<void> {
	clearTimeout(timers.get(key));
	timers.delete(key);
	const text = waiting.get(key);
	waiting.delete(key);
	if (text === undefined) return queues.get(key) ?? Promise.resolve();
	uploading.set(key, (uploading.get(key) ?? 0) + 1);
	return enqueue(key, () => push(key, text)).finally(() => {
		const left = (uploading.get(key) ?? 1) - 1;
		if (left > 0) uploading.set(key, left);
		else uploading.delete(key);
	});
}

/** Does this device hold a change to the page that the server may not have yet? */
export const hasUnpushedDraft = (key: string): boolean => waiting.has(key) || uploading.has(key);

/** The page was sent: tell the server which strokes went out. It keeps the rest, which another device may have drawn. */
export function settleDraft(key: string, sent: readonly string[]): void {
	if (!fetcher) return;
	clearTimeout(timers.get(key));
	timers.delete(key);
	waiting.delete(key);
	lastPushed.delete(key);
	const f = fetcher;
	void enqueue(key, async () => void (await f(url(key), { method: "POST", headers: { "Content-Type": "application/json", "X-LH-Client-Id": CLIENT_ID }, body: JSON.stringify({ sent }) })));
}

/** Send everything waiting (the page is being hidden). */
export function flushAllDrafts(): void {
	for (const key of [...waiting.keys()]) void flushDraft(key);
}

/** The page was cleared: the server copy goes, and a push still waiting is cancelled. */
export function dropDraft(key: string): void {
	if (!fetcher) return;
	clearTimeout(timers.get(key));
	timers.delete(key);
	waiting.delete(key);
	lastPushed.delete(key);
	const f = fetcher;
	void enqueue(key, async () => void (await f(url(key), { method: "DELETE", headers: { "X-LH-Client-Id": CLIENT_ID } })));
}

/** The server's copy of this page's unsent ink (the strokes JSON), or null. */
export async function fetchDraft(key: string): Promise<string | null> {
	if (!fetcher) return null;
	try {
		await (queues.get(key) ?? Promise.resolve());
		const res = await fetcher(url(key));
		if (!res.ok) return null;
		const text = await res.text();
		lastPushed.set(key, text);
		return text;
	} catch {
		return null;
	}
}
