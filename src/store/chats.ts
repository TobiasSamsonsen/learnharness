/**
 * ChatStore — the fs JSON adapter (one file per chat in data/chats/).
 *
 * Implements core/ports.ts ChatStore; the record shapes live in
 * core/contracts.ts (ChatRecord/ChatSummary). Idioms: sync fs, tiny
 * records, id-guarded filenames, JSON with tab indentation. Wired in the
 * composition root (src/server/stores.ts); nothing else constructs it.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { createHash } from "node:crypto";
import { PATHS } from "../../config.ts";
import { emit } from "../core/events.ts";
import type { ChatStore, ChatWriteOptions } from "../core/ports.ts";
import type { ChatCourseLink, ChatRecord, ClarifyEntry, ClarifyThread, ChatSettings, ChatSummary, ExtractionRunUsage, ImageSnapshot, PlanTree, SideChatThread, TurnUsage } from "../core/contracts.ts";
import { CURRENT_CHAT_VERSION } from "../core/contracts.ts";
import { sameAntigravityResume, validAntigravityResume, type AntigravityResumeReference, type StoredChatRecord, type StoredSideChatThread } from "../core/antigravity-resume.ts";
import type { LhMessage } from "../core/native-messages.ts";
import { activeProblemOf, danglingQuestionOf } from "../core/native-messages.ts";
import { phaseAt3Lh } from "../core/phases.ts";
import { sessionFinishOf } from "../core/course-session.ts";
import { removeLeftoverTemps, writeFileAtomicSync } from "./atomic-write.ts";

function chatFile(id: string): string {
	if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error(`Invalid chat id: ${id}`);
	return path.join(/* turbopackIgnore: true */ PATHS.chats, `${id}.json`);
}

/** THE SILENCE LAW (push S6, 2026-10-02): chats-changed announces ONLY
 *  list-SHAPE mutations — createChat, renameChat, deleteChat (below,
 *  each emits post-write). The content writers (saveMessages,
 *  appendTurnUsage, appendExtractionUsage, saveSettings, saveTree) are
 *  DELIBERATELY SILENT: saveMessages fires per turn-persist and would
 *  spam the bus, and every list-visible change it causes (title, order,
 *  phase, busy, pendingQuestion) is already announced by turn-started /
 *  turn-settled, which the sidebar refetches on. Silence here is law,
 *  not oversight. */
function createChat(title: string, kind?: "practice", course?: ChatCourseLink): ChatRecord {
	const now = new Date().toISOString();
	const record: ChatRecord = {
		id: `chat_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 8)}`,
		title: title.trim() || "Untitled session",
		createdAt: now,
		updatedAt: now,
		messages: [],
		// Practice sessions carry the marker; teach stays ABSENT (absence
		// reads as teach — pre-practice records never migrate).
		...(kind === "practice" ? { kind: "practice" as const } : {}),
		// The course link (fork addition — docs/courses.md §1.3): stamped
		// here, at birth, and never changed.
		...(course ? { course } : {}),
	};
	fs.mkdirSync(PATHS.chats, { recursive: true });
	writeChat(record);
	emit("chats-changed", {});
	return { ...record, version: CURRENT_CHAT_VERSION }; // the in-memory twin of what landed on disk
}

/** THE WRITE CHOKE POINT (schema-versioning wave, owner 2026-10-10): every
 *  record persist goes through here and carries the CURRENT version stamp —
 *  lazy migration means existing files only get stamped on their next write.
 *  A future-version guard lives on the read side (getChat). */
interface StoredChatWithSideResume extends StoredChatRecord { sideChats?: StoredSideChatThread[] }
const publicSide = ({ antigravityResume: _native, ...thread }: StoredSideChatThread): SideChatThread => thread;
function publicChat(record: StoredChatWithSideResume): StoredChatRecord {
	return { ...record, ...(record.sideChats ? { sideChats: record.sideChats.map(publicSide) } : {}) };
}
// Ordinary saves keep the Windows in-place fallback even if they carry a
// resume reference forward. Native input, settlement and reference barriers do not.
function writeChat(record: StoredChatWithSideResume, requireAtomic = false): void {
	const file = chatFile(record.id);
	writeFileAtomicSync(file, JSON.stringify({ ...record, version: CURRENT_CHAT_VERSION }, null, "\t"), { allowInPlaceFallback: !requireAtomic });
	summaryCache().delete(file); // our own write: never trust the stat when we know the file changed
}

