package dev.learnharness.android

import android.content.ClipboardManager
import android.content.Context
import android.content.res.Configuration
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * The Claude sign-in screen (redesigned 2026-12-30, owner request): get a code on Claude's page, enter it here. It only draws
 * and reports taps; MainActivity runs the sign-in (ClaudeLogin.kt). One button is gold at a time: the page first, then, once
 * there is a code, "Sign in". Two columns on a wide landscape screen.
 */
class LoginScreen(
	context: Context,
	/** "Open Claude's page", also after a failed attempt (which needs a new page). */
	private val onOpen: () -> Unit,
	private val onSubmit: (String) -> Unit,
	private val onLater: () -> Unit,
) : ScrollView(context) {
	private val intro = column()
	private val tile = FrameLayout(context)
	private val lead = AppStyle.label(context, 16f, AppStyle.MUTED)
	private val notes = mutableListOf<View>()
	private val cards = column()
	private val body = MaxWidthLayout(context)
	private val getCard = card()
	private val openedCard = card()
	private val codeCard = card()
	private val open = Button(context)
	private val submit = Button(context)
	private val later = Button(context)
	private val field = EditText(context)
	private val fieldRow = LinearLayout(context)
	private val paste = Button(context)
	private val message = AppStyle.label(context, 15f, AppStyle.ERROR)

	/** The sign-in link is there, so a code can be sent. */
	private var ready = false
	private var working = false
	/** In the middle of a wide or large screen; a phone held upright starts at the top. */
	private var centred = false

	init {
		isFillViewport = true
		// what scrolls away fades out instead of being sliced at the edge
		isVerticalFadingEdgeEnabled = true
		setFadingEdgeLength(dp(28))
		// the platform's own glide to the focused field would still be running after reveal() and undo it
		isSmoothScrollingEnabled = false
		buildIntro()
		buildGetCard()
		buildOpenedCard()
		buildCodeCard()
		AppStyle.button(later, AppStyle.ButtonKind.TEXT)
		later.text = "Not now"
		later.setOnClickListener { onLater() }
		cards.addView(getCard, block())
		cards.addView(openedCard, block())
		cards.addView(codeCard, block(top = 12))
		cards.addView(later, block(top = 8))
		val frame = FrameLayout(context)
		frame.addView(body, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
		addView(frame, LayoutParams(MATCH_PARENT, WRAP_CONTENT))
		arrange(resources.configuration)
	}

	// ── what the activity tells it ───────────────────────────────────────────

	/** A new attempt: the link is on its way. [keepMessage] leaves the last attempt's error readable. */
	fun preparing(canLeave: Boolean, keepMessage: Boolean = false) {
		ready = false
		working = false
		later.visibility = if (canLeave) View.VISIBLE else View.GONE
		showOpened(false)
		open.isEnabled = false
		open.text = "Getting the page ready…"
		field.setText("")
		if (!keepMessage) say(null)
		update()
		scrollTo(0, 0)
	}

	fun ready() {
		ready = true
		open.isEnabled = true
		open.text = OPEN
		update()
	}

	/** Claude's page is in front of the learner; this is what they come back to. */
	fun opened() {
		showOpened(true)
		say(null)
	}

	/** The code stays in the field: it may only miss its end. */
	fun incomplete() {
		say("That isn’t the whole code. Copy all of it from Claude’s page.")
		post { reveal() }
	}

	fun signingIn() {
		working = true
		say(null)
		update()
	}

	fun failed(text: String) {
		ready = false
		working = false
		showOpened(false)
		open.isEnabled = true
		open.text = OPEN
		field.setText("")
		say(text)
		update()
		post { reveal() }
	}

	// ── building ─────────────────────────────────────────────────────────────

	private fun buildIntro() {
		// the launcher art has a wide empty border: enlarged a little inside the tile, with clear space left around it
		tile.apply {
			background = AppStyle.rounded(AppStyle.FIELD, dp(20))
			clipChildren = false
			clipToPadding = false
			addView(ImageView(context).apply {
				setImageResource(R.mipmap.ic_launcher_foreground)
				scaleX = 1.2f
				scaleY = 1.2f
			}, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
		}
		intro.addView(tile, LinearLayout.LayoutParams(dp(68), dp(68)).apply { bottomMargin = dp(20) })
		intro.addView(TextView(context).apply {
			text = "Sign in to Claude"
			typeface = AppStyle.title(context)
			setTextColor(AppStyle.INK)
			setTextSize(TypedValue.COMPLEX_UNIT_SP, 32f)
			isAccessibilityHeading = true
		}, block())
		intro.addView(lead.apply {
			text = "The tutor runs on your Claude account. You sign in on Claude’s page and bring a code back here."
			setLineSpacing(0f, 1.1f)
		}, block(top = 8))
	}

	private fun buildGetCard() {
		getCard.addView(heading("Get your code"), block())
		getCard.addView(note("Sign in on Claude’s page, then copy the code it shows."), block(top = 2))
		AppStyle.button(open, AppStyle.ButtonKind.FILLED)
		open.text = OPEN
		open.setOnClickListener { onOpen() }
		getCard.addView(open, block(top = 14))
	}

	private fun buildOpenedCard() {
		val row = LinearLayout(context).apply { gravity = Gravity.CENTER_VERTICAL }
		row.addView(ImageView(context).apply {
			setImageDrawable(CheckDrawable(AppStyle.ON_ACCENT_CONTAINER))
			background = AppStyle.rounded(AppStyle.ACCENT_CONTAINER, dp(14))
		}, LinearLayout.LayoutParams(dp(28), dp(28)).apply { marginEnd = dp(12) })
		row.addView(heading("Claude’s page opened"), LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
		row.addView(Button(context).apply {
			AppStyle.button(this, AppStyle.ButtonKind.TEXT, minHeight = 48)
			text = "Open again"
			setPadding(dp(12), dp(8), dp(12), dp(8))
			setOnClickListener { onOpen() }
		}, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
		openedCard.setPadding(dp(18), dp(8), dp(6), dp(8))
		openedCard.addView(row, block())
	}

	private fun buildCodeCard() {
		codeCard.addView(heading("Enter your code"), block())
		codeCard.addView(note("Copy it from Claude’s page, then paste it here."), block(top = 2))

		field.apply {
			typeface = AppStyle.text(context)
			inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
			setSingleLine()
			setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
			setTextColor(AppStyle.INK)
			setHintTextColor(AppStyle.MUTED)
			hint = "Code"
			background = null
			minHeight = dp(52)
			setPadding(dp(18), dp(8), dp(8), dp(8))
			imeOptions = EditorInfo.IME_ACTION_DONE
			setOnEditorActionListener { _, _, _ -> send(); true }
			addTextChangedListener(object : TextWatcher {
				override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
				override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
				override fun afterTextChanged(s: Editable?) = update()
			})
			setOnFocusChangeListener { _, focused ->
				outline(focused)
				if (focused) post { reveal() }
			}
		}
		AppStyle.button(paste, AppStyle.ButtonKind.TONAL, minHeight = 40)
		paste.text = "Paste"
		paste.setPadding(dp(16), dp(6), dp(16), dp(6))
		paste.setOnClickListener { pasteCode() }
		fieldRow.gravity = Gravity.CENTER_VERTICAL
		fieldRow.addView(field, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
		fieldRow.addView(paste, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { marginEnd = dp(6) })
		outline(false)
		codeCard.addView(fieldRow, block(top = 14))

		message.visibility = View.GONE
		message.accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
		codeCard.addView(message, block(top = 10))

		AppStyle.button(submit, AppStyle.ButtonKind.FILLED)
		submit.setOnClickListener { send() }
		codeCard.addView(submit, block(top = 14))
	}

	// ── behaviour ────────────────────────────────────────────────────────────

	/** The clipboard is read only here, on the learner's tap. */
	private fun pasteCode() {
		val clip = context.getSystemService(ClipboardManager::class.java)?.primaryClip
		val text = if (clip != null && clip.itemCount > 0) clip.getItemAt(0).coerceToText(context)?.toString()?.trim() else null
		if (text.isNullOrEmpty()) {
			say("Nothing to paste. Copy the code on Claude’s page first.")
			return
		}
		say(null)
		field.setText(text)
		field.setSelection(field.text.length)
	}

	private fun send() {
		if (submit.isEnabled) onSubmit(field.text.toString())
	}

	private fun update() {
		field.isEnabled = !working
		paste.isEnabled = !working
		submit.text = if (working) "Signing in…" else "Sign in"
		submit.isEnabled = ready && !working && field.text.isNotBlank()
	}

	private fun say(text: String?) {
		message.text = text.orEmpty()
		message.visibility = if (text == null) View.GONE else View.VISIBLE
	}

	private fun showOpened(yes: Boolean) {
		getCard.visibility = if (yes) View.GONE else View.VISIBLE
		openedCard.visibility = if (yes) View.VISIBLE else View.GONE
	}

	private fun outline(focused: Boolean) {
		fieldRow.background = AppStyle.rounded(AppStyle.FIELD, dp(18), stroke = if (focused) AppStyle.ACCENT else AppStyle.OUTLINE, strokeWidth = dp(1))
	}

	/** The keyboard shrinks the window (more than once while it opens): keep the field and, if it fits, its button above it. */
	override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
		super.onSizeChanged(w, h, oldw, oldh)
		post {
			arrangeIntro()
			// after the layout pass the line above may have asked for
			if (field.isFocused) post { reveal() }
		}
	}

	/** Above the keyboard on a phone the mark and the explanations make room, so that the title and both cards fit. */
	private fun arrangeIntro() {
		val tight = body.orientation == LinearLayout.VERTICAL && height < dp(TIGHT_HEIGHT)
		for (part in notes + tile + lead) part.visibility = if (tight) View.GONE else View.VISIBLE
		if (body.orientation == LinearLayout.VERTICAL) {
			(cards.layoutParams as LinearLayout.LayoutParams).topMargin = dp(if (tight) 14 else 24)
			(body.layoutParams as FrameLayout.LayoutParams).topMargin = if (tight || centred) 0 else dp(16)
			body.requestLayout()
		}
	}

	/** Scrolls the code card's end into view, but never past the field itself. */
	private fun reveal() {
		val box = android.graphics.Rect()
		fun topOf(v: View): Int { box.set(0, 0, 0, 0); offsetDescendantRectToMyCoords(v, box); return box.top }
		val room = height - paddingTop - paddingBottom
		val end = topOf(codeCard) + codeCard.height - paddingTop - room
		val start = topOf(fieldRow) - paddingTop - dp(8)
		scrollTo(0, minOf(end, start).coerceAtLeast(0))
	}

	// ── layout ───────────────────────────────────────────────────────────────

	override fun onConfigurationChanged(newConfig: Configuration) {
		super.onConfigurationChanged(newConfig)
		arrange(newConfig)
	}

	/** Title | cards on a wide landscape screen like the Tab, one column on a phone. */
	private fun arrange(c: Configuration) {
		val wide = c.screenWidthDp >= 600 && c.screenWidthDp > c.screenHeightDp
		body.removeAllViews()
		body.orientation = if (wide) LinearLayout.HORIZONTAL else LinearLayout.VERTICAL
		body.gravity = if (wide) Gravity.CENTER_VERTICAL else Gravity.NO_GRAVITY
		body.maxWidth = dp(if (wide) 880 else 460)
		if (wide) {
			body.addView(intro, LinearLayout.LayoutParams(0, WRAP_CONTENT, 4f).apply { marginEnd = dp(40) })
			body.addView(cards, LinearLayout.LayoutParams(0, WRAP_CONTENT, 5f))
		} else {
			body.addView(intro, block())
			body.addView(cards, block(top = 24))
		}
		centred = wide || c.screenWidthDp >= 600
		(body.layoutParams as FrameLayout.LayoutParams).apply {
			gravity = if (centred) Gravity.CENTER else Gravity.TOP or Gravity.CENTER_HORIZONTAL
			topMargin = if (centred) 0 else dp(16)
		}
		body.requestLayout()
		post { arrangeIntro() }
	}

	private fun column() = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }

	private fun card() = column().apply {
		background = AppStyle.rounded(AppStyle.CARD, dp(24))
		setPadding(dp(18), dp(16), dp(18), dp(18))
	}

	private fun heading(text: String) = AppStyle.label(context, 17f, weight = 600).apply { this.text = text }

	private fun note(text: String) = AppStyle.label(context, 15f, AppStyle.MUTED).apply { this.text = text }.also { notes += it }

	private fun block(top: Int = 0) = LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = dp(top) }

	private fun dp(value: Int) = AppStyle.dp(context, value)

	/** Fills the width it is given, up to [maxWidth]. */
	private class MaxWidthLayout(context: Context) : LinearLayout(context) {
		var maxWidth = Int.MAX_VALUE

		override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
			val width = minOf(MeasureSpec.getSize(widthMeasureSpec), maxWidth)
			super.onMeasure(MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY), heightMeasureSpec)
		}
	}

	/** A check mark drawn to the middle half of its box. */
	private class CheckDrawable(color: Int) : android.graphics.drawable.Drawable() {
		private val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply {
			this.color = color
			style = android.graphics.Paint.Style.STROKE
			strokeCap = android.graphics.Paint.Cap.ROUND
			strokeJoin = android.graphics.Paint.Join.ROUND
		}

		override fun draw(canvas: android.graphics.Canvas) {
			val w = bounds.width().toFloat()
			val h = bounds.height().toFloat()
			paint.strokeWidth = w * 0.08f
			canvas.drawPath(android.graphics.Path().apply {
				moveTo(w * 0.29f, h * 0.52f)
				lineTo(w * 0.44f, h * 0.66f)
				lineTo(w * 0.71f, h * 0.36f)
			}, paint)
		}

		override fun setAlpha(alpha: Int) { paint.alpha = alpha }
		override fun setColorFilter(filter: android.graphics.ColorFilter?) { paint.colorFilter = filter }
		@Deprecated("Deprecated in Java")
		override fun getOpacity(): Int = android.graphics.PixelFormat.TRANSLUCENT
	}

	private companion object {
		const val OPEN = "Open Claude’s page"
		const val TIGHT_HEIGHT = 620
	}
}
