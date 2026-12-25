import type { FileShas, SyncAction } from "../../core/sync-plan.ts";
import { MAX_SILENT_DELETES, courseLoss, factsOf, itemKeyOf, mainItem, moreComplete, type HeldItem, type SyncItemKind } from "../../core/sync-setup.ts";

/**
 * GitHub sync, the guard (owner, 2026-12-26): which of a round's actions must
 * wait for the learner. Held back, on both sides, are
 *
 *   - a course that would lose skills, units or exam weights, here or in the repo;
 *   - the deletion of a course;
 *   - the deletion of more than MAX_SILENT_DELETES sessions at once.
 *
 * Everything else in the round goes on. Pure over what the round has read.
 */

export interface GuardInput {
	plan: readonly SyncAction[];
	local: FileShas;
	remote: FileShas;
	/** This device's file as text, or null. */
	readLocal: (path: string) => string | null;
	/** The repo's file as text, or null when it is not there or was not fetched. */
	readRemote: (path: string) => string | null;
	/** What merging this file would give, or null when the merge leaves it alone. */
	merged: (path: string) => string | null;
	/** What was held before: a deletion once held stays held until it is answered, also when others of its batch were settled. */
	before: readonly HeldItem[];
	/** Versions the learner has already approved sending. */
	allowed: Readonly<Record<string, string>>;
	at: string;
}

const deletes = (a: SyncAction): boolean => a.kind === "delete-local" || a.kind === "delete-remote";

/** Session deletions in this plan that need an answer: the whole batch when it is large, plus what was held before. */
function heldChatDeletes(plan: readonly SyncAction[], before: readonly HeldItem[]): Set<string> {
	const held = new Set(before.map((h) => h.key));
	const out = new Set<string>();
	for (const kind of ["delete-local", "delete-remote"] as const) {
		const keys = plan.flatMap((a) => {
			const item = a.kind === kind ? mainItem(a.path) : null;
			return item?.kind === "chat" ? [item.key] : [];
		});
		for (const key of keys) if (keys.length > MAX_SILENT_DELETES || held.has(key)) out.add(key);
	}
	return out;
}

/** The repo files the guard must see that the round itself does not need: the versions a push or a deletion would replace. */
export function guardReads(plan: readonly SyncAction[], before: readonly HeldItem[]): string[] {
	const chats = heldChatDeletes(plan, before);
	return plan.flatMap((a) => {
		const item = mainItem(a.path);
		if (!item) return [];
		if (item.kind === "course") return a.kind === "push" || a.kind === "delete-remote" ? [a.path] : [];
		return a.kind === "delete-remote" && chats.has(item.key) ? [a.path] : [];
	});
}

export function stampOf(local: string | undefined, remote: string | undefined): string {
	return `${local ?? "none"}:${remote ?? "none"}`;
}

/** The items to hold, and the paths of this plan that belong to them. */
export function holdBack(i: GuardInput): { held: HeldItem[]; paths: Set<string> } {
	const held: HeldItem[] = [];
	const paths = new Set<string>();
	const hold = (path: string, kind: SyncItemKind, key: string, reason: string) => {
		const l = i.readLocal(path);
		const r = i.readRemote(path);
		const device = l === null ? null : factsOf(kind, l);
		const repo = r === null ? null : factsOf(kind, r);
		held.push({
			key,
			kind,
			title: (device ?? repo)?.title ?? key,
			reason,
			device,
			repo,
			recommended: device && repo ? moreComplete(kind, device, repo) : null,
			at: i.before.find((h) => h.key === key)?.at ?? i.at,
			stamp: stampOf(i.local[path], i.remote[path]),
		});
		paths.add(path);
	};

	const chats = heldChatDeletes(i.plan, i.before);
	const deleted = new Set<string>();
	for (const a of i.plan) {
		const item = mainItem(a.path);
		if (!item) continue;
		if (deletes(a)) {
			if (item.kind === "chat" && !chats.has(item.key)) continue;
			const where = a.kind === "delete-local" ? "It was deleted from the repo, so the sync would delete it on this device too." : "It was deleted on this device, so the sync would delete it from the repo too.";
			hold(a.path, item.kind, item.key, where);
			deleted.add(item.key);
			continue;
		}
		if (item.kind !== "course" || !(a.kind === "push" || a.kind === "pull" || a.kind === "merge")) continue;
		if (a.kind === "push" && i.allowed[a.path] === i.local[a.path]) continue;
		const l = i.readLocal(a.path);
		const r = i.readRemote(a.path);
		const result = a.kind === "push" ? l : a.kind === "pull" ? r : i.merged(a.path);
		if (result === null) continue; // a new course (nothing to lose), or left alone by the merge
		const here = l === null ? null : courseLoss(l, result);
		const there = r === null ? null : courseLoss(r, result);
		if (here) hold(a.path, "course", item.key, `The sync would remove ${here} from it on this device.`);
		else if (there) hold(a.path, "course", item.key, `The sync would remove ${there} from it in the repo.`);
	}
	// what belongs to a held deletion (its sketches, sources, notes) waits with it
	for (const a of i.plan) if (deletes(a) && deleted.has(itemKeyOf(a.path) ?? "")) paths.add(a.path);
	return { held, paths };
}