function isJsonObject(value: unknown): value is object {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseStoredChat(id: string, raw: string): StoredChatWithSideResume | null {
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return null;
	}
	if (!isJsonObject(parsed)) {
		console.error(`[chat ${id}] expected a JSON object — refusing to read it`);
		return null;
	}
	// Honest refusal (owner ruling 2026-10-10): a record stamped NEWER than
	// this build (the downgrade scenario) reads as absent, never misparsed —
	// the next read-modify-write must not rewrite what it doesn't understand.
	const v = "version" in parsed ? parsed.version : undefined;
	if (typeof v === "number" && v > CURRENT_CHAT_VERSION) {
		console.error(`[chat ${id}] record stamped with schema version ${v} > ${CURRENT_CHAT_VERSION} — this app build is older; refusing to read it`);
		return null;
	}
	const record = parsed as StoredChatWithSideResume;
	// Refuse malformed side threads before reading resume refs or letting a
	// read-modify-write silently persist a damaged record.
	const { sideChats } = record;
	if (sideChats !== undefined && (!Array.isArray(sideChats) || !sideChats.every(thread =>
		isJsonObject(thread) && Array.isArray(thread.messages) && thread.messages.every(isJsonObject)
	))) {
		console.error(`[chat ${id}] malformed sideChats: expected thread objects with arrays of message objects — refusing to read it`);
		return null;
	}
	if (!validAntigravityResume(record.antigravityResume, record.messages?.length ?? 0)) delete record.antigravityResume;
	for (const thread of record.sideChats ?? []) if (!validAntigravityResume(thread.antigravityResume, thread.messages?.length ?? 0)) delete thread.antigravityResume;
	return record;
}

function getStoredChat(id: string): StoredChatWithSideResume | null {
	let raw: string;
	try {
		raw = fs.readFileSync(/* turbopackIgnore: true */ chatFile(id), "utf-8");
	} catch {
		return null;
	}
	return parseStoredChat(id, raw);
}

function getChat(id: string): StoredChatRecord | null {
	const record = getStoredChat(id);
	return record && publicChat(record);
}

/** The list projection of one record (null when the projection fails). */
/** `projectMessages` (upstream): the messages the status folds read (a native conversation's confirmed view); the record's own by default. */
function summarize(record: StoredChatRecord, projectMessages?: (record: StoredChatRecord) => readonly LhMessage[]): ChatSummary | null {
	if (typeof record.updatedAt !== "string") {
		console.error(`[chat ${record.id}] expected updatedAt to be a string — skipping summary`);
		return null;
	}
	const { messages, tree, turns, extractions, clarifications: _clarifications, clarifyThreads: _clarifyThreads, sideChats: _sideChats, imageSnapshots: _imageSnapshots, antigravityResume: _antigravityResume, ...summary } = record;
	// Per-record isolation (Wave B): a record whose messages fail the
	// projection (e.g. pre-Wave-B UIMessage-format scratch — the
	// zero-back-compat wipe makes these "corrupt") must not blank the
	// whole sidebar — same isolation getChat's per-file catch gives.
	try {
		const projected = projectMessages?.(record) ?? messages;
		return {
			// turns and extractions stay out of the list payload (list =
			// summaries; usage aggregates ride the full record, the picker
			// never needs them).
			...summary,
			// Normalized kind: absent record field reads as teach.
			kind: summary.kind ?? "teach",
			messageCount: messages.length,
			// Record-derived status for the session picker: phase from the
			// transcript's explicit events (probe_done concluded / verdict
			// accepted — docs/archive/probe-teach-split.md §4), pending question
			// from the native dangling-call scan. Wave D: both folds read
			// the NATIVE record (core/phases.ts phaseAt3Lh +
			// native-messages.ts danglingQuestionOf). Liveness (busy) is
			// NOT record-derived — the API route merges it (ChatListItem).
			phase: phaseAt3Lh(messages),
			pendingQuestion: danglingQuestionOf(projected) !== null,
			// A finished course session (owner, 2026-10-25): the
			// sidebar row says so.
			...(summary.course && sessionFinishOf(messages as LhMessage[]) ? { finished: true } : {}),
			// Practice: a posed problem with no conclude (the sidebar's "Problem waiting"); false on teaching
			// sessions, which have no problem tool (upstream v0.5.0 sets it; the fork's cache kept it unset).
			pendingProblem: activeProblemOf(projected) !== null,
		} as ChatSummary;
	} catch (err) {
		console.error(`[chat ${summary.id}] summary projection failed:`, err);
		return null;
	}
}

