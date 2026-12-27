/**
 * GitHub sync, setting it up and keeping it from doing harm (owner,
 * 2026-12-26). PURE, browser-safe: what an ITEM is (one course or one session
 * with everything that belongs to it), what is worth knowing about a version
 * of it, which of two versions is the more complete, when a round would take
 * something away, and the plain sentences the setup's review step shows.
 *
 * The rule behind all of it: a newer file is not a better file. Opening a
 * course stamps it as changed, so "newest wins" let an old copy of a course
 * replace the real one. Setup therefore asks, and later rounds hold back
 * anything that would shrink a course or delete much.
 */

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

export type SyncItemKind = "course" | "chat";
/** Whose version: this device's, or the repo's. */
export type SyncSide = "device" | "repo";

/** One version of a course or session, as far as a person needs it to choose. */
export interface SyncFacts {
	title: string;
	updatedAt: string | null;
	/** Courses. */
	skills?: number;
	units?: number;
	weights?: number;
	/** Courses, in the setup only: when a session of the course was last used on that side. */
	lastSession?: string | null;
	/** Sessions. */
	messages?: number;
}

/** A round deletes at most this many sessions without asking (owner, 2026-12-26). */
export const MAX_SILENT_DELETES = 5;

const ID = "[A-Za-z0-9_-]+";
const MAIN = new RegExp(`^(chats|courses)/(${ID})\\.json$`);
const OWNED = new RegExp(`^(?:sketches|materials|lecture-notes|papers|paper-attempts|cards|card-reviews)/(${ID})/`);

/** The course or session file itself: its id and kind. null for every other path. */
export function mainItem(path: string): { key: string; kind: SyncItemKind } | null {
	const m = MAIN.exec(path);
	return m ? { key: m[2] as string, kind: m[1] === "courses" ? "course" : "chat" } : null;
}

/** The id a path belongs to: the item itself, or its sketches, sources, notes and papers. null for shared files (graph, settings, prompts). */
export function itemKeyOf(path: string): string | null {
	return mainItem(path)?.key ?? OWNED.exec(path)?.[1] ?? null;
}

export const mainPath = (kind: SyncItemKind, key: string): string => `${kind === "course" ? "courses" : "chats"}/${key}.json`;

function parse(json: string | null): Obj | null {
	if (json === null) return null;
	try {
		const v = JSON.parse(json) as unknown;
		return isObj(v) ? v : null;
	} catch {
		return null;
	}
}

const skillsOf = (c: Obj): string[] => (Array.isArray(c.skills) ? c.skills.filter((s): s is string => typeof s === "string") : []);
const unitsOf = (c: Obj): number => (isObj(c.learningPath) && Array.isArray(c.learningPath.tracks) ? c.learningPath.tracks.length : 0);
const weightsOf = (c: Obj): number => (isObj(c.skillWeights) ? Object.keys(c.skillWeights).length : 0);

/** What to show about one version. An unreadable file still gets a line, so it is never hidden. */
export function factsOf(kind: SyncItemKind, json: string): SyncFacts {
	const o = parse(json);
	const title = str(o?.title) ?? (kind === "course" ? "Untitled course" : "Untitled session");
	const updatedAt = str(o?.updatedAt);
	if (kind === "chat") return { title, updatedAt, messages: Array.isArray(o?.messages) ? o.messages.length : 0 };
	return { title, updatedAt, skills: o ? skillsOf(o).length : 0, units: o ? unitsOf(o) : 0, weights: o ? weightsOf(o) : 0 };
}

/** The course a session belongs to, or null. */
export function courseOfChat(json: string): string | null {
	const o = parse(json);
	return isObj(o?.course) ? str(o.course.courseId) : null;
}

/**
 * The more complete of two versions, or null when neither clearly is: equal,
 * or each has something the other lacks. Never decided by which file is newer.
 */
export function moreComplete(kind: SyncItemKind, device: SyncFacts, repo: SyncFacts): SyncSide | null {
	const pairs: [number, number][] =
		kind === "chat"
			? [[device.messages ?? 0, repo.messages ?? 0]]
			: [
					[device.skills ?? 0, repo.skills ?? 0],
					[device.units ?? 0, repo.units ?? 0],
					[device.weights ?? 0, repo.weights ?? 0],
				];
	const deviceMore = pairs.some(([d, r]) => d > r);
	const repoMore = pairs.some(([d, r]) => r > d);
	return deviceMore === repoMore ? null : deviceMore ? "device" : "repo";
}

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

