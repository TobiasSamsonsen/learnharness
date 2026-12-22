package dev.learnharness.android

/**
 * The page's theme on `window.lhAndroid` (owner, 2026-12-22; components/settings/appearance.tsx): `bars light` or `bars dark`,
 * sent when a page loads and when its theme changes. The status and navigation bars lie over the page, so their icons are dark
 * on a light page and white on a dark one. The shell's own screens (setup, sign-in, server down) are always dark.
 */
object BarsWire {
	fun isBars(line: String): Boolean = line.trimStart().startsWith("bars ")

	/** True for a light page, false for a dark one, null for anything else (ignored, like [UpdateWire]). */
	fun parse(line: String): Boolean? = when (line.trim()) {
		"bars light" -> true
		"bars dark" -> false
		else -> null
	}

	/** Dark icons only while a light page is what the bars lie over. */
	fun darkIcons(pageShown: Boolean, lightPage: Boolean): Boolean = pageShown && lightPage
}