/** Read canonical saved records for session evidence, without the list view's
 * mkdir, UI folds, or second read. Null is a coverage gap, not an empty chat.
 * Do not follow links to other files or read anything named in a record. */
export async function* readSavedChatsForEvidence(
	maxFileBytes: number,
	signal: AbortSignal,
	options?: { sessionId?: string; ordered?: boolean },
): AsyncGenerator<ChatRecord | null> {
	signal.throwIfAborted();
	let directory: fs.Dir;
	try {
		const info = await fs.promises.lstat(/* turbopackIgnore: true */ PATHS.chats);
		if (!info.isDirectory()) throw new Error("Saved sessions path is not a directory");
		directory = await fs.promises.opendir(/* turbopackIgnore: true */ PATHS.chats);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
		throw error;
	}
	async function* candidates() {
		for await (const entry of directory) {
			signal.throwIfAborted();
			if (!entry.name.endsWith(".json")) continue;
			const id = entry.name.slice(0, -5);
			if (options?.sessionId === undefined || id === options.sessionId) yield { id, isFile: entry.isFile() };
		}
	}
	// Grep exposes source order and can stop at its hit cap. Sort newest-first
	// by file mtime (tie-breaking by ID desc) so recent sessions are never
	// truncated out before older ones consume the budget.
	let entries: AsyncIterable<{ id: string; isFile: boolean }> | Array<{ id: string; isFile: boolean }> = candidates();
	if (options?.ordered) {
		const list = await Array.fromAsync(candidates());
		const withMtime = await Promise.all(
			list.map(async (entry) => {
				try {
					const st = await fs.promises.lstat(/* turbopackIgnore: true */ chatFile(entry.id));
					return { ...entry, mtimeMs: st.mtimeMs };
				} catch {
					return { ...entry, mtimeMs: 0 };
				}
			}),
		);
		withMtime.sort((a, b) => b.mtimeMs - a.mtimeMs || (a.id > b.id ? -1 : a.id < b.id ? 1 : 0));
		entries = withMtime;
	}
	for await (const { id, isFile } of entries) {
		signal.throwIfAborted();
		yield isFile && /^[A-Za-z0-9_-]+$/.test(id) ? await readEvidenceFile(id, maxFileBytes, signal) : null;
	}
}

async function readEvidenceFile(id: string, maxFileBytes: number, signal: AbortSignal): Promise<ChatRecord | null> {
	try {
		const file = await fs.promises.open(/* turbopackIgnore: true */ chatFile(id), fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
		try {
			const stat = await file.stat();
			if (!stat.isFile() || stat.size > maxFileBytes) return null;
			const bytes = Buffer.allocUnsafe(stat.size + 1);
			let length = 0;
			while (length < bytes.length) {
				signal.throwIfAborted();
				const { bytesRead } = await file.read(bytes, length, bytes.length - length, length);
				if (!bytesRead) break;
				length += bytesRead;
			}
			// Store writes normally rename. An in-place change in length is not
			// a complete observation and must not grow an unbounded allocation.
			if (length !== stat.size) return null;
			signal.throwIfAborted();
			const record = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length))) as ChatRecord | null;
			if (!record || record.id !== id || typeof record.title !== "string" || typeof record.createdAt !== "string" ||
				typeof record.updatedAt !== "string" || !Array.isArray(record.messages) ||
				(record.version !== undefined && (!Number.isInteger(record.version) || record.version < 1 || record.version > CURRENT_CHAT_VERSION))) return null;
			return record;
		} finally {
			await file.close();
		}
	} catch {
		signal.throwIfAborted();
		return null;
	}
}

/** M11 (docs/android/m11-plan.md Q4, owner: in-memory cache): the list used to
 *  read and parse EVERY chat file on every call (the sidebar asks several times a
 *  turn). A summary is now kept per file on globalThis (shared across Next route
 *  bundles) and reused while the file's mtime, size, and inode are unchanged;
 *  our own writes and deletes drop the entry, so only a foreign in-place edit
 *  that keeps both mtime and size could go unseen. No file-format change. */
interface SummaryCacheEntry {
	readonly mtimeMs: number;
	readonly size: number;
	readonly ino: number;
	readonly summary: ChatSummary | null;
}

