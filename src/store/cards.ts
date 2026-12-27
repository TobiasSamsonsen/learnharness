import * as fs from "node:fs";
import * as path from "node:path";
import { PATHS } from "../../config.ts";
import { mergeCardReviews, readCardReviews, readCardSet, type CardReview, type CardSet } from "../core/cards.ts";
import { writeFileAtomicSync } from "./atomic-write.ts";

/**
 * A course's cards on disk (docs/cards.md); all of it syncs.
 *
 *   cards/<courseId>/<skillId>.json         the cards of one skill
 *   card-reviews/<courseId>/<YYYY-MM>.json  a month of answers, by UTC month
 */

const SAFE_ID = /^[A-Za-z0-9_-]+$/;
type Kind = "cards" | "card-reviews";

function folder(kind: Kind, courseId: string): string {
	if (!SAFE_ID.test(courseId)) throw new Error(`invalid course id: ${courseId}`);
	return path.join(/* turbopackIgnore: true */ PATHS.data, kind, courseId);
}
function fileOf(kind: Kind, courseId: string, name: string): string {
	if (!SAFE_ID.test(name)) throw new Error(`invalid id: ${name}`);
	return path.join(/* turbopackIgnore: true */ folder(kind, courseId), `${name}.json`);
}
function readJson(file: string): unknown {
	try {
		return JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ file, "utf8"));
	} catch {
		return null;
	}
}
function files(kind: Kind, courseId: string): string[] {
	try {
		return fs.readdirSync(/* turbopackIgnore: true */ folder(kind, courseId)).filter((n) => n.endsWith(".json")).map((n) => path.join(/* turbopackIgnore: true */ folder(kind, courseId), n));
	} catch {
		return [];
	}
}
function write(kind: Kind, courseId: string, name: string, value: unknown): void {
	fs.mkdirSync(/* turbopackIgnore: true */ folder(kind, courseId), { recursive: true });
	writeFileAtomicSync(fileOf(kind, courseId, name), JSON.stringify(value, null, "\t"));
}
const reviewsIn = (file: string): CardReview[] => readCardReviews((readJson(file) as { reviews?: unknown } | null)?.reviews);

export const cardStore = {
	sets: (courseId: string): CardSet[] => files("cards", courseId).flatMap((f) => readCardSet(readJson(f)) ?? []),
	set: (courseId: string, skillId: string): CardSet | null => (SAFE_ID.test(courseId) && SAFE_ID.test(skillId) ? readCardSet(readJson(fileOf("cards", courseId, skillId))) : null),
	saveSet: (set: CardSet) => write("cards", set.courseId, set.id, set),
	reviews: (courseId: string): CardReview[] => mergeCardReviews(files("card-reviews", courseId).flatMap(reviewsIn), []),
	/** Add one answer. One that is already there changes nothing. */
	addReview(courseId: string, review: CardReview): void {
		const month = new Date(review.at).toISOString().slice(0, 7);
		const had = reviewsIn(fileOf("card-reviews", courseId, month));
		if (had.some((r) => r.id === review.id)) return;
		write("card-reviews", courseId, month, { id: month, reviews: mergeCardReviews(had, [review]) });
	},
	/** Everything of a course (its deletion). */
	removeCourse(courseId: string): void {
		for (const kind of ["cards", "card-reviews"] as const) fs.rmSync(/* turbopackIgnore: true */ folder(kind, courseId), { recursive: true, force: true });
	},
};
