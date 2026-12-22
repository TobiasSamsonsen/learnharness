package dev.learnharness.android

/**
 * The connected computer's lines on `window.lhAndroid`:
 *   page -> shell:
 *     "companion probe"
 *     "companion connect-pin <host> <port> <pin>"
 *     "companion connect-token <host> <port> <token>"
 *     "companion disconnect"
 *   shell -> page:
 *     "companion status <connected|local> <host-or-dash> <port>"
 *     "companion error <message>"
 */
sealed interface CompanionOp {
	data object Probe : CompanionOp
	data class ConnectPin(val host: String, val port: Int, val pin: String) : CompanionOp
	data class ConnectToken(val host: String, val port: Int, val token: String) : CompanionOp
	data object Disconnect : CompanionOp
}

object CompanionWire {
	const val DEFAULT_PORT = 43123

	fun isCompanion(line: String): Boolean = line.trimStart().startsWith("companion ")

	fun parse(line: String): CompanionOp? {
		val parts = line.trim().split(Regex("\\s+"))
		if (parts.size < 2 || parts[0] != "companion") return null
		return when (parts[1]) {
			"probe" -> if (parts.size == 2) CompanionOp.Probe else null
			"disconnect" -> if (parts.size == 2) CompanionOp.Disconnect else null
			"connect-pin" -> {
				if (parts.size != 5) return null
				val host = parts[2]
				val port = parts[3].toIntOrNull() ?: return null
				val pin = parts[4]
				if (host.isBlank() || port !in 1..65535 || !Regex("^\\d{6}$").matches(pin)) return null
				CompanionOp.ConnectPin(host, port, pin)
			}
			"connect-token" -> {
				if (parts.size != 5) return null
				val host = parts[2]
				val port = parts[3].toIntOrNull() ?: return null
				val token = parts[4]
				if (host.isBlank() || port !in 1..65535 || token.length < 16) return null
				CompanionOp.ConnectToken(host, port, token)
			}
			else -> null
		}
	}

	fun statusLine(connected: Boolean, lastHost: String?, lastPort: Int = DEFAULT_PORT): String {
		val mode = if (connected) "connected" else "local"
		val host = lastHost?.trim()?.takeIf { it.isNotEmpty() } ?: "-"
		val port = if (lastPort in 1..65535) lastPort else DEFAULT_PORT
		return "companion status $mode $host $port"
	}

	/** What to say when the computer answered but did not let this tablet in: its own words when it gave some. */
	fun refused(code: Int, body: String): String =
		Regex(""""error"\s*:\s*"([^"]+)"""").find(body)?.groupValues?.get(1) ?: "The computer did not let this tablet in ($code)."

	fun unreachable(host: String): String =
		"No answer from $host. Check that pairing is on there, that both are on the same Wi-Fi, and that the computer's firewall lets LearnHarness in."

	const val NO_PERMISSION = "LearnHarness may not reach other devices on your network. Allow it in this app's permissions in the Android settings, then try again."

	/** Android 17 keeps an app off the local network until the learner allows it; the tablet itself is always reachable. */
	fun needsPermission(sdk: Int, host: String): Boolean = sdk >= 37 && host != "localhost" && !host.startsWith("127.")

	fun errorLine(message: String): String = "companion error ${message.replace('\n', ' ').trim()}"
}