const SUMMARY_CACHE_KEY = Symbol.for("lh.chatSummaryCache.v1");
function summaryCache(): Map<string, SummaryCacheEntry> {
	const g = globalThis as Record<symbol, Map<string, SummaryCacheEntry> | undefined>;
	return (g[SUMMARY_CACHE_KEY] ??= new Map());
}

export interface ChatFileStat {
	readonly mtimeMs: number;
	readonly size: number;
	readonly ino: number;
}

export interface ChatScanResult {
	summaries: ChatSummary[];
	stats: Map<string, ChatFileStat>;
	/** Freshly parsed course chat records from cache misses in this scan, so callers avoid a second read+parse. */
	freshCourseRecords: Map<string, StoredChatRecord>;
}

const sortByUpdatedAtDesc = (a: ChatSummary, b: ChatSummary) => (b.updatedAt > a.updatedAt ? 1 : b.updatedAt < a.updatedAt ? -1 : 0);

function pruneSummaryCache(cache: Map<string, SummaryCacheEntry>, presentFiles: ReadonlySet<string>): void {
	const prefix = PATHS.chats.endsWith(path.sep) ? PATHS.chats : `${PATHS.chats}${path.sep}`;
	for (const key of [...cache.keys()]) {
		if (key.startsWith(prefix) && !presentFiles.has(key)) cache.delete(key);
	}
}

/** Single-pass synchronous scan: stats each file once, updates the process-wide summary cache,
 *  and returns the measured stats + freshly parsed course records so course evidence never re-stats or re-reads. */
export function scanChats(): ChatScanResult {
	const stats = new Map<string, ChatFileStat>();
	const freshCourseRecords = new Map<string, StoredChatRecord>();
	const cache = summaryCache();
	try {
		let files: string[];
		try {
			files = fs.readdirSync(/* turbopackIgnore: true */ PATHS.chats);
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code === "ENOENT") {
				pruneSummaryCache(cache, new Set());
				return { summaries: [], stats, freshCourseRecords };
			}
			throw err;
		}
		const presentFiles = new Set<string>();
		const out: ChatSummary[] = [];
		for (const f of files) {
			if (!f.endsWith(".json")) continue;
			const id = f.slice(0, -5);
			let file: string;
			try {
				file = chatFile(id);
			} catch {
				continue;
			}
			presentFiles.add(file);
			let st: fs.Stats;
			try {
				st = fs.statSync(/* turbopackIgnore: true */ file);
			} catch {
				cache.delete(file);
				continue; // vanished between readdir and stat
			}
			const statKey: ChatFileStat = { mtimeMs: st.mtimeMs, size: st.size, ino: st.ino };
			stats.set(id, statKey);
			let hit = cache.get(file);
			if (!hit || hit.mtimeMs !== st.mtimeMs || hit.size !== st.size || hit.ino !== st.ino) {
				const record = chatStore.getChat(id);
				if (record?.course) freshCourseRecords.set(id, record);
				hit = { ...statKey, summary: record ? summarize(record) : null };
				cache.set(file, hit);
			}
			// a copy, so a caller that decorates its list never edits the cache
			if (hit.summary) out.push({ ...hit.summary });
		}
		pruneSummaryCache(cache, presentFiles);
		out.sort(sortByUpdatedAtDesc);
		return { summaries: out, stats, freshCourseRecords };
	} catch {
		return { summaries: [], stats, freshCourseRecords };
	}
}

const ASYNC_SCAN_CONCURRENCY = 16;

