package dev.learnharness.android

import android.webkit.WebView
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature

/**
 * `window.lhAndroid` in the page (Android plan M10): `lhAndroid.postMessage(line)` carries the lines of [InkWire] (and, from M12,
 * the `speech` lines of [SpeechWire] and the `update` lines of [UpdateWire]) to the shell; the shell answers through `lhAndroid.onmessage` (the reply proxy). A WebMessageListener restricted to the
 * server's own origin and the main frame, exactly like `lhShell`: a sandboxed demo iframe (opaque origin) cannot reach it.
 */
class InkBridge(
	private val webView: WebView,
	private val frame: InkFrame,
	private val speech: SpeechBridge? = null,
	/** The `update` lines (the fork's update card): the op and a way to answer the page. */
	private val update: ((UpdateOp, (String) -> Unit) -> Unit)? = null,
	/** The `login` lines (the page's Claude sign-in popup, LoginWire.kt). */
	private val login: ((LoginOp, (String) -> Unit) -> Unit)? = null,
	/** The `companion` lines (PC ↔ Tablet live sync, CompanionWire.kt). */
	private val companion: ((CompanionOp, (String) -> Unit) -> Unit)? = null,
	/** The page's theme (BarsWire.kt): true for a light one. */
	private val lightPage: ((Boolean) -> Unit)? = null,
) {
	private var reply: JavaScriptReplyProxy? = null

	fun install(origin: String) {
		if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return
		WebViewCompat.removeWebMessageListener(webView, NAME)
		WebViewCompat.addWebMessageListener(webView, NAME, setOf(origin)) { _, message: WebMessageCompat, _, isMainFrame, proxy ->
			if (!isMainFrame) return@addWebMessageListener
			reply = proxy
			frame.send = { line -> reply?.postMessage(line) }
			val data = message.data.orEmpty()
			// the dictation lines of M12 step 6 share this channel; they are not ink
			if (SpeechWire.isSpeech(data)) {
				speech?.handle(data) { line -> reply?.postMessage(line) }
				return@addWebMessageListener
			}
			if (LoginWire.isLogin(data)) {
				LoginWire.parse(data)?.let { op -> login?.invoke(op) { line -> reply?.postMessage(line) } }
				return@addWebMessageListener
			}
			if (UpdateWire.isUpdate(data)) {
				UpdateWire.parse(data)?.let { op -> update?.invoke(op) { line -> reply?.postMessage(line) } }
				return@addWebMessageListener
			}
			if (CompanionWire.isCompanion(data)) {
				CompanionWire.parse(data)?.let { op -> companion?.invoke(op) { line -> reply?.postMessage(line) } }
				return@addWebMessageListener
			}
			if (BarsWire.isBars(data)) {
				BarsWire.parse(data)?.let { light -> lightPage?.invoke(light) }
				return@addWebMessageListener
			}
			val op = InkWire.parse(data) ?: return@addWebMessageListener
			frame.apply(op)
		}
	}

	fun remove() {
		speech?.close()
		if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) WebViewCompat.removeWebMessageListener(webView, NAME)
		frame.apply(InkOp.Close)
	}

	private companion object {
		const val NAME = "lhAndroid"
	}
}
