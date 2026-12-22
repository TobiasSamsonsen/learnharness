package dev.learnharness.android

import android.app.Activity
import android.content.Context
import android.graphics.Color
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import android.widget.FrameLayout

/**
 * The WebView plus, when the page asks for it, a native ink layer UNDER the (then transparent) WebView
 * (Android plan M10). The page's toolbar, floating box and dialogs are web UI drawn above the ink; the canvas area is
 * transparent so the ink shows through. Touches are routed here, once per gesture (see [InkRouter]): a view under the
 * WebView would never receive them through the normal dispatch.
 *
 * [send] carries lines back to the page (see [InkWire]); it is set by the bridge.
 */
class InkFrame(context: Context, private val webView: WebView, private val closedBackground: Int) : FrameLayout(context) {
	private val density = resources.displayMetrics.density
	private val layer = InkLayer(context)
	private var router = InkRouter()
	private var surface: InkRect? = null // device px, in this frame
	private var holes: List<InkRect> = emptyList() // device px
	var send: (String) -> Unit = {}
	val isOpen get() = surface != null

	init {
		layer.visibility = View.GONE
		layer.listener = object : InkLayerListener {
			override fun onStroke(stroke: InkWire.Stroke) = send(InkWire.strokeLine(stroke))
			override fun onErase(points: FloatArray) = send(InkWire.eraseLine(points))
			override fun onErased(count: Int, indices: Set<Int>) = send(InkWire.erasedLine(count, indices))
		}
		addView(layer, LayoutParams(0, 0))
		addView(webView, LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
	}

	/** Apply one line from the web. A failure shows the layer as unavailable (the web keeps its canvas). */
	fun apply(op: InkOp) {
		try {
			when (op) {
				is InkOp.Open -> open(op.rect)
				is InkOp.Close -> close()
				is InkOp.Holes -> holes = op.rects.map { px(it) }
				is InkOp.Tool -> layer.eraser = op.eraser
				is InkOp.Eraser -> layer.setEraser(op.strokeMode, op.radius)
				is InkOp.Brush -> layer.setBrush(op.color, op.size)
				is InkOp.Sheet -> layer.setDark(op.dark)
				is InkOp.Strokes -> layer.finished.setStrokes(op.strokes)
				is InkOp.Kept -> layer.finished.setKept(op.strokes)
				is InkOp.View -> layer.setView(op.view)
				is InkOp.Ack -> layer.finished.ackPending()
				is InkOp.Caps -> {
					layer.reportsHits = op.hits
					send(InkWire.zoomRangeLine()) // the page keeps its views inside what this shell follows (an older shell never says, so the page stays in 0.5x to 3x)
				}
			}
		} catch (e: RuntimeException) {
			close()
			send(InkWire.fallbackLine(e.message ?: e.javaClass.simpleName))
		}
	}

	private fun px(r: InkRect) = InkRect(r.x * density, r.y * density, r.w * density, r.h * density)

	private fun open(rectCss: InkRect) {
		val rect = px(rectCss)
		if (rect.w < 1f || rect.h < 1f) return
		// a re-open only moves the layer (the keyboard, a rotation): the router keeps what it has learned
		if (surface == null) router = InkRouter()
		surface = rect
		layer.layoutParams = LayoutParams(rect.w.toInt(), rect.h.toInt()).apply {
			leftMargin = rect.x.toInt()
			topMargin = rect.y.toInt()
		}
		layer.visibility = View.VISIBLE
		webView.setBackgroundColor(Color.TRANSPARENT)
	}

	private fun close() {
		surface = null
		holes = emptyList()
		layer.cancel(null)
		layer.visibility = View.GONE
		webView.setBackgroundColor(closedBackground)
		removeCallbacks(calm)
		setFast(false)
	}

	override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
		val area = surface ?: return super.dispatchTouchEvent(ev)
		val pointers = (0 until ev.pointerCount).map { InkPointer(ev.getPointerId(it), ev.getX(it), ev.getY(it), ev.getToolType(it), ev.buttonState) }
		val action = when (ev.actionMasked) {
			MotionEvent.ACTION_DOWN -> InkAction.DOWN
			MotionEvent.ACTION_POINTER_DOWN -> InkAction.POINTER_DOWN
			MotionEvent.ACTION_MOVE -> InkAction.MOVE
			MotionEvent.ACTION_POINTER_UP -> InkAction.POINTER_UP
			MotionEvent.ACTION_UP -> InkAction.UP
			MotionEvent.ACTION_CANCEL -> InkAction.CANCEL
			else -> return true
		}
		// FLAG_CANCELED (API 33): the system took this pointer back, a palm it rejected
		val canceled = (ev.flags and FLAG_CANCELED) != 0
		val step = router.step(action, pointers, ev.actionIndex, area, holes, canceled)
		if (step.penSeenNow) send(InkWire.PEN_SEEN)
		if (pointers.any { InkRouter.isPen(it.tool) }) penNear()
		if (step.cancelWeb) {
		// the palm the page was following is over: it gets a cancel, so no tap or scroll is left half done
		val cancel = MotionEvent.obtain(ev)
		cancel.action = MotionEvent.ACTION_CANCEL
		webView.dispatchTouchEvent(cancel)
		cancel.recycle()
		}
		if (step.cancelInk) layer.cancel(local(ev))
		when (step.route) {
			InkRoute.INK -> {
				val moved = local(ev)
				layer.handle(moved, step.inkPointerId.takeIf { it >= 0 } ?: moved.getPointerId(0), start = step.startInk, finish = step.finishInk)
				moved.recycle()
			}
			InkRoute.WEB -> webView.dispatchTouchEvent(ev)
			InkRoute.PAN ->
				if (step.panDx != 0f || step.panDy != 0f || step.scale != 1f) {
					// two fingers: the web turns the midpoint's travel and the pinch into the new view
					send(InkWire.gestureLine(step.panDx / density, step.panDy / density, step.scale, (step.focusX - area.x) / density, (step.focusY - area.y) / density))
				}
			InkRoute.NONE -> {}
		}
		return true
	}