/** Bounded-parallel async twin of scanChats() for SSR/route handlers: runs stat + cold file reads across libuv's thread pool. */
export async function scanChatsAsync(): Promise<ChatScanResult> {
	const stats = new Map<string, ChatFileStat>();
	const freshCourseRecords = new Map<string, StoredChatRecord>();
	const cache = summaryCache();
	try {
		let files: string[];
		try {
			files = await fs.promises.readdir(/* turbopackIgnore: true */ PATHS.chats);
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code === "ENOENT") {
				pruneSummaryCache(cache, new Set());
				return { summaries: [], stats, freshCourseRecords };
			}
			throw err;
		}
		const items: Array<{ id: string; file: string }> = [];
		const presentFiles = new Set<string>();
		for (const f of files) {
			if (!f.endsWith(".json")) continue;
			const id = f.slice(0, -5);
			let file: string;
			try {
				file = chatFile(id);
			} catch {
				continue;
			}
			presentFiles.add(file);
			items.push({ id, file });
		}
		const out: ChatSummary[] = [];
		let next = 0;
		const worker = async () => {
			for (;;) {
				const idx = next++;
				const item = items[idx];
				if (!item) return;
				let st: fs.Stats;
				try {
					st = await fs.promises.stat(/* turbopackIgnore: true */ item.file);
				} catch {
					cache.delete(item.file);
					continue;
				}
				const statKey: ChatFileStat = { mtimeMs: st.mtimeMs, size: st.size, ino: st.ino };
				stats.set(item.id, statKey);
				let hit = cache.get(item.file);
				if (!hit || hit.mtimeMs !== st.mtimeMs || hit.size !== st.size || hit.ino !== st.ino) {
					let record: StoredChatRecord | null = null;
					try {
						const raw = await fs.promises.readFile(/* turbopackIgnore: true */ item.file, "utf-8");
						const stored = parseStoredChat(item.id, raw);
						record = stored && publicChat(stored);
					} catch {
						record = null;
					}
					if (record?.course) freshCourseRecords.set(item.id, record);
					hit = { ...statKey, summary: record ? summarize(record) : null };
					cache.set(item.file, hit);
				}
				if (hit.summary) out.push({ ...hit.summary });
			}
		};
		await Promise.all(Array.from({ length: Math.min(ASYNC_SCAN_CONCURRENCY, items.length) }, worker));
		pruneSummaryCache(cache, presentFiles);
		out.sort(sortByUpdatedAtDesc);
		return { summaries: out, stats, freshCourseRecords };
	} catch {
		return { summaries: [], stats, freshCourseRecords };
	}
}

function listChats(projectMessages?: (record: StoredChatRecord) => readonly LhMessage[]): ChatSummary[] {
	// A projected list (upstream) reads every record fresh: the cache holds only the record's own projection.
	if (projectMessages) {
		try {
			return fs.readdirSync(/* turbopackIgnore: true */ PATHS.chats)
				.filter((f) => f.endsWith(".json"))
				.map((f) => getChat(f.slice(0, -5)))
				.filter((r): r is StoredChatRecord => r !== null)
				.map((record) => summarize(record, projectMessages))
				.filter((s): s is ChatSummary => s !== null)
				.sort(sortByUpdatedAtDesc);
		} catch {
			return [];
		}
	}
	return scanChats().summaries;
}

/** Persist the full native message list (the record IS the agent state —
 *  Wave B: replay is state.messages = record.messages). SILENT by the
 *  events law — see the SILENCE LAW comment at createChat. */
function saveMessages(id: string, messages: LhMessage[], options?: ChatWriteOptions): void {
	const record = getStoredChat(id);
	if (!record) throw new Error(`Chat not found: ${id}`);
	// Invalidate a synchronized prefix on rewrite/truncation or compaction.
	// Ordinary write-ahead append keeps it eligible until runtime verifies
	// the actual projection and invalidates before mutating the native session.
	const count = record.antigravityResume?.messageCount;
	if (count !== undefined && (messages.length < count ||
		JSON.stringify(messages.slice(0, count)) !== JSON.stringify(record.messages.slice(0, count)) ||
		messages.slice(count).some(m => m.role === "custom" && m.customType === "compaction"))) {
		delete record.antigravityResume;
	}
	// Side-delivery watermarks are part of the appended native entries,
	// so input + updates commit together without mutating thread history.
	const hasSideResume = record.sideChats?.some(thread => thread.antigravityResume) ?? false;
	if (hasSideResume && (messages.length < record.messages.length || JSON.stringify(messages.slice(0, record.messages.length)) !== JSON.stringify(record.messages) || messages.slice(record.messages.length).some(m => m.role === "custom" && m.customType === "compaction"))) {
		for (const thread of record.sideChats ?? []) delete thread.antigravityResume;
	}
	record.messages = messages;
	record.updatedAt = new Date().toISOString();
	writeChat(record, options?.nativeSettlement === true);
}

/** Persist only a verified native reference, never a transcript or prompt.
 * Silent and not conversation activity. Invalidating is a synchronous write
 * barrier before the native runtime can mutate its session. */
