import * as fs from "node:fs";
import * as path from "node:path";
import type { HeldItem, LeftOutItem } from "../../core/sync-setup.ts";

/**
 * GitHub sync, what the learner decided and what still waits for them
 * (owner, 2026-12-26): `<syncDir>/choices.json`, this device only. It belongs
 * to one repo; choices made for another repo read as none.
 */
export interface SyncChoices {
	version: 1;
	repo: string;
	/** Courses and sessions that stay on this device: no round touches them on either side. */
	leftOut: LeftOutItem[];
	/** Held back by the last round, waiting for an answer. */
	held: HeldItem[];
	/** Repo path → the blob SHA of this device's version that the learner approved sending (a restored backup), so the guard does not ask again. */
	allowed: Record<string, string>;
}

const FILE = "choices.json";

export function readChoices(syncDir: string, repo: string): SyncChoices {
	const empty: SyncChoices = { version: 1, repo, leftOut: [], held: [], allowed: {} };
	let parsed: Partial<SyncChoices>;
	try {
		parsed = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ syncDir, FILE), "utf8")) as Partial<SyncChoices>;
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "ENOENT") return empty;
		// Unreadable is not "nothing chosen": carrying on would send what the learner left out.
		throw new Error("The file with this device's sync choices cannot be read. Set up sync again.");
	}
	if (parsed?.version !== 1 || parsed.repo !== repo) return empty;
	return { ...empty, leftOut: parsed.leftOut ?? [], held: parsed.held ?? [], allowed: parsed.allowed ?? {} };
}

export function writeChoices(syncDir: string, choices: SyncChoices): void {
	fs.mkdirSync(/* turbopackIgnore: true */ syncDir, { recursive: true });
	const file = path.join(/* turbopackIgnore: true */ syncDir, FILE);
	const tmp = `${file}.tmp`;
	fs.writeFileSync(/* turbopackIgnore: true */ tmp, `${JSON.stringify(choices, null, "\t")}\n`, "utf8");
	fs.renameSync(/* turbopackIgnore: true */ tmp, /* turbopackIgnore: true */ file);
}
