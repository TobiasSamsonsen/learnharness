package dev.learnharness.android

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.util.TypedValue
import android.widget.Button
import android.widget.TextView

/**
 * The web app's look for the shell's own screens (the sign-in, setup, a server that is down): the default theme's colours
 * (app/globals.css) and its two typefaces, CMU Serif for titles and Source Sans 3 for everything else.
 */
object AppStyle {
	const val CARD = 0xFF1D1916.toInt()
	const val FIELD = 0xFF25211E.toInt()
	const val RAISED = 0xFF302C28.toInt()
	const val HIGHEST = 0xFF3B3632.toInt()
	const val OUTLINE = 0xFF4A433B.toInt()
	const val INK = 0xFFECE5DA.toInt()
	const val MUTED = 0xFFA1978A.toInt()
	const val ACCENT = 0xFFE0B45A.toInt()
	const val ON_ACCENT = 0xFF1A1410.toInt()
	const val ACCENT_CONTAINER = 0xFF4F3906.toInt()
	const val ON_ACCENT_CONTAINER = 0xFFFEE1A9.toInt()
	const val ERROR = 0xFFFF6467.toInt()

	enum class ButtonKind { FILLED, TONAL, OUTLINED, TEXT }

	private var titleFace: Typeface? = null
	private val textFaces = HashMap<Int, Typeface>()

	fun title(context: Context): Typeface =
		titleFace ?: Typeface.createFromAsset(context.assets, "fonts/cmunbx.ttf").also { titleFace = it }

	/** Source Sans 3 is one variable font: the weight is an axis setting. */
	fun text(context: Context, weight: Int = 400): Typeface = textFaces.getOrPut(weight) {
		Typeface.Builder(context.assets, "fonts/SourceSans3-wght.ttf").setFontVariationSettings("'wght' $weight").setWeight(weight).build()
			?: Typeface.DEFAULT
	}

	fun dp(context: Context, value: Int): Int = (value * context.resources.displayMetrics.density).toInt()

	fun rounded(fill: Int, radius: Int, stroke: Int? = null, strokeWidth: Int = 1) = GradientDrawable().apply {
		setColor(fill)
		cornerRadius = radius.toFloat()
		if (stroke != null) setStroke(strokeWidth, stroke)
	}

	fun label(context: Context, size: Float, color: Int = INK, weight: Int = 400) = TextView(context).apply {
		typeface = text(context, weight)
		setTextColor(color)
		setTextSize(TypedValue.COMPLEX_UNIT_SP, size)
	}

	/** The app's pill buttons. The height is a minimum, so large text makes the button taller instead of being cut off. */
	fun button(b: Button, kind: ButtonKind, minHeight: Int = 52) {
		val c = b.context
		b.isAllCaps = false
		b.stateListAnimator = null
		b.typeface = text(c, 600)
		b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
		b.minHeight = dp(c, minHeight)
		b.minimumHeight = dp(c, minHeight)
		b.minWidth = 0
		b.minimumWidth = 0
		b.setPadding(dp(c, 20), dp(c, 8), dp(c, 20), dp(c, 8))
		val enabled = when (kind) {
			ButtonKind.FILLED -> ON_ACCENT
			ButtonKind.TONAL, ButtonKind.OUTLINED -> INK
			ButtonKind.TEXT -> ACCENT
		}
		b.setTextColor(ColorStateList(arrayOf(intArrayOf(-android.R.attr.state_enabled), intArrayOf()), intArrayOf(DISABLED_INK, enabled)))
		val radius = dp(c, minHeight / 2)
		val shape = when (kind) {
			ButtonKind.FILLED -> filled(radius)
			ButtonKind.TONAL -> rounded(HIGHEST, radius)
			ButtonKind.OUTLINED -> rounded(Color.TRANSPARENT, radius, stroke = OUTLINE, strokeWidth = dp(c, 1))
			ButtonKind.TEXT -> null
		}
		b.background = RippleDrawable(ColorStateList.valueOf(PRESS), shape, rounded(Color.WHITE, radius))
	}

	private fun filled(radius: Int) = android.graphics.drawable.StateListDrawable().apply {
		addState(intArrayOf(-android.R.attr.state_enabled), rounded(RAISED, radius))
		addState(intArrayOf(), rounded(ACCENT, radius))
	}

	private const val DISABLED_INK = 0xFF8A8074.toInt()
	private const val PRESS = 0x33FFFFFF
}