function join(parts: readonly string[]): string {
	return parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

/** What a course would lose if `from` were replaced by `to`, as words ("9 skills and 3 units"); null when nothing. A file that cannot be read any more counts as losing everything. */
export function courseLoss(from: string, to: string): string | null {
	const f = parse(from);
	if (!f) return null;
	const t = parse(to) ?? {};
	const kept = new Set(skillsOf(t));
	const skills = skillsOf(f).filter((s) => !kept.has(s)).length;
	const units = Math.max(0, unitsOf(f) - unitsOf(t));
	const weights = Math.max(0, weightsOf(f) - weightsOf(t));
	const parts = [skills > 0 && plural(skills, "skill"), units > 0 && plural(units, "unit"), weights > 0 && plural(weights, "exam weight")].filter((p): p is string => !!p);
	return parts.length > 0 ? join(parts) : null;
}

/** Something a round left alone on both sides until the learner has answered. */
export interface HeldItem {
	key: string;
	kind: SyncItemKind;
	title: string;
	/** One sentence: what the sync would have done. */
	reason: string;
	/** null: that side no longer has it. */
	device: SyncFacts | null;
	repo: SyncFacts | null;
	recommended: SyncSide | null;
	/** ISO: first held. */
	at: string;
	/** Both versions as they were shown; an answer about other versions is refused. */
	stamp: string;
}

export interface LeftOutItem {
	key: string;
	kind: SyncItemKind;
	title: string;
}

/** A replaced or removed course or session that can be brought back. */
export interface SyncBackup {
	id: string;
	at: string;
	key: string;
	kind: SyncItemKind;
	facts: SyncFacts;
	/** This device holds the item now, so restoring replaces that version (which is backed up first). */
	present: boolean;
}

// ─── Setup ─────────────────────────────────────────────────────────────────

export interface CompareItem {
	key: string;
	kind: SyncItemKind;
	title: string;
	/** device/repo: only there. */
	state: "same" | "differs" | "device" | "repo";
	device: SyncFacts | null;
	repo: SyncFacts | null;
	recommended: SyncSide | null;
	/** Only on this device, and the repo had it once: when it was deleted there. */
	deletedAt: string | null;
}

export interface SetupComparison {
	repo: string;
	/** Both sides as they were compared. The setup refuses to run on anything else. */
	fingerprint: string;
	emptyRepo: boolean;
	items: CompareItem[];
	/** The files that are not a course or session. */
	settings: "same" | "differs" | "device" | "repo" | "none";
	/** The knowledge graph's files differ or exist on one side only. */
	graph: "same" | "differs" | "device" | "repo" | "none";
	/** Everything else (sketches, notes, sources, prompts): how many only here, only there, and different. */
	files: { device: number; repo: number; differs: number };
}

export type SetupMode = "repo" | "combine";
/** Per item id. A differing item takes a side; an item only on this device is sent or left out. */
export type SetupChoice = SyncSide | "send" | "leave";
export type SetupChoices = Readonly<Record<string, SetupChoice>>;

/** Items the learner has to decide before a combine can run. */
export function openChoices(c: SetupComparison, choices: SetupChoices): CompareItem[] {
	return c.items.filter((i) => {
		const choice = choices[i.key];
		if (i.state === "differs") return choice !== "device" && choice !== "repo";
		if (i.state === "device") return choice !== "send" && choice !== "leave";
		return false;
	});
}

const countItems = (items: readonly CompareItem[]): string => {
	const courses = items.filter((i) => i.kind === "course").length;
	const chats = items.length - courses;
	return join([courses > 0 && plural(courses, "course"), chats > 0 && plural(chats, "session")].filter((p): p is string => !!p));
};

/** The choice in numbers, for the picture: courses and sessions arriving here, sent to the repo, and put in Backups. */
export function setupCounts(c: SetupComparison, mode: SetupMode, choices: SetupChoices): { arriving: number; sent: number; backups: number } {
	const n = (state: CompareItem["state"], choice?: SetupChoice) => c.items.filter((i) => i.state === state && (choice === undefined || choices[i.key] === choice)).length;
	if (mode === "repo") return { arriving: n("repo") + n("differs"), sent: 0, backups: n("differs") + n("device") };
	return { arriving: n("repo") + n("differs", "repo"), sent: n("device", "send") + n("differs", "device"), backups: n("differs") };
}

export interface SetupReview {
	/** What happens on this device. */
	device: string[];
	/** What happens in the repo. */
	repo: string[];
	/** The button, saying what it does. */
	button: string;
}

const SETTINGS = "Shared settings, such as model choices, come from the repo. A copy of the old ones is kept in the app's data folder.";

/** The review step in plain sentences. Call it once every choice is made. */
export function reviewSetup(c: SetupComparison, mode: SetupMode, choices: SetupChoices): SetupReview {
	const of = (state: CompareItem["state"]) => c.items.filter((i) => i.state === state);
	const device: string[] = [];
	const repo: string[] = [];
	const incoming = of("repo");
	if (incoming.length > 0) device.push(`${countItems(incoming)} from the repo ${incoming.length === 1 ? "is" : "are"} added to this device.`);

	const others = (n: number): string => `${plural(n, "other file")} (sketches, notes, sources or prompts)`;
	if (c.files.repo > 0) device.push(`${others(c.files.repo)} from the repo ${c.files.repo === 1 ? "is" : "are"} added to this device.`);

	if (mode === "repo") {
		for (const i of of("differs")) device.push(`${i.title}: the repo's version is used. This device's version goes to Backups.`);
		for (const i of of("device")) device.push(`${i.title}: removed from this device, because the repo doesn't have it. It goes to Backups.`);
		if (c.settings === "differs" || c.settings === "repo") device.push(SETTINGS);
		if (c.graph !== "same" && c.graph !== "none") device.push("The knowledge graph becomes the repo's. A copy of the old one is kept in the app's data folder.");
		const replaced = c.files.device + c.files.differs;
		if (replaced > 0) device.push(`${others(replaced)} ${replaced === 1 ? "is" : "are"} replaced or removed to match the repo. A copy is kept in the app's data folder.`);
		if (device.length === 0) device.push("Your courses and sessions already match the repo.");
		repo.push("Nothing in the repo is changed.");
		return { device, repo, button: "Use the repo's data on this device" };
	}

	const sent: CompareItem[] = [];
	const left: CompareItem[] = [];
	for (const i of of("device")) (choices[i.key] === "send" ? sent : left).push(i);
	for (const i of of("differs")) {
		if (choices[i.key] === "repo") device.push(`${i.title}: the repo's version is used. This device's version goes to Backups.`);
		else repo.push(`${i.title}: this device's version replaces the repo's. The repo's version goes to Backups on this device.`);
	}
	const outgoing = [...sent, ...of("differs").filter((i) => choices[i.key] === "device")];
	if (sent.length > 0) repo.unshift(sent.length <= 5 ? `${join(sent.map((i) => i.title))} ${sent.length === 1 ? "is" : "are"} sent to the repo.` : `${countItems(sent)} are sent to the repo.`);
	if (left.length > 0) device.push(`${left.length <= 5 ? join(left.map((i) => i.title)) : countItems(left)} ${left.length === 1 ? "stays" : "stay"} on this device only.`);
	if (c.settings === "differs" || c.settings === "repo") device.push(SETTINGS);
	if (c.settings === "device") repo.push("Shared settings, such as model choices, are sent to the repo.");
	if (c.graph === "differs") device.push("The knowledge graph is combined, so nothing in it is lost from either side.");
	if (c.graph === "device") repo.push("The knowledge graph is sent to the repo.");
	if (c.graph === "repo") device.push("The knowledge graph from the repo is added to this device.");
	if (c.files.device > 0) repo.push(`${others(c.files.device)} ${c.files.device === 1 ? "is" : "are"} sent to the repo.`);
	if (c.files.differs > 0) device.push(`${others(c.files.differs)} ${c.files.differs === 1 ? "is" : "are"} different in the two places. The version you chose for the course or session is used, otherwise the repo's. What is replaced is kept in the app's data folder.`);
	repo.push("Nothing is deleted from the repo.");
	if (device.length === 0) device.push("Nothing on this device is changed.");
	return { device, repo, button: outgoing.length > 0 ? `${c.emptyRepo ? "Send" : "Combine and send"} ${countItems(outgoing)} to the repo` : "Combine and start syncing" };
}