	/** A hovering stylus that would erase shows the eraser's reach as a ring, like the web canvas; over web UI it stays out of the way. */
	override fun dispatchGenericMotionEvent(ev: MotionEvent): Boolean {
		val area = surface
		if (area != null && ev.pointerCount > 0 && InkRouter.isPen(ev.getToolType(0))) {
			penNear()
			when (ev.actionMasked) {
				MotionEvent.ACTION_HOVER_ENTER, MotionEvent.ACTION_HOVER_MOVE -> {
					val x = ev.getX(0)
					val y = ev.getY(0)
					val over = area.contains(x, y) && holes.none { it.contains(x, y) }
					val erases = ev.getToolType(0) == MotionEvent.TOOL_TYPE_ERASER || (ev.buttonState and MotionEvent.BUTTON_STYLUS_PRIMARY) != 0
					layer.hover(if (over) x - area.x else null, if (over) y - area.y else null, erases)
					if (over) return true
				}
				MotionEvent.ACTION_HOVER_EXIT -> layer.hover(null, null)
			}
		}
		return super.dispatchGenericMotionEvent(ev)
	}

	// ── the screen's refresh rate ───────────────────────────────────────────

	private var fast = false
	private val calm = Runnable { setFast(false) }

	/**
	 * The pen touches or hovers: run the screen at its fastest, and let go a little after the pen has left. An adaptive screen
	 * counts a hovering pen as idle and drops to 60 Hz or less, and the pen's own circle then visibly jumps (Tab S10+).
	 */
	private fun penNear() {
		removeCallbacks(calm)
		postDelayed(calm, PEN_NEAR_MS)
		setFast(true)
	}

	private fun setFast(on: Boolean) {
		if (fast == on) return
		val window = (context as? Activity)?.window ?: return
		fast = on
		val current = display?.mode
		val fastest = display?.supportedModes
			?.filter { it.physicalWidth == current?.physicalWidth && it.physicalHeight == current.physicalHeight }
			?.maxOfOrNull { it.refreshRate } ?: 0f
		window.attributes = window.attributes.apply { preferredRefreshRate = if (on) fastest else 0f }
	}

	/** A copy of the event in the layer's own coordinates. */
	private fun local(ev: MotionEvent): MotionEvent {
		val copy = MotionEvent.obtain(ev)
		copy.offsetLocation(-layer.left.toFloat(), -layer.top.toFloat())
		return copy
	}

	private companion object {
		/** How long after the pen was last near the screen stays at its fastest. */
		const val PEN_NEAR_MS = 3000L

		/** MotionEvent.FLAG_CANCELED (API 33; a constant, so older systems simply never set it). */
		const val FLAG_CANCELED = 0x20
	}
}
