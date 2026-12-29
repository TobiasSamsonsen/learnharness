/**
 * While the on-screen keyboard is open on a phone, the bottom bar steps aside (globals.css, `data-lh-typing`): the page has
 * half its height left, and the bar would take a fifth of that from what is being written.
 *
 * The Android app and Chrome with a resized page only say that the window got lower. So: a field that takes text has the
 * focus, and the window is clearly lower than it has been at this width.
 */

/** Less than this (px) is a browser's address bar, not a keyboard. */
const KEYBOARD_MIN = 120;

const NO_TEXT = new Set(["button", "checkbox", "color", "file", "image", "radio", "range", "reset", "submit"]);

export function takesText(el: Element | null): boolean {
	if (!el) return false;
	if (el.tagName === "INPUT") return !NO_TEXT.has((el.getAttribute("type") ?? "text").toLowerCase());
	return el.tagName === "TEXTAREA" || (el as HTMLElement).isContentEditable === true;
}

/** Remembers the tallest window seen at each width in a row. Pure but for that memory. */
export function createKeyboardRoom(): (width: number, height: number, typing: boolean) => boolean {
	let at = 0;
	let tallest = 0;
	return (width, height, typing) => {
		if (width !== at) { at = width; tallest = 0; }
		tallest = Math.max(tallest, height);
		return typing && tallest - height > KEYBOARD_MIN;
	};
}

/** Keeps the mark on the root up to date; returns its cleanup. */
export function markKeyboard(): () => void {
	if (!window.matchMedia?.("(pointer: coarse)").matches) return () => {};
	const root = document.documentElement;
	const open = createKeyboardRoom();
	const sync = () => { root.toggleAttribute("data-lh-typing", open(window.innerWidth, window.innerHeight, takesText(document.activeElement))); };
	sync();
	window.addEventListener("resize", sync);
	document.addEventListener("focusin", sync);
	return () => {
		window.removeEventListener("resize", sync);
		document.removeEventListener("focusin", sync);
		root.removeAttribute("data-lh-typing");
	};
}
