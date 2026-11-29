package dev.learnharness.android

/**
 * The Claude sign-in lines on `window.lhAndroid` (owner, 2026-11-29; components/claude-signin-popup.tsx). The page sends
 * `login probe` once (the shell answers `login ready`, so the page knows this app can open its sign-in screen, and checks the
 * sign-in), `login check` after a turn failed with "not signed in", and `login start` from the popup's "Sign in again". The shell
 * answers `login expired` when `claude auth status` says signed out, and `login done` after a sign-in started from the page.
 */
sealed interface LoginOp {
	data object Probe : LoginOp
	data object Check : LoginOp
	data object Start : LoginOp
}

object LoginWire {
	const val READY = "login ready"
	const val EXPIRED = "login expired"
	const val DONE = "login done"

	fun isLogin(line: String): Boolean = line.trimStart().startsWith("login ")

	/** The op a page line asks for, or null for anything else (an unknown verb is ignored, like [UpdateWire]). */
	fun parse(line: String): LoginOp? = when (line.trim()) {
		"login probe" -> LoginOp.Probe
		"login check" -> LoginOp.Check
		"login start" -> LoginOp.Start
		else -> null
	}

	/**
	 * Signed out according to the CLI's own `~/.claude/.credentials.json` (owner, 2026-11-29): no refresh token left. A refused refresh
	 * empties both tokens (the Tab, 2026-11-29). The shell reads the file instead of running `claude auth status`, because that
	 * command refreshes an expired access token itself (seen on the PC) and so could race the server's own `claude` into exactly
	 * this logout. A missing file is signed out; a blank one (caught mid-write) is not judged.
	 */
	fun signedOutByFile(text: String?): Boolean {
		if (text == null) return true
		if (text.isBlank()) return false
		return !Regex(""""refreshToken"\s*:\s*"[^"]+"""").containsMatchIn(text)
	}

	/** A check from the app coming back to the front runs at most this often; one the page asks for always runs. */
	const val CHECK_EVERY_MS = 60_000L

	fun checkDue(lastMs: Long, nowMs: Long, asked: Boolean): Boolean = asked || nowMs - lastMs >= CHECK_EVERY_MS
}
