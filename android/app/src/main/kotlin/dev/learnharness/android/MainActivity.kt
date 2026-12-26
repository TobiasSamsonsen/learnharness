package dev.learnharness.android

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Rect
import android.net.ConnectivityManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.text.InputType
import android.util.Base64
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.animation.ObjectAnimator
import android.animation.PropertyValuesHolder
import android.animation.ValueAnimator
import android.view.animation.AccelerateDecelerateInterpolator
import android.widget.ImageView
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.Switch
import android.widget.TextView
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

/**
 * The shell: one WebView on the server that runs inside the app's own Linux guest (docs/android/m12-plan.md), plus a
 * status screen for first-run setup, the Claude sign-in and a server that is down. All decisions that can be tested
 * without a device live in Logic.kt.
 */
class MainActivity : ComponentActivity() {
	private val prefs by lazy { getSharedPreferences("lh", MODE_PRIVATE) }
	private val guest by lazy { Guest(this) }
	private val provisioner by lazy {
		val override = prefs.getString("release", null).takeIf { BuildConfig.DEBUG }
		Provisioner(guest, filesDir, override ?: Release.DEFAULT_ROOTFS_BASE, override ?: Release.DEFAULT_SERVER_BASE)
	}
	private val login by lazy { ClaudeLogin(guest) }
	private val tokens by lazy { TokenStore(File(filesDir, "token")) }
	private var companionProxy: CompanionProxy? = null
	private var companionPort: Int? = null
	private val activePort: Int get() = companionPort ?: port
	/** A pairing link the camera opened, waiting for the activity to be on screen (onResume). */
	private var pendingPair: CompanionOp.ConnectToken? = null
	/** A pairing attempt is running: nothing else starts or loads meanwhile. */
	private var pairing = false
	/** The next page belongs to another server than the ones before it: Back must not lead there, where the pen layer is not ours. */
	private var forgetHistory = false
	private var afterLocalNetwork: ((Boolean) -> Unit)? = null
	private val localNetwork = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
		afterLocalNetwork?.invoke(granted)
		afterLocalNetwork = null
	}
	private var loginUrl: String? = null
	/** The sign-in is running: coming back from the browser must not start it again. */
	private var loginActive = false
	/** The sign-in was started from the page's popup (`login start`) over a running server: on success the page comes back as it was. */
	private var relogin = false
	/** The page's sign-in popup (`login probe`): where `login expired` / `login done` go. A server older than the popup never probes. */
	private var loginReply: ((String) -> Unit)? = null
	@Volatile private var lastLoginCheck = 0L
	@Volatile private var loginChecking = false
	private var askedNotifications = false

	/** A server restart under a page that is already showing is in progress (onResume). */
	@Volatile private var reviving = false
	/** "Not now" on the update card: not offered again until the next cold start. */
	private var skipUpdate = false
	/** The background check found a newer release; the page's card offers it (it probes, we answer). */
	private var updateReady = false
	/** The check runs once per cold start. */
	private var updateChecked = false
	private var updateReply: ((String) -> Unit)? = null
	/** The release's stamp when a newer APK is part of the update the card offers (the app is replaced first), else null. */
	private var apkStamp: String? = null
	/** The shell looks for an update left half done by an app update once, on its first start. */
	private var resumeChecked = false
	private val apkInstaller by lazy { ApkInstaller(this, ::onInstallResult) }
	/** Back from the "Install unknown apps" setting: carry on if the learner switched it on. */
	private val allowInstalls = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { _ ->
		if (apkInstaller.canInstall()) installAppUpdate() else offerUpdateLater("Updates of the app are not allowed yet. The update was not installed.")
	}
	/** The page of this load asked (`update probe`): it has the card. A server older than the card never does. */
	private var updateProbed = false
	private var port: Int
		get() = prefs.getInt("port", if (BuildConfig.TEST_APP) Server.TEST_PORT else Server.DEFAULT_PORT)
		set(value) = prefs.edit().putInt("port", value).apply()
	private var dev: Boolean
		get() = BuildConfig.DEBUG && prefs.getBoolean("dev", BuildConfig.TEST_APP)
		set(value) = prefs.edit().putBoolean("dev", value).apply()

	private lateinit var webView: WebView
	private lateinit var inkFrame: InkFrame
	private lateinit var inkBridge: InkBridge
	private lateinit var status: LinearLayout
	/** The Claude sign-in screen (startLogin): numbered steps, two columns on a wide screen. */
	private lateinit var loginView: android.widget.ScrollView
	private lateinit var loginBody: LinearLayout
	private lateinit var loginStatus: TextView
	private lateinit var loginOpen: Button
	private lateinit var loginSubmit: Button
	private lateinit var loginLater: Button
	private lateinit var title: TextView

	/** The app mark on the waiting screen: it breathes while the server starts (launch screen, owner request 2026-11-03). */
	private lateinit var mark: ImageView
	private var pulse: ObjectAnimator? = null
	private lateinit var detail: TextView
	private lateinit var primary: Button
	private lateinit var secondary: Button
	private lateinit var portField: EditText
	private lateinit var codeField: EditText
	private lateinit var devSwitch: Switch
	private lateinit var root: FrameLayout

	/** A page is up (or loading); the status screen is hidden. */
	@Volatile private var pageShown = false
		set(value) {
			field = value
			runOnUiThread { showBarIcons() }
		}
	/** The page said its theme is light (BarsWire.kt). */
	private var lightPage = false
	/** A connect attempt is running; a second one waits for it. */
	@Volatile private var busy = false
	private var attempt = 0
	/** After a 403 "Not paired" we re-read the token once; this stops a loop when that does not help. */
	private var rePaired = false
	private var saw403 = false
	private var insetsScript = ""

	private var pendingMic: PermissionRequest? = null
	private var fileCallback: ValueCallback<Array<Uri>>? = null
	private var pendingSave: ByteArray? = null

	private val micPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
		pendingMic?.let { if (granted) it.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) else it.deny() }
		pendingMic = null
	}
	/** The server runs as a foreground service; without this permission its notification is hidden, but it still runs. */
	private val notificationPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { _ -> begin() }
	/** The microphone for the system recognizer (SpeechBridge); the WebView's own getUserMedia request has its launcher above. */
	private var speechMicCallback: ((Boolean) -> Unit)? = null
	private val speechMic = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
		speechMicCallback?.invoke(granted)
		speechMicCallback = null
	}
	private val speech by lazy { SpeechBridge(this, ::askMicrophone) }
	private val fileChooser = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
		// parseResult reads only getData(); a multi-select picker (the dock paperclip, 2026-12-18) returns its files in clipData.
		val clip = result.data?.clipData
		val picked = if (result.resultCode == RESULT_OK && clip != null && clip.itemCount > 0) Array(clip.itemCount) { clip.getItemAt(it).uri }
			else WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
		fileCallback?.onReceiveValue(picked)
		fileCallback = null
	}
	/** The photo the camera app is writing (M17): the page's file input asked for capture, the shell opens the camera itself. */
	private var photoUri: Uri? = null
	private val takePhoto = registerForActivityResult(ActivityResultContracts.TakePicture()) { taken ->
	val uri = photoUri
	photoUri = null
	fileCallback?.onReceiveValue(if (taken && uri != null) arrayOf(uri) else null)
	fileCallback = null
	}
	private val saveDocument = registerForActivityResult(ActivityResultContracts.CreateDocument("*/*")) { uri ->
		val bytes = pendingSave
		pendingSave = null
		if (uri != null && bytes != null) {
			try {
				contentResolver.openOutputStream(uri)?.use { it.write(bytes) }
			} catch (_: Exception) {
				// the document picker owns the failure UI; nothing to add here
			}
		}
	}

	override fun onCreate(savedInstanceState: Bundle?) {
		enableEdgeToEdge(statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT), navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT))
		super.onCreate(savedInstanceState)
		// a restored activity gets its old intent again: that pairing link has been used
		applyIntent(intent, pair = savedInstanceState == null)
		buildViews()
		onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
			override fun handleOnBackPressed() = onBack()
		})
	}

	override fun onNewIntent(intent: Intent) {
		super.onNewIntent(intent)
		// a plain launcher tap on the running app must not reload the page (and lose a sketch or a dictation)
		if (applyIntent(intent) || (!pageShown && !loginActive)) begin()
	}

	override fun onPause() {
		DemoBridge.host = null
		ServerService.onAppVisible(false)
		root.removeCallbacks(serverWatch)
		super.onPause()
	}

	override fun onResume() {
		super.onResume()
		DemoBridge.host = root
		ServerService.onAppVisible(true)
		val pair = pendingPair
		pendingPair = null
		if (pair != null) {
			if (!pageShown && !loginActive) showWorking("Connecting to your computer…")
			connectCompanion(pair.host, pair.port, pair.token, null) { message ->
				AlertDialog.Builder(this).setTitle("Couldn’t connect to your computer").setMessage(message).setPositiveButton("OK", null).show()
				if (!pageShown && !loginActive) begin()
			}
		} else if (!pageShown && !busy && !loginActive) {
			begin()
		} else {
			reviveServerIfDown()
			checkLogin(asked = false)
		}
		// While the app is on screen the same check repeats: a server that dies (or whose supervisor gave up) under a visible page
		// would otherwise leave "Starting the server..." showing until the learner leaves and comes back.
		root.removeCallbacks(serverWatch)
		root.postDelayed(serverWatch, SERVER_WATCH_MS)
	}

	/** Every [SERVER_WATCH_MS] while the activity is resumed: is the server still up under the page? */
	private val serverWatch = object : Runnable {
		override fun run() {
			reviveServerIfDown()
			root.postDelayed(this, SERVER_WATCH_MS)
		}
	}

	/**
	 * The server rests by itself when unused (IdlePolicy), and may die or be given up on, so a page left showing may face a stopped one.
	 * Keep the page and start the server under it: the page's live channel reconnects by itself and its Send waits meanwhile ("Starting
	 * the server..."), so what is half typed or drawn survives. Only if the server never comes back does the usual screen appear.
	 * Does nothing unless a page is showing and nothing else (a start, an update, a sign-in) is in progress.
	 */
	private fun reviveServerIfDown() {
		if (!pageShown || busy || loginActive || dev || companionPort != null) return
		if (reviving) return
		reviving = true
		val p = port
		thread {
			try {
				if (checkHealth(p)) return@thread
				// the health request took a moment: an update, a pairing reset or a start may have begun (each stops the server on purpose)
				if (busy || !pageShown) return@thread
				try {
					ServerService.start(this, p)
				} catch (_: Exception) {
					// not allowed to start a foreground service right now (the app has just left the screen): the next check tries again
					return@thread
				}
				val deadline = System.currentTimeMillis() + START_TIMEOUT_MS
				var up = false
				while (System.currentTimeMillis() < deadline) {
					if (checkHealth(p)) {
						up = true
						break
					}
					Thread.sleep(HEALTH_POLL_MS)
				}
				if (!up) runOnUiThread {
					if (pageShown && !busy && !loginActive) {
						pageShown = false
						begin()
					}
				}
			} finally {
				reviving = false
			}
		}
	}

	/**
	 * Debug builds only. `adb shell am start -n dev.learnharness.android/.MainActivity --ez lh.dev true|false` flips dev
	 * mode; `--es lh.release <base url>` points both first-run downloads at another host (a PC through `adb reverse`).
	 */
	private fun applyIntent(intent: Intent?, pair: Boolean = true): Boolean {
		if (intent == null) return false
		// Handle learnharness://pair?host=...&port=...&token=... deep link from QR scan
		val data = intent.data
		val fromHistory = intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
		if (pair && !fromHistory && data != null && data.scheme == "learnharness" && data.host == "pair") {
			val host = data.getQueryParameter("host")?.trim().orEmpty()
			val p = data.getQueryParameter("port")?.toIntOrNull() ?: CompanionWire.DEFAULT_PORT
			val token = data.getQueryParameter("token")?.trim().orEmpty()
			if (host.isNotEmpty() && token.length >= 16 && p in 1..65535) {
				pendingPair = CompanionOp.ConnectToken(host, p, token)
				return false
			}
		}
		if (!BuildConfig.DEBUG) return false
		var changed = false
		if (intent.hasExtra("lh.dev")) {
			val on = intent.getBooleanExtra("lh.dev", false)
			changed = on != dev
			dev = on
		}
		intent.getStringExtra("lh.release")?.let {
			prefs.edit().putString("release", it.ifBlank { null }).apply()
			changed = true
		}
		return changed
	}

	// ── views ────────────────────────────────────────────────────────────────

	private fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()

	@SuppressLint("SetJavaScriptEnabled")
	private fun buildViews() {
		root = FrameLayout(this).apply { setBackgroundColor(BACKGROUND) }
		webView = WebView(this).apply {
			setBackgroundColor(BACKGROUND)
			visibility = View.GONE
			settings.apply {
				javaScriptEnabled = true
				domStorageEnabled = true
				mediaPlaybackRequiresUserGesture = false
				allowFileAccess = false
				allowContentAccess = false
				cacheMode = WebSettings.LOAD_DEFAULT
			}
		}
		CookieManager.getInstance().apply {
			setAcceptCookie(true)
			setAcceptThirdPartyCookies(webView, false)
		}
		WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
		inkFrame = InkFrame(this, webView, BACKGROUND)
		inkBridge = InkBridge(webView, inkFrame, speech, ::onUpdateOp, ::onLoginOp, ::onCompanionOp) { light ->
			lightPage = light
			showBarIcons()
		}
		installBridge()
		webView.webViewClient = client
		webView.webChromeClient = chrome

		mark = ImageView(this).apply {
			setImageResource(R.mipmap.ic_launcher_foreground)
			contentDescription = "LearnHarness"
			visibility = View.GONE
		}
		title = TextView(this).apply { setTextColor(Color.WHITE); setTextSize(TypedValue.COMPLEX_UNIT_SP, 22f); gravity = Gravity.CENTER }
		detail = TextView(this).apply { setTextColor(0xFFB0B0B0.toInt()); setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f); gravity = Gravity.CENTER; setPadding(0, dp(12), 0, dp(20)) }
		primary = Button(this).also { styleButton(it, ButtonKind.FILLED) }
		secondary = Button(this).also { styleButton(it, ButtonKind.OUTLINED) }
		portField = EditText(this).apply {
			inputType = InputType.TYPE_CLASS_NUMBER
			setTextColor(Color.WHITE)
			setHintTextColor(0xFF808080.toInt())
			hint = "Server port"
			setText(port.toString())
			gravity = Gravity.CENTER
		}
		codeField = EditText(this).apply {
			inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
			setTextColor(Color.WHITE)
			setHintTextColor(0xFF808080.toInt())
			hint = "Code from the sign-in page"
			setSingleLine()
			background = rounded(FIELD, dp(8), stroke = OUTLINE)
			setPadding(dp(14), dp(12), dp(14), dp(12))
		}
		devSwitch = Switch(this).apply {
			text = "Dev server (PC, adb reverse)"
			setTextColor(0xFFB0B0B0.toInt())
			isChecked = dev
			visibility = if (BuildConfig.DEBUG) View.VISIBLE else View.GONE
			setOnCheckedChangeListener { _, on -> dev = on; begin() }
		}
		status = LinearLayout(this).apply {
			orientation = LinearLayout.VERTICAL
			gravity = Gravity.CENTER
			setPadding(dp(24), dp(24), dp(24), dp(24))
			visibility = View.GONE
			val wide = LinearLayout.LayoutParams(dp(320), ViewGroup.LayoutParams.WRAP_CONTENT)
			addView(mark, LinearLayout.LayoutParams(dp(270), dp(270)).apply { bottomMargin = dp(8) })
			addView(title, wide)
			addView(detail, wide)
			addView(primary, wide)
			addView(secondary, LinearLayout.LayoutParams(dp(320), ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(8) })
			addView(portField, wide)
			addView(devSwitch, wide)
		}
		root.addView(inkFrame, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
		root.addView(status, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
		buildLoginView()
		root.addView(loginView, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
		setContentView(root)
		// The page opens its drawer with a swipe from a strip on the left edge (components/sidebar.tsx: 24px wide, 180px tall, from
		// the middle of the screen down). Android's back gesture owns the screen edges, so that strip is exempt from it; the
		// rest of the edge, and the right edge, still go back.
		root.addOnLayoutChangeListener { v, _, top, _, bottom, _, _, _, _ ->
			val middle = (bottom - top) / 2
			ViewCompat.setSystemGestureExclusionRects(v, listOf(Rect(0, middle, dp(32), middle + dp(180))))
		}

		ViewCompat.setOnApplyWindowInsetsListener(root) { _, insets ->
			val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
			val keyboard = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
			// with the keyboard up the page shrinks above it, so the gesture bar no longer overlaps it
			val bottom = if (keyboard > 0) 0 else bars.bottom
			root.setPadding(0, 0, 0, if (keyboard > 0) keyboard else 0)
			status.setPadding(bars.left + dp(24), bars.top + dp(24), bars.right + dp(24), bottom + dp(24))
			loginView.setPadding(bars.left + dp(24), bars.top + dp(24), bars.right + dp(24), bottom + dp(24))
			insetsScript = Insets.script(bars.top, bars.right, bottom, bars.left, resources.displayMetrics.density)
			if (pageShown) webView.evaluateJavascript(insetsScript, null)
			insets
		}
	}

	private fun show(titleText: String, detailText: String, primaryLabel: String?, onPrimary: () -> Unit, secondaryLabel: String? = null, onSecondary: () -> Unit = {}, controls: Boolean = true, working: Boolean = false) {
		pageShown = false
		showMark(working)
		loginView.visibility = View.GONE
		webView.visibility = View.GONE
		status.visibility = View.VISIBLE
		title.text = titleText
		detail.text = detailText
		primary.visibility = if (primaryLabel == null) View.GONE else View.VISIBLE
		primary.text = primaryLabel
		primary.setOnClickListener { onPrimary() }
		secondary.visibility = if (secondaryLabel == null) View.GONE else View.VISIBLE
		secondary.text = secondaryLabel
		secondary.setOnClickListener { onSecondary() }
		portField.visibility = if (controls) View.VISIBLE else View.GONE
		devSwitch.visibility = if (controls && BuildConfig.DEBUG) View.VISIBLE else View.GONE
		portField.setText(port.toString())
		devSwitch.setOnCheckedChangeListener(null)
		devSwitch.isChecked = dev
		devSwitch.setOnCheckedChangeListener { _, on -> dev = on; begin() }
	}

	private fun showWorking(text: String) = show(text, "", null, {}, controls = false, working = true)

	/**
	 * The waiting screen: the mark breathes and no words are shown, so a normal start (about a second) reads as the app opening.
	 * Only a wait that runs past a few seconds adds the sentence, so a slow start never looks frozen. Any other screen (an error,
	 * the sign-in) shows its text at once and no mark.
	 */
	private fun showMark(working: Boolean) {
		title.animate().cancel()
		detail.animate().cancel()
		if (!working) {
			stopPulse()
			mark.visibility = View.GONE
			title.alpha = 1f
			detail.alpha = 1f
			return
		}
		mark.visibility = View.VISIBLE
		startPulse()
		// the words (the sentence and any line under it, which the start code sets itself) wait their turn
		for (words in listOf(title, detail)) {
			words.alpha = 0f
			words.animate().alpha(1f).setStartDelay(WORKING_TEXT_AFTER_MS).setDuration(400).start()
		}
	}

	private fun startPulse() {
		if (pulse?.isRunning == true) return
		pulse = ObjectAnimator.ofPropertyValuesHolder(
			mark,
			PropertyValuesHolder.ofFloat(View.ALPHA, 0.45f, 1f),
			PropertyValuesHolder.ofFloat(View.SCALE_X, 0.94f, 1f),
			PropertyValuesHolder.ofFloat(View.SCALE_Y, 0.94f, 1f),
		).apply {
			duration = 1100
			repeatCount = ValueAnimator.INFINITE
			repeatMode = ValueAnimator.REVERSE
			interpolator = AccelerateDecelerateInterpolator()
			start()
		}
	}

	private fun stopPulse() {
		pulse?.cancel()
		pulse = null
		mark.alpha = 1f
		mark.scaleX = 1f
		mark.scaleY = 1f
	}

	/** Reads the port field (the status screen's only setting) before a retry. */
	private fun retry() {
		portField.text.toString().toIntOrNull()?.takeIf { it in 1..65535 }?.let {
			if (it != port) {
				port = it
				installBridge()
			}
		}
		begin()
	}

	private fun askMicrophone(onResult: (Boolean) -> Unit) {
		if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
			onResult(true)
		} else {
			speechMicCallback = onResult
			speechMic.launch(Manifest.permission.RECORD_AUDIO)
		}
	}

	private fun openAppSettings() {
		startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
	}

	// ── flow ─────────────────────────────────────────────────────────────────

	/** Look at the server and the guest, then do the one next thing (Logic.kt: Flow.decide). */
	private fun begin(afterStart: Boolean = false) {
		if (busy || pairing || pendingPair != null) return
		if (companionPort != null) {
			openCompanion("/")
			return
		}
		// the first start after an app update carries on with the rest of the update before anything else
		if (!resumeChecked) {
			resumeChecked = true
			if (resumePendingUpdate()) return
		}
		busy = true
		val my = ++attempt
		showWorking(if (dev) "Connecting to the dev server…" else "Connecting…")
		val p = port
		thread {
			val healthy = !dev && checkHealth(p)
			// the guest is only looked at when nothing answers: a running server needs no checks
			val down = !dev && !healthy
			val installed = !down || provisioner.installed()
			// The server does not wait for the sign-in check below (a second or so in the guest): once there is something to start and
			// the app is past its first run, start it now; startServer() later finds it already starting.
			if (down && installed && pastFirstRun()) {
				try {
					ServerService.start(this, p)
				} catch (_: Exception) {
					// not allowed right now: startServer() does it when it is
				}
			}
			// Fast path: when ~/.claude/.credentials.json holds a refresh token, avoid spawning a second proot + claude
			// process (1-2 s) while the server is booting. Fall back to `claude auth status` when missing, blank, or empty.
			// null: the check did not answer in time (ClaudeLogin.STATUS_TIMEOUT_MS), so the sign-in is unknown.
			val signedIn: Boolean? = if (!down || !installed || hasStoredClaudeLogin()) true else login.loggedIn()
			runOnUiThread {
				if (my != attempt) return@runOnUiThread
				busy = false
				if (signedIn == null) {
					show(
						"Could not check the Claude sign-in",
						"The check did not answer in ${ClaudeLogin.STATUS_TIMEOUT_MS / 1000} seconds. Try again, or reopen the app.",
						"Try again", ::retry,
					)
					return@runOnUiThread
				}
				// an update is not a step of its own: the app opens first and the page's card offers it (checkForUpdate)
				when (Flow.decide(dev, healthy, installed, signedIn)) {
					Next.Load -> load()
					Next.Provision -> provision()
					Next.Login -> startLogin()
					// the server was started and still does not answer: asking again would loop forever
					Next.Start -> if (afterStart) {
						show(
							"The server does not start",
							Redact.tokens(serverLogTail()).ifBlank { "It printed nothing. Try again, or reopen the app." },
							"Try again", ::retry,
						)
					} else {
						startServer()
					}
				}
			}
		}
	}

	/** Not the first run: settings exist (startServer writes them on a fresh install first) and the notification question is settled. */
	private fun pastFirstRun(): Boolean =
		File(guest.home, "lh-data/settings.json").exists() &&
			(askedNotifications || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED)

	private fun hasStoredClaudeLogin(): Boolean {
		val creds = File(guest.home, ".claude/.credentials.json")
		val text = try { if (creds.isFile) creds.readText() else null } catch (_: Exception) { null }
		return LoginOutput.hasStoredLogin(text)
	}

	private fun checkHealth(p: Int): Boolean = try {
		val c = URL(Server.healthUrl(p)).openConnection() as HttpURLConnection
		c.connectTimeout = 1500
		c.readTimeout = 1500
		c.useCaches = false
		try {
			c.responseCode == 200 && Server.isHealthy(c.inputStream.bufferedReader().use { it.readText() })
		} finally {
			c.disconnect()
		}
	} catch (_: Exception) {
		false
	}

	/**
	 * After the page is up: is there a newer release? Looked at once per cold start, off the UI thread (4 s timeout). The page's
	 * update card offers it (`update probe` / `update available`), so the app is never held back by the question.
	 */
	private fun checkForUpdate() {
		if (dev || updateChecked || skipUpdate) return
		updateChecked = true
		thread {
			val remote = provisioner.remoteVersions(timeoutMs = 4_000)
			// the app itself is a third part of the update, replaced first (installAppUpdate); the server's stamp is the release's
			val app = provisioner.apkUpdateAvailable(remote.second, BuildConfig.BUILD_STAMP)
			val ready = app || provisioner.updateAvailable(remote)
			runOnUiThread {
				apkStamp = if (app) remote.second else null
				updateReady = ready && !skipUpdate
				if (updateReady) updateReply?.invoke(UpdateWire.AVAILABLE)
				// an installed server older than the card never probes, and could not be updated at all: say it on our own screen
				if (updateReady) root.postDelayed({ if (updateReady && !updateProbed && pageShown) offerUpdateOnShellScreen() }, NO_CARD_AFTER_MS)
			}
		}
	}

	private fun offerUpdateOnShellScreen() {
		show(
			"Update available",
			"A newer version of the app and the learning environment is ready. It downloads over Wi-Fi.",
			"Update now", ::startUpdate,
			"Later", { skipUpdate = true; updateReady = false; begin() },
			controls = false,
		)
	}

	private fun onUpdateOp(op: UpdateOp, reply: (String) -> Unit) {
		when (op) {
			UpdateOp.Probe -> {
				updateProbed = true
				updateReply = reply
				if (updateReady && companionPort == null) reply(UpdateWire.AVAILABLE)
			}
			UpdateOp.Later -> {
				skipUpdate = true
				updateReady = false
			}
			UpdateOp.Start -> runOnUiThread { startUpdate() }
		}
	}

	/** "Update" on the card: nothing is downloaded over a metered connection (owner decision, M12); the server stops first, because the files under it are replaced. */
	private fun startUpdate() {
		if (busy) return
		if (isMetered()) {
			show(
				"Connect to Wi-Fi",
				"The update is only downloaded on Wi-Fi. Connect, then try again.",
				"Try again", ::startUpdate,
				"Later", { skipUpdate = true; updateReady = false; begin() },
				controls = false,
			)
		} else if (apkStamp != null) {
			installAppUpdate()
		} else {
			stopThenProvision()
		}
	}

	/** If the state cannot be read, assume the worst: a metered connection. */
	private fun isMetered(): Boolean = try {
		getSystemService(ConnectivityManager::class.java).isActiveNetworkMetered
	} catch (_: SecurityException) {
		true
	}

	/** An update step that did not happen: say why, and leave the learner a way back into the app (the card comes again next start). */
	private fun offerUpdateLater(why: String) {
		busy = false
		window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
		show(
			"The update did not finish", why,
			"Try again", ::startUpdate,
			"Later", { skipUpdate = true; updateReady = false; begin() },
			controls = false,
		)
	}

	/**
	 * The app's own new APK, the first part of an update that has one (the new APK carries its claude pin and expects its server):
	 * the server stops, the APK downloads (Wi-Fi only, checksum-verified) and a PackageInstaller session replaces the app. Android
	 * may ask once to confirm; the app then restarts, and [resumePendingUpdate] carries on with the rest without another tap.
	 */
	private fun installAppUpdate() {
		val stamp = apkStamp ?: return stopThenProvision()
		if (!apkInstaller.canInstall()) {
			show(
				"Allow app updates",
				"Android needs your permission for LearnHarness to install its own updates. Open the setting, switch it on, then come back.",
				"Open the setting", { allowInstalls.launch(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName"))) },
				"Later", { skipUpdate = true; updateReady = false; begin() },
				controls = false,
			)
			return
		}
		busy = true
		window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
		showWorking("Updating the app…")
		val wake = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "lh:appupdate").also { it.acquire(30 * 60 * 1000L) }
		thread {
			ServerService.stop(this)
			Thread.sleep(2500) // the service gives node up to 1.5 s to exit
			var apk: File? = null
			val failure = try {
				apk = provisioner.downloadApk { label, pct ->
					runOnUiThread {
						title.text = label
						detail.text = pct?.let { "$it %" } ?: ""
					}
				}
				// written BEFORE the install: the process is replaced mid-install, and the restart reads this to carry on
				provisioner.markPending(stamp)
				runOnUiThread {
					title.text = "Installing the app"
					detail.text = "Android installs the new version and the app restarts."
				}
				apkInstaller.install(apk)
				null
			} catch (e: Provisioner.Failure) {
				e.message ?: "The app update failed."
			} catch (e: Exception) {
				"The app update failed (${e.javaClass.simpleName}: ${e.message})."
			}
			if (wake.isHeld) wake.release()
			if (failure != null) {
				provisioner.clearPending()
				File(filesDir, "setup.log").appendText(System.currentTimeMillis().toString() + " " + Redact.tokens(failure) + "\n")
				runOnUiThread { offerUpdateLater(Redact.tokens(failure)) }
			}
		}
	}

	/** The system installer's answer. A success is rarely seen: the process is replaced first. */
	private fun onInstallResult(result: ApkInstaller.Result) {
		when (result) {
			is ApkInstaller.Result.NeedsConfirm -> {
				title.text = "Confirm the update"
				detail.text = "Android asks you to confirm installing the new version. The app restarts afterwards."
				startActivity(result.intent)
			}
			is ApkInstaller.Result.Failed -> {
				apkInstaller.stop()
				provisioner.clearPending()
				offerUpdateLater(result.message)
			}
			ApkInstaller.Result.Done -> Unit
		}
	}

	/**
	 * First start after an app update: the install left `update.pending`. When this build is the one it names, carry on with the
	 * server, the Linux environment and claude by themselves (Wi-Fi only); when it is not, the install did not happen: forget it.
	 * True when the update took over the screen.
	 */
	private fun resumePendingUpdate(): Boolean = when (UpdateResume.decide(provisioner.pendingStamp(), BuildConfig.BUILD_STAMP)) {
		Resume.NONE -> false
		Resume.DROP -> {
			provisioner.clearPending()
			false
		}
		Resume.CARRY_ON -> {
			provisioner.clearPending()
			if (isMetered()) {
				false // the card offers the rest, and asks for Wi-Fi when it is tapped
			} else {
				updateChecked = true
				stopThenProvision()
				true
			}
		}
	}

	private fun stopThenProvision() {
		busy = true
		showWorking("Stopping the server…")
		thread {
			ServerService.stop(this)
			Thread.sleep(2500) // the service gives node up to 1.5 s to exit
			runOnUiThread {
				busy = false
				updateReady = false
				provision()
			}
		}
	}

	/** First run, or an update: download and unpack the guest and the server. The screen stays on (a download must not be cut short). */
	private fun provision() {
		busy = true
		window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
		showWorking("Setting up…")
		detail.text = "Downloading the learning environment. This happens once; keep the app open."
		// the download and the unpacking must go on with the screen off or locked
		val wake = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "lh:setup").also { it.acquire(60 * 60 * 1000L) }
		thread {
			val failure = try {
				provisioner.run { label, pct ->
					runOnUiThread {
						title.text = label
						detail.text = pct?.let { "$it %" } ?: ""
					}
				}
				null
			} catch (e: Provisioner.Failure) {
				e.message ?: "Setup failed."
			} catch (e: Exception) {
				"Setup failed (${e.javaClass.simpleName}: ${e.message})."
			}
			if (wake.isHeld) wake.release()
			// what failed, for diagnosis without a screen (the status screen shows it too)
			if (failure != null) File(filesDir, "setup.log").appendText(System.currentTimeMillis().toString() + " " + Redact.tokens(failure) + "\n")
			runOnUiThread {
				busy = false
				window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
				if (failure == null) begin() else show("Setup did not finish", Redact.tokens(failure), "Try again", ::retry)
			}
		}
	}

	/**
	 * Claude's sign-in: the link opens in the browser, the page shows a code, the learner pastes it here. [fromPage]: started by the
	 * page's "Sign in again" popup over a running server; on success the page comes back as it was (no reload) and is told `login done`.
	 */
	private fun startLogin(fromPage: Boolean = false) {
		loginActive = true
		relogin = fromPage
		loginUrl = null
		pageShown = false
		stopPulse()
		status.visibility = View.GONE
		webView.visibility = View.GONE
		loginView.visibility = View.VISIBLE
		layoutLogin()
		loginView.scrollTo(0, 0)
		loginStatus.text = "Preparing the sign-in…"
		setEnabledLook(loginOpen, false)
		codeField.setText("")
		codeField.isEnabled = true
		setEnabledLook(loginSubmit, false)
		loginLater.visibility = if (fromPage) View.VISIBLE else View.GONE
		login.start(
			onUrl = { url ->
				runOnUiThread {
					loginUrl = url
					setEnabledLook(loginOpen, true)
					loginStatus.text = ""
					updateSubmit()
				}
			},
			onDone = { ok ->
				runOnUiThread {
					loginActive = false
					if (ok) {
						if (relogin) backToPage(signedIn = true) else begin()
					} else {
						show(
							"Sign-in did not finish", "The code was refused or the sign-in timed out.",
							"Try again", { startLogin(relogin) },
							if (relogin) "Not now" else null, { backToPage(signedIn = false) },
							controls = false,
						)
					}
				}
			},
		)
	}

	private fun submitCode() {
		val code = codeField.text.toString()
		if (code.isBlank() || loginUrl == null) return
		login.submit(code)
		setEnabledLook(loginSubmit, false)
		codeField.isEnabled = false
		loginStatus.text = "Signing in…"
	}

	private fun updateSubmit() = setEnabledLook(loginSubmit, loginUrl != null && codeField.isEnabled && codeField.text.isNotBlank())

	/** After a sign-in started from the page (or "Not now"): the page as it was, still loaded under the sign-in screen. */
	private fun backToPage(signedIn: Boolean) {
		login.cancel()
		loginActive = false
		relogin = false
		status.visibility = View.GONE
		loginView.visibility = View.GONE
		currentFocus?.let { getSystemService(android.view.inputmethod.InputMethodManager::class.java)?.hideSoftInputFromWindow(it.windowToken, 0) }
		webView.visibility = View.VISIBLE
		pageShown = true
		if (signedIn) loginReply?.invoke(LoginWire.DONE)
	}

	/** The page's sign-in popup (LoginWire.kt). */
	private fun onLoginOp(op: LoginOp, reply: (String) -> Unit) {
		loginReply = reply
		when (op) {
			LoginOp.Probe -> {
				reply(LoginWire.READY)
				checkLogin(asked = true)
			}
			LoginOp.Check -> checkLogin(asked = true)
			LoginOp.Start -> runOnUiThread { if (pageShown && !busy && !loginActive && !dev && companionPort == null) startLogin(fromPage = true) }
		}
	}

	/**
	 * Is the guest's Claude CLI still signed in under a page that is showing? (Its tokens can be wiped while the server runs, and
	 * [begin] only checks when the server is down.) Reads the CLI's credentials file, never runs it ([LoginWire.signedOutByFile]).
	 * Answers the page's popup with `login expired`; says nothing otherwise. A check from the app coming back to the front runs at
	 * most once a minute ([LoginWire.CHECK_EVERY_MS]); in dev mode the PC's CLI runs the turns, so there is nothing here to check.
	 */
	private fun checkLogin(asked: Boolean) {
		if (dev || companionPort != null || !pageShown || busy || loginActive || loginReply == null || loginChecking) return
		val now = System.currentTimeMillis()
		if (!LoginWire.checkDue(lastLoginCheck, now, asked)) return
		lastLoginCheck = now
		loginChecking = true
		thread {
			try {
				val creds = File(guest.home, ".claude/.credentials.json")
				val text = try { if (creds.exists()) creds.readText() else null } catch (_: Exception) { "" }
				if (LoginWire.signedOutByFile(text)) runOnUiThread { if (pageShown && !loginActive) loginReply?.invoke(LoginWire.EXPIRED) }
			} finally {
				loginChecking = false
			}
		}
	}

	// ── sign-in screen ───────────────────────────────────────────────────────

	private enum class ButtonKind { FILLED, OUTLINED, TEXT }

	private fun rounded(fill: Int, radius: Int, stroke: Int? = null) = android.graphics.drawable.GradientDrawable().apply {
		setColor(fill)
		cornerRadius = radius.toFloat()
		if (stroke != null) setStroke(dp(1), stroke)
	}

	/** The app's own buttons in place of the platform's grey ones: the accent for the main action, an outline for the other. */
	private fun styleButton(b: Button, kind: ButtonKind) {
		b.isAllCaps = false
		b.stateListAnimator = null
		b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
		b.minHeight = dp(48)
		b.setPadding(dp(20), dp(12), dp(20), dp(12))
		when (kind) {
			ButtonKind.FILLED -> {
				b.background = rounded(ACCENT, dp(10))
				b.setTextColor(ON_ACCENT)
			}
			ButtonKind.OUTLINED -> {
				b.background = rounded(Color.TRANSPARENT, dp(10), stroke = OUTLINE)
				b.setTextColor(Color.WHITE)
			}
			ButtonKind.TEXT -> {
				b.background = null
				b.setTextColor(MUTED)
			}
		}
	}

	private fun setEnabledLook(b: Button, on: Boolean) {
		b.isEnabled = on
		b.alpha = if (on) 1f else 0.4f
	}

	private fun stepRow(number: Int, text: String): LinearLayout = LinearLayout(this).apply {
		orientation = LinearLayout.HORIZONTAL
		gravity = Gravity.CENTER_VERTICAL
		addView(TextView(this@MainActivity).apply {
			this.text = number.toString()
			gravity = Gravity.CENTER
			setTextColor(ON_ACCENT)
			setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
			setTypeface(typeface, android.graphics.Typeface.BOLD)
			background = android.graphics.drawable.GradientDrawable().apply { shape = android.graphics.drawable.GradientDrawable.OVAL; setColor(ACCENT) }
		}, LinearLayout.LayoutParams(dp(28), dp(28)).apply { marginEnd = dp(12) })
		addView(TextView(this@MainActivity).apply {
			this.text = text
			setTextColor(Color.WHITE)
			setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
		}, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
	}

	/** Under a step: indented to the step's text. */
	private fun indented(top: Int = 10, bottom: Int = 22) =
		LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginStart = dp(40); topMargin = dp(top); bottomMargin = dp(bottom) }

	private lateinit var loginBrand: LinearLayout
	private lateinit var loginSteps: LinearLayout

	private fun buildLoginView() {
		loginOpen = Button(this).apply { text = "Open the sign-in page  ↗"; styleButton(this, ButtonKind.FILLED) }
		loginOpen.setOnClickListener { loginUrl?.let { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(it))) } }
		loginSubmit = Button(this).apply { text = "Sign in"; styleButton(this, ButtonKind.FILLED) }
		loginSubmit.setOnClickListener { submitCode() }
		loginLater = Button(this).apply { text = "Not now"; styleButton(this, ButtonKind.TEXT) }
		loginLater.setOnClickListener { backToPage(signedIn = false) }
		codeField.addTextChangedListener(object : android.text.TextWatcher {
			override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
			override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
			override fun afterTextChanged(s: android.text.Editable?) = updateSubmit()
		})
		codeField.imeOptions = android.view.inputmethod.EditorInfo.IME_ACTION_DONE
		codeField.setOnEditorActionListener { _, _, _ -> submitCode(); true }
		// the keyboard shrinks the root (insets listener): keep the field and its button in view above it
		codeField.setOnFocusChangeListener { _, focused -> if (focused) loginView.postDelayed({ loginView.smoothScrollTo(0, loginSubmit.bottom + loginSteps.top) }, 300) }
		loginStatus = TextView(this).apply { setTextColor(MUTED); setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f) }

		loginBrand = LinearLayout(this).apply {
			orientation = LinearLayout.VERTICAL
			gravity = Gravity.CENTER
			addView(ImageView(this@MainActivity).apply { setImageResource(R.mipmap.ic_launcher_foreground); contentDescription = null }, LinearLayout.LayoutParams(dp(96), dp(96)))
			addView(TextView(this@MainActivity).apply {
				text = "Learning Harness"
				setTextColor(MUTED)
				setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
				gravity = Gravity.CENTER
			})
		}
		loginSteps = LinearLayout(this).apply {
			orientation = LinearLayout.VERTICAL
			addView(TextView(this@MainActivity).apply {
				text = "Sign in to Claude"
				setTextColor(Color.WHITE)
				setTextSize(TypedValue.COMPLEX_UNIT_SP, 24f)
			})
			addView(loginStatus, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(4); bottomMargin = dp(20) })
			addView(stepRow(1, "Open the sign-in page"))
			addView(loginOpen, indented())
			addView(stepRow(2, "Sign in with your Claude account and copy the code it shows"), LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(22) })
			addView(stepRow(3, "Paste the code here"))
			addView(codeField, indented(bottom = 12))
			addView(loginSubmit, indented(top = 0, bottom = 8))
			addView(loginLater, indented(top = 0, bottom = 0))
		}
		loginBody = LinearLayout(this).apply { gravity = Gravity.CENTER }
		loginView = android.widget.ScrollView(this).apply {
			isFillViewport = true
			visibility = View.GONE
			addView(FrameLayout(this@MainActivity).apply {
				addView(loginBody, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER))
			}, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
		}
	}

	/** Two columns (brand | steps) on a wide landscape screen like the Tab, one column (brand above the steps) on a phone. */
	private fun layoutLogin() {
		val c = resources.configuration
		val wide = c.screenWidthDp >= 600 && c.screenWidthDp > c.screenHeightDp
		loginBody.removeAllViews()
		loginBody.orientation = if (wide) LinearLayout.HORIZONTAL else LinearLayout.VERTICAL
		if (wide) {
			loginBody.addView(loginBrand, LinearLayout.LayoutParams(dp(220), ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginEnd = dp(48) })
			loginBody.addView(loginSteps, LinearLayout.LayoutParams(dp(420), ViewGroup.LayoutParams.WRAP_CONTENT))
		} else {
			loginBody.addView(loginBrand, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(24) })
			loginBody.addView(loginSteps, LinearLayout.LayoutParams(minOf(dp(420), resources.displayMetrics.widthPixels - dp(48)), ViewGroup.LayoutParams.WRAP_CONTENT))
		}
	}

	private fun startServer() {
		busy = true
		showWorking("Starting the server…")
		detail.text = "This takes a few seconds."
		if (!askedNotifications && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
			askedNotifications = true
			busy = false
			notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
			return
		}
		// a fresh install (no settings file yet) starts with the Claude models picked; a saved choice is never touched
		File(guest.home, "lh-data").mkdirs()
		File(guest.home, "lh-data/settings.json").let { if (!it.exists()) it.writeText(FirstRun.MODELS_SETTINGS) }
		ServerService.start(this, port)
		val my = attempt
		val p = port
		thread {
			val deadline = System.currentTimeMillis() + START_TIMEOUT_MS
			var up = false
			while (System.currentTimeMillis() < deadline) {
				if (checkHealth(p)) {
					up = true
					break
				}
				Thread.sleep(HEALTH_POLL_MS)
			}
			runOnUiThread {
				if (my != attempt) return@runOnUiThread
				busy = false
				if (up) load() else begin(afterStart = true)
			}
		}
	}

	private fun serverLogTail(): String = try {
		File(filesDir, "server.log").readText().takeLast(500)
	} catch (_: Exception) {
		""
	}

	/** Pair when there is no cookie, then load. */
	private fun load() {
		if (dev || hasCookie()) {
			open()
			return
		}
		pair()
		open()
	}

	private fun hasCookie(): Boolean =
		CookieManager.getInstance().getCookie(Server.base(port))?.contains("${Server.COOKIE}=") == true

	/** The cookie the server would have set when asked to pair; the token is ours, so no round trip is needed. */
	private fun pair() {
		CookieManager.getInstance().apply {
			setCookie(Server.base(port), Server.cookie(tokens.get()))
			flush()
		}
	}

	/** A new token and a restarted server: the way out of "the server refuses this app". */
	private fun resetPairing() {
		busy = true
		showWorking("Resetting the pairing…")
		thread {
			ServerService.stop(this)
			tokens.rotate()
			Thread.sleep(2500)
			runOnUiThread {
				CookieManager.getInstance().apply {
					removeAllCookies(null)
					flush()
				}
				rePaired = false
				busy = false
				begin()
			}
		}
	}

	private fun open() {
		if (companionPort != null) return // paired while the server here was starting
		clearCompanionCookies(port) // left by an app that was closed while it was connected: this page is not a connected tablet
		pageShown = true
		saw403 = false
		status.visibility = View.GONE
		loginView.visibility = View.GONE
		stopPulse() // the page is up: nothing left to wait for
		webView.visibility = View.VISIBLE
		updateProbed = false
		webView.loadUrl(Server.base(port))
		checkForUpdate()
	}

	/** The icons of the status and navigation bars, readable on what is under them. */
	private fun showBarIcons() {
		val dark = BarsWire.darkIcons(pageShown, lightPage)
		WindowCompat.getInsetsController(window, window.decorView).apply {
			isAppearanceLightStatusBars = dark
			isAppearanceLightNavigationBars = dark
		}
	}

	private fun onBack() {
		// back on a sign-in started from the page's popup: the page, as with "Not now"
		if (relogin && loginActive && loginView.visibility == View.VISIBLE) {
			backToPage(signedIn = false)
			return
		}
		if (!pageShown) {
			finish()
			return
		}
		webView.evaluateJavascript(Back.SCRIPT) { result ->
			when (Back.action(webHandled = result == "true", canGoBack = webView.canGoBack())) {
				BackAction.NONE -> Unit
				BackAction.GO_BACK -> webView.goBack()
				BackAction.LEAVE -> moveTaskToBack(true) // like Home: a connected computer stays connected
			}
		}
	}

	// ── WebView ──────────────────────────────────────────────────────────────

	private val client = object : WebViewClient() {
		override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
			val url = request.url.toString()
			if (Server.isInternal(url, activePort)) return false
			try {
				startActivity(Intent(Intent.ACTION_VIEW, request.url))
			} catch (_: ActivityNotFoundException) {
				// no app handles it: stay where we are
			}
			return true
		}

		override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
			inkFrame.apply(InkOp.Close) // a new page has not opened the native ink layer
			speech.close() // nor is it listening
		}

		override fun onPageFinished(view: WebView, url: String?) {
			if (url == null || !Server.isInternal(url, activePort)) return
			if (forgetHistory) {
				forgetHistory = false
				view.clearHistory()
			}
			view.evaluateJavascript(insetsScript + DOWNLOAD_HOOK, null)
			if (!saw403) rePaired = false
		}

		override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, errorResponse: WebResourceResponse) {
			if (!request.isForMainFrame || errorResponse.statusCode != 403) return
			if (companionPort != null) {
				disconnectCompanion()
				AlertDialog.Builder(this@MainActivity).setTitle("The connection has ended").setMessage("Pairing was stopped on your computer. Connect again to go on there.").setPositiveButton("OK", null).show()
				return
			}
			if (dev) return
			saw403 = true
			// "Not paired": the cookie is gone or the server runs with another token. Write the cookie again once.
			if (rePaired) {
				show("Pairing failed", "The server still refuses this app.", "Reset the pairing", ::resetPairing, "Try again", ::retry)
				return
			}
			rePaired = true
			CookieManager.getInstance().apply {
				removeAllCookies(null)
				flush()
			}
			if (!busy) {
				pair()
				open()
			}
		}

		override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
			if (!request.isForMainFrame) return
			if (companionPort != null) {
				show("No contact with your computer", "Check that it is on and that both are on the same Wi-Fi.", "Try again", { begin() }, "Disconnect", ::disconnectCompanion, controls = false)
				return
			}
			show("The server is not reachable", error.description.toString(), "Try again", ::retry)
		}
	}

	private val chrome = object : WebChromeClient() {
		override fun onPermissionRequest(request: PermissionRequest) {
			runOnUiThread {
				val ours = Server.isInternal(request.origin.toString(), activePort)
				if (!ours || PermissionRequest.RESOURCE_AUDIO_CAPTURE !in request.resources) {
					request.deny()
					return@runOnUiThread
				}
				if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
					request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
				} else {
					pendingMic?.deny()
					pendingMic = request
					micPermission.launch(Manifest.permission.RECORD_AUDIO)
				}
			}
		}

		override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
		fileCallback?.onReceiveValue(null)
		fileCallback = callback
		// an image input that asked for capture (Sources, Camera) opens the phone's camera app; if it cannot, the normal picker
		if (PhotoCapture.wantsCamera(params.isCaptureEnabled, params.acceptTypes) && launchCamera()) return true
		return try {
				fileChooser.launch(params.createIntent())
				true
			} catch (_: ActivityNotFoundException) {
				fileCallback = null
				callback.onReceiveValue(null)
				false
			}
		}
	}

	/** Open the camera app to write a photo into the app's cache (FileProvider); false when it cannot be started. */
	private fun launchCamera(): Boolean = try {
	val dir = File(cacheDir, "photos").apply { mkdirs() }
	val now = System.currentTimeMillis()
	dir.listFiles()?.filter { PhotoCapture.expired(it.lastModified(), now) }?.forEach { it.delete() }
	val file = File(dir, PhotoCapture.fileName(now))
	val uri = androidx.core.content.FileProvider.getUriForFile(this, "$packageName.photos", file)
	photoUri = uri
	takePhoto.launch(uri)
	true
	} catch (_: Exception) {
	photoUri = null
	false
	}

	/**
	 * The page's save-a-file hook (see DOWNLOAD_HOOK) posts `name
base64` here; the system picker picks where the
	 * file goes. A WebMessageListener, not addJavascriptInterface: it exists only in frames of the server's own origin,
	 * so the sandboxed demo iframes (opaque origin) cannot reach it.
	 */
	private fun installBridge() {
		if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return
		val origin = Server.base(activePort).trimEnd('/')
		WebViewCompat.removeWebMessageListener(webView, "lhShell")
		WebViewCompat.addWebMessageListener(webView, "lhShell", setOf(origin)) { _, message: WebMessageCompat, _, isMainFrame, _ ->
			if (isMainFrame) save(message.data.orEmpty())
		}
		inkBridge.install(origin) // the native ink layer's `lhAndroid` (M10)
	}

	private fun onCompanionOp(op: CompanionOp, reply: (String) -> Unit) {
		when (op) {
			is CompanionOp.Probe -> {
				val host = prefs.getString("companion.host", null)
				val lastPort = prefs.getInt("companion.port", CompanionWire.DEFAULT_PORT)
				reply(CompanionWire.statusLine(companionPort != null, host, lastPort))
			}
			is CompanionOp.ConnectPin -> connectCompanion(op.host, op.port, null, op.pin) { reply(CompanionWire.errorLine(it)) }
			is CompanionOp.ConnectToken -> connectCompanion(op.host, op.port, op.token, null) { reply(CompanionWire.errorLine(it)) }
			is CompanionOp.Disconnect -> disconnectCompanion()
		}
	}

	/** Pair with a computer and show its page in place of the one here. [failed] gets a sentence for the learner, on the UI thread. */
	private fun connectCompanion(host: String, remotePort: Int, token: String?, pin: String?, failed: (String) -> Unit) {
		if (pairing) return
		pairing = true
		val giveUp = { message: String ->
			pairing = false
			failed(message)
		}
		if (CompanionWire.needsPermission(Build.VERSION.SDK_INT, host) && checkSelfPermission(LOCAL_NETWORK) != PackageManager.PERMISSION_GRANTED) {
			afterLocalNetwork = { granted -> if (granted) pairOverNetwork(host, remotePort, token, pin, giveUp) else giveUp(CompanionWire.NO_PERMISSION) }
			localNetwork.launch(LOCAL_NETWORK)
			return
		}
		pairOverNetwork(host, remotePort, token, pin, giveUp)
	}

	private fun pairOverNetwork(host: String, remotePort: Int, token: String?, pin: String?, giveUp: (String) -> Unit) {
		thread(isDaemon = true, name = "lh-companion-pair") {
			val proxy = CompanionProxy(host, remotePort)
			try {
				val local = proxy.start()
				val conn = (URL("http://127.0.0.1:$local/companion/pair").openConnection() as HttpURLConnection).apply {
					requestMethod = "POST"
					connectTimeout = 5000
					readTimeout = 8000
					doOutput = true
					setRequestProperty("Content-Type", "application/json")
				}
				val body = if (token != null) """{"token":"$token"}""" else """{"pin":"$pin"}"""
				conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
				val code = conn.responseCode
				val text = (if (code in 200..299) conn.inputStream else conn.errorStream)?.bufferedReader()?.readText().orEmpty()
				conn.disconnect()
				if (code !in 200..299) {
					proxy.stop()
					runOnUiThread { giveUp(CompanionWire.refused(code, text)) }
					return@thread
				}
				val sessionCookie = Regex(""""sessionCookie"\s*:\s*"([^"]+)"""").find(text)?.groupValues?.get(1)
				val roleCookie = Regex(""""roleCookie"\s*:\s*"([^"]+)"""").find(text)?.groupValues?.get(1)
				val focusPath = Regex(""""focusPath"\s*:\s*"([^"]+)"""").find(text)?.groupValues?.get(1) ?: "/"
				runOnUiThread {
					pairing = false
					// a start of the server here that is still running has nothing to show any more
					attempt++
					busy = false
					companionProxy?.stop()
					companionProxy = proxy
					companionPort = local
					prefs.edit().putString("companion.host", host).putInt("companion.port", remotePort).apply()
					val base = Server.base(local)
					CookieManager.getInstance().apply {
						if (sessionCookie != null) setCookie(base, sessionCookie)
						if (roleCookie != null) setCookie(base, roleCookie)
						flush()
					}
					installBridge()
					forgetHistory = true
					openCompanion(focusPath)
				}
			} catch (_: Exception) {
				proxy.stop()
				runOnUiThread { giveUp(CompanionWire.unreachable(host)) }
			}
		}
	}

	/** Show the connected computer's page. */
	private fun openCompanion(path: String) {
		pageShown = true
		status.visibility = View.GONE
		loginView.visibility = View.GONE
		stopPulse()
		webView.visibility = View.VISIBLE
		webView.loadUrl(Server.base(activePort).trimEnd('/') + if (path.startsWith("/")) path else "/")
	}

	/** Cookies do not know about ports: these would tell this device's own server that its page is a connected tablet. */
	private fun clearCompanionCookies(p: Int) {
		val base = Server.base(p)
		CookieManager.getInstance().apply {
			setCookie(base, "lh_companion=; Path=/; Max-Age=0")
			setCookie(base, "lh_companion_role=; Path=/; Max-Age=0")
			flush()
		}
	}

	private fun disconnectCompanion() {
		companionProxy?.stop()
		companionProxy = null
		companionPort = null
		clearCompanionCookies(port)
		installBridge()
		forgetHistory = true
		begin()
	}

	private fun save(message: String) {
		val split = message.indexOf('\n')
		if (split < 0) return
		val bytes = try {
			Base64.decode(message.substring(split + 1), Base64.DEFAULT)
		} catch (_: IllegalArgumentException) {
			return
		}
		pendingSave = bytes
		saveDocument.launch(message.substring(0, split).ifBlank { "download" })
	}

	override fun onDestroy() {
		companionProxy?.stop()
		companionProxy = null
		apkInstaller.stop()
		login.cancel()
		WebViewCompat.removeWebMessageListener(webView, "lhShell")
		inkBridge.remove()
		super.onDestroy()
	}

	private companion object {
		/** Named here because it is new in Android 17. */
		const val LOCAL_NETWORK = "android.permission.ACCESS_LOCAL_NETWORK"
		const val BACKGROUND = 0xFF151210.toInt()
		/** The web app's palette (app/globals.css: --primary, --primary-foreground, --popover). */
		const val ACCENT = 0xFFE0B45A.toInt()
		const val ON_ACCENT = 0xFF1A1410.toInt()
		const val FIELD = 0xFF1D1916.toInt()
		const val OUTLINE = 0xFF4A433D.toInt()
		const val MUTED = 0xFFB0B0B0.toInt()
		/** How long a freshly started server may take before the shell reads its log and reports. */
		const val START_TIMEOUT_MS = 90_000L
		/** How often startup/revival polls GET /api/health while waiting for the server to listen. */
		const val HEALTH_POLL_MS = 30L
		/** How often the visible page's server is checked (a health request to the loopback, off the UI thread). */
		const val SERVER_WATCH_MS = 20_000L
		/** After the check found an update: how long the page may stay silent before the shell offers it on its own screen. */
		const val NO_CARD_AFTER_MS = 8_000L

		/** How long the waiting screen stays wordless before it says what it is waiting for. */
		const val WORKING_TEXT_AFTER_MS = 3_500L

		/**
		 * The web app saves files with an `<a download>`: a detached blob link revoked right after the click
		 * (components/artifacts/download.ts, the conversation export), or a same-origin route whose filename the
		 * server sets (the sidebar's chat export). A WebView has no download manager here and would hand a revoked
		 * blob URL over too late, so the click is intercepted: the file is read at once and posted to the shell.
		 */
		const val DOWNLOAD_HOOK = """
			(function(){
				if (window.__lhDownloadHook) return; window.__lhDownloadHook = true;
				var orig = HTMLAnchorElement.prototype.click;
				HTMLAnchorElement.prototype.click = function(){
					var a = this, href = a.href;
					if (a.hasAttribute('download') && window.lhShell && (/^blob:/.test(href) || href.indexOf(location.origin + '/') === 0)) {
						var given = a.getAttribute('download');
						fetch(href, {credentials: 'same-origin'}).then(function(r){
							var m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(r.headers.get('content-disposition') || '');
							var name = given || (m ? decodeURIComponent(m[1]) : 'download');
							return r.blob().then(function(b){
								var f = new FileReader();
								f.onload = function(){ lhShell.postMessage(name + '\n' + String(f.result).split(',')[1]); };
								f.readAsDataURL(b);
							});
						});
						return;
					}
					return orig.call(this);
				};
			})();
		"""
	}
}
