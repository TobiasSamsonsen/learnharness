/** A pure text function that keeps its last `limit` answers: a session shows, counts and replays the same texts many times. */
export function remember(fn: (text: string) => string, limit = 500): (text: string) => string {
	const known = new Map<string, string>();
	return (text) => {
		const kept = known.get(text);
		if (kept !== undefined) return kept;
		const answer = fn(text);
		// the oldest goes first; a text still streaming in only pushes out others like it
		if (known.size >= limit) known.delete(known.keys().next().value!);
		known.set(text, answer);
		return answer;
	};
}
