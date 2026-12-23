/** "15 Dec", with the year when it is another one. Pure. */
export function shortDate(iso: string, now = new Date()): string {
	const date = new Date(iso);
	return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}
