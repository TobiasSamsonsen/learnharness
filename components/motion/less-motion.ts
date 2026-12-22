/** The device asks for less motion: movements made in script stay out (styles answer by themselves, globals.css). */
export function lessMotion(): boolean {
	return typeof window !== "undefined" && (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);
}