function saveAntigravityResume(id: string, reference?: AntigravityResumeReference): void {
	const record = getStoredChat(id);
	if (!record) throw new Error(`Chat not found: ${id}`);
	if (reference) {
		if (!validAntigravityResume(reference, record.messages.length)) throw new Error("Invalid Antigravity resume reference");
		record.antigravityResume = { sessionId: reference.sessionId, messageCount: reference.messageCount, fingerprint: reference.fingerprint };
	} else {
		if (!record.antigravityResume) return;
		delete record.antigravityResume;
	}
	// In particular, a Windows sharing violation must refuse native
	// mutation rather than proceed after a non-atomic in-place cache clear.
	writeChat(record, true);
}

/** A synchronous read/merge/write keeps concurrent worker and turn writes from losing snapshots. */
function saveImageSnapshot(id: string, snapshotId: string, image: ImageSnapshot): void {
	if (!/^[a-f0-9]{64}$/.test(snapshotId) || createHash("sha256").update(Buffer.from(image.data, "base64")).digest("hex") !== snapshotId) {
		throw new Error("Invalid image snapshot identity");
	}
	const record = getStoredChat(id);
	if (!record) throw new Error(`Chat not found: ${id}`);
	if (record.imageSnapshots?.[snapshotId]) return;
	record.imageSnapshots = { ...record.imageSnapshots, [snapshotId]: {
		mimeType: image.mimeType, data: image.data, width: image.width, height: image.height,
	} };
	writeChat(record);
}

/** Append one usage entry to the record's turn log — idempotent per
 * turn id: each REQUEST carries its own id, so a replay of the same turn's
 * persist appends once, while continuation turns (which share a response
 *  message id) each keep their usage. */
function appendTurnUsage(id: string, entry: TurnUsage, options?: ChatWriteOptions): void {
	const record = getStoredChat(id);
	if (!record) throw new Error(`Chat not found: ${id}`);
	record.turns = record.turns?.some((t) => t.id === entry.id)
		? record.turns
		: [...(record.turns ?? []), entry];
	writeChat(record, options?.nativeSettlement === true);
}

/** Append one extraction-run usage entry to the record's extractions
 * log — idempotent per startedAt: a retry that reaches the append twice
 * (abort replays) does not double-count spend. */
function appendExtractionUsage(id: string, entry: ExtractionRunUsage): void {
	const record = getStoredChat(id);
	if (!record) throw new Error(`Chat not found: ${id}`);
	record.extractions = record.extractions?.some((r) => r.startedAt === entry.startedAt)
		? record.extractions
		: [...(record.extractions ?? []), entry];
	writeChat(record);
}

/** Append one question/answer to a margin thread, creating the thread when it is new — idempotent per entry id. Silent
 * and updatedAt-preserving, like the usage logs: a side thread is not conversation activity. */
function appendClarifyEntry(id: string, thread: Pick<ClarifyThread, "id" | "anchor" | "quote">, entry: ClarifyEntry): void {
	const record = getChat(id);
	if (!record) throw new Error(`Chat not found: ${id}`);
	const threads = record.clarifyThreads ?? [];
	const existing = threads.find((t) => t.id === thread.id);
	if (existing?.entries.some((e) => e.id === entry.id)) return;
	record.clarifyThreads = existing
		? threads.map((t) => (t.id === thread.id ? { ...t, entries: [...t.entries, entry] } : t))
		: [...threads, { id: thread.id, anchor: thread.anchor, quote: thread.quote, startedAt: entry.at, entries: [entry] }];
	writeChat(record);
}

/** Persist the per-chat model/thinking settings — replace-whole (the
 * picker sends the complete object; absent = config defaults). */
function saveSettings(id: string, settings: ChatSettings): void {
	const record = getStoredChat(id);
	if (!record) throw new Error(`Chat not found: ${id}`);
	// Like saveTree: a settings tweak is not conversation activity, so it
	// deliberately does NOT bump updatedAt (sidebar order must not churn).
	// A picker change does not mutate any native session or canonical prefix.
	// The next native use must still prove the reference against its selection.
	record.settings = settings;
	writeChat(record);
}

/** Rename a session (the header's click-to-edit title, 2026-09-17). Like
 * saveSettings, a rename is NOT conversation activity: updatedAt stays put
 * so sidebar order never churns. Same fallback as createChat — the empty
 * string becomes "Untitled session" (the API gate rejects it first; this
 * is the honest floor for any other caller). */
function renameChat(id: string, title: string): ChatRecord {
	const record = getStoredChat(id);
	if (!record) throw new Error(`Chat not found: ${id}`);
	record.title = title.trim() || "Untitled session";
	writeChat(record);
	emit("chats-changed", {});
	return publicChat(record);
}

/** Delete the session record file entirely (session-deletion wave 6,
 *  owner 2026-09-22). False when the id is unknown — the route turns that
 *  into a 404. The record's graph traces and jobs are the route's
 *  choreography (core/graph-deletion.ts), not the store's. */
function deleteChat(id: string): boolean {
	try {
		const file = chatFile(id);
		fs.unlinkSync(file);
		summaryCache().delete(file);
		removeLeftoverTemps(file);
		emit("chats-changed", {}); // only a real removal — the present-entry law
		return true;
	} catch {
		return false; // never existed, already deleted, or unreadable — same answer
	}
}

/** Persist the session plan tree (plan tools call this in execute). */
function saveTree(id: string, tree: PlanTree): void {
	const record = getStoredChat(id);
	if (!record) throw new Error(`Chat not found: ${id}`);
	record.tree = tree;
	// Deliberately does NOT bump updatedAt: tree mutations piggyback on the
	// turn's saveMessages, and sidebar ordering shouldn't churn on tree edits.
	writeChat(record);
}

/** Side-question threads (2026-11-02): one synchronous read-modify-write,
 *  so a concurrent turn's saveMessages (which re-reads the record) never
 *  loses a thread and a thread write never loses messages. Null when the
 *  chat is gone (a side answer finishing after session deletion). Silent
 *  and not conversation activity, like saveSettings. */
function updateSideChats(id: string, update: (threads: SideChatThread[]) => SideChatThread[], options?: ChatWriteOptions): SideChatThread[] | null {
	const record = getStoredChat(id);
	if (!record) return null;
	const previous = record.sideChats ?? [];
	const next = update(previous.map(thread => structuredClone(publicSide(thread)))).map(publicSide);
	const stored = next.map(thread => {
		const old = previous.find(entry => entry.id === thread.id);
		const ref = old?.antigravityResume;
		return ref && JSON.stringify(thread.anchor) === JSON.stringify(old!.anchor) && thread.createdAt === old!.createdAt && JSON.stringify(thread.messages.slice(0, ref.messageCount)) === JSON.stringify(old!.messages.slice(0, ref.messageCount))
			? { ...thread, antigravityResume: ref } : thread;
	});
	if (stored.length > 0) record.sideChats = stored;
	else delete record.sideChats;
	writeChat(record, options?.nativeSettlement === true);
	return next;
}

function getSideAntigravityResume(id: string, threadId: string): AntigravityResumeReference | undefined {
	return getStoredChat(id)?.sideChats?.find(thread => thread.id === threadId)?.antigravityResume;
}

function saveSideAntigravityResume(id: string, thread: SideChatThread, expected: AntigravityResumeReference | undefined, reference?: AntigravityResumeReference, messages?: SideChatThread["messages"]): void {
	const record = getStoredChat(id);
	const stored = record?.sideChats?.find(entry => entry.id === thread.id);
	if (!record || !stored || stored.createdAt !== thread.createdAt || JSON.stringify(stored.anchor) !== JSON.stringify(thread.anchor) || JSON.stringify(stored.messages) !== JSON.stringify(thread.messages) || !sameAntigravityResume(stored.antigravityResume, expected)) throw new Error("Native side thread or reference changed or was removed");
	// Optional settlement replacement shares this exact compare-and-save
	// barrier with the private ref, without overwriting the live open flag.
	if (messages) stored.messages = messages;
	if (reference) {
		if (!validAntigravityResume(reference, stored.messages.length)) throw new Error("Invalid Antigravity resume reference");
		stored.antigravityResume = { sessionId: reference.sessionId, messageCount: reference.messageCount, fingerprint: reference.fingerprint };
	} else delete stored.antigravityResume;
	writeChat(record, true);
}

export const chatStore: ChatStore = {
	createChat,
	getChat,
	listChats,
	saveAntigravityResume,
	saveMessages,
	saveImageSnapshot,
	saveTree,
	saveSettings,
	renameChat,
	deleteChat,
	appendTurnUsage,
	appendExtractionUsage,
	appendClarifyEntry,
	updateSideChats,
	getSideAntigravityResume,
	saveSideAntigravityResume,
};
