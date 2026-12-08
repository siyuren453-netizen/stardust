package expo.modules.glimmerphonecontrol

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Path
import android.media.AudioManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.Base64
import android.view.Display
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import androidx.annotation.RequiresApi
import java.io.ByteArrayOutputStream
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.roundToInt

internal data class SwipeActionRequest(
  val x1: Float,
  val y1: Float,
  val x2: Float,
  val y2: Float,
  val durationMs: Long
)

internal data class TypeActionRequest(
  val text: String,
  val nodeId: String?,
  val clearExisting: Boolean,
  val submit: Boolean
)

internal data class ServiceActionOutcome(
  val ok: Boolean,
  val data: Map<String, Any?>? = null,
  val errorCode: String? = null,
  val errorMessage: String? = null
)

class GlimmerAccessibilityService : AccessibilityService() {
  private val mainHandler = Handler(Looper.getMainLooper())
  private val screenshotExecutor = Executors.newSingleThreadExecutor()

  override fun onServiceConnected() {
    super.onServiceConnected()
    activeInstance = this
  }

  override fun onAccessibilityEvent(event: AccessibilityEvent?) {
    // Actions pull live windows on demand to keep background CPU usage at zero.
  }

  override fun onInterrupt() {
    // Nothing to cancel while idle.
  }

  override fun onUnbind(intent: Intent?): Boolean {
    if (activeInstance === this) {
      activeInstance = null
    }
    return super.onUnbind(intent)
  }

  override fun onDestroy() {
    if (activeInstance === this) {
      activeInstance = null
    }
    screenshotExecutor.shutdownNow()
    super.onDestroy()
  }

  internal fun captureUiTree(options: UiTreeOptions): ServiceActionOutcome {
    val snapshot = GlimmerUiTreeCollector.collect(this, options)
    val payload = LinkedHashMap<String, Any?>()
    payload["nodes"] = snapshot.nodes
    payload["nodeCount"] = snapshot.nodes.size
    payload["truncated"] = snapshot.truncated
    rootInActiveWindow?.packageName?.toString()?.takeIf { it.isNotEmpty() }?.let {
      payload["activePackage"] = it
    }
    return ServiceActionOutcome(ok = true, data = payload)
  }

  internal fun performTap(
    x: Float,
    y: Float,
    durationMs: Long,
    onComplete: (ServiceActionOutcome) -> Unit
  ) {
    if (!isValidCoordinate(x) || !isValidCoordinate(y)) {
      onComplete(
        ServiceActionOutcome(
          ok = false,
          errorCode = "INVALID_ARGUMENT",
          errorMessage = "点击坐标必须为 0 到 20000 之间的有限数值。"
        )
      )
      return
    }
    val clampedDuration = durationMs.coerceIn(MIN_TAP_MS, MAX_GESTURE_MS)
    val path = Path().apply { moveTo(x, y) }
    val resultData = mapOf("x" to x, "y" to y, "durationMs" to clampedDuration)
    dispatchStrokeGesture(path, clampedDuration, resultData, onComplete)
  }

  internal fun performSwipe(
    request: SwipeActionRequest,
    onComplete: (ServiceActionOutcome) -> Unit
  ) {
    val coordsValid = listOf(request.x1, request.y1, request.x2, request.y2).all(::isValidCoordinate)
    if (!coordsValid) {
      onComplete(
        ServiceActionOutcome(
          ok = false,
          errorCode = "INVALID_ARGUMENT",
          errorMessage = "滑动坐标必须为 0 到 20000 之间的有限数值。"
        )
      )
      return
    }
    val clampedDuration = request.durationMs.coerceIn(MIN_SWIPE_MS, MAX_GESTURE_MS)
    val path = Path().apply {
      moveTo(request.x1, request.y1)
      lineTo(request.x2, request.y2)
    }
    val resultData = mapOf(
      "x1" to request.x1,
      "y1" to request.y1,
      "x2" to request.x2,
      "y2" to request.y2,
      "durationMs" to clampedDuration
    )
    dispatchStrokeGesture(path, clampedDuration, resultData, onComplete)
  }

  internal fun performType(request: TypeActionRequest): ServiceActionOutcome {
    return when (val lookup = GlimmerUiTreeCollector.resolveTargetEditableNode(this, request.nodeId)) {
      is EditableNodeLookupResult.Found -> applyTypeToNode(lookup.node, request)
      EditableNodeLookupResult.ElementChanged -> ServiceActionOutcome(
        ok = false,
        errorCode = "ELEMENT_CHANGED",
        errorMessage = "界面已变化，请重新读取屏幕"
      )
      EditableNodeLookupResult.NoFocusedInput -> ServiceActionOutcome(
        ok = false,
        errorCode = "TARGET_NODE_NOT_FOUND",
        errorMessage = "未找到当前聚焦的输入框，请先点击输入框或提供有效节点编号。"
      )
    }
  }

  private fun applyTypeToNode(
    node: AccessibilityNodeInfo,
    request: TypeActionRequest
  ): ServiceActionOutcome {
    node.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
    val nextText = resolveTargetText(node, request.text, request.clearExisting)
    val args = Bundle().apply {
      putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, nextText)
    }
    val setOk = node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
    return if (!setOk) {
      ServiceActionOutcome(
        ok = false,
        errorCode = "TYPE_FAILED",
        errorMessage = "当前控件不支持无障碍文本输入。"
      )
    } else {
      val submitted = request.submit &&
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.R &&
        node.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id)
      ServiceActionOutcome(
        ok = true,
        data = mapOf("length" to request.text.length, "submitted" to submitted)
      )
    }
  }

  internal fun performKeyEvent(key: String): ServiceActionOutcome {
    return when (key) {
      "back" -> globalKeyOutcome(key, GLOBAL_ACTION_BACK)
      "home" -> globalKeyOutcome(key, GLOBAL_ACTION_HOME)
      "recents" -> globalKeyOutcome(key, GLOBAL_ACTION_RECENTS)
      "notifications" -> globalKeyOutcome(key, GLOBAL_ACTION_NOTIFICATIONS)
      "lock" -> performLockKey()
      "enter" -> performEnterKey()
      "volume_up" -> adjustVolume(key, AudioManager.ADJUST_RAISE)
      "volume_down" -> adjustVolume(key, AudioManager.ADJUST_LOWER)
      else -> ServiceActionOutcome(
        ok = false,
        errorCode = "UNSUPPORTED_KEY_EVENT",
        errorMessage = "不支持的按键事件：$key"
      )
    }
  }

  internal fun captureScreenshot(
    maxWidth: Int,
    quality: Int,
    onComplete: (ServiceActionOutcome) -> Unit
  ) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
      onComplete(
        ServiceActionOutcome(
          ok = false,
          errorCode = "UNSUPPORTED_ANDROID_API",
          errorMessage = "无障碍截屏需要 Android 11（API 30）及以上系统。"
        )
      )
      return
    }
    captureScreenshotApi30(
      maxWidth = maxWidth.coerceIn(MIN_SCREENSHOT_WIDTH, MAX_SCREENSHOT_WIDTH),
      quality = quality.coerceIn(MIN_SCREENSHOT_QUALITY, MAX_SCREENSHOT_QUALITY),
      onComplete = onComplete
    )
  }

  private fun dispatchStrokeGesture(
    path: Path,
    durationMs: Long,
    successData: Map<String, Any?>,
    onComplete: (ServiceActionOutcome) -> Unit
  ) {
    val finished = AtomicBoolean(false)
    val finishOnce: (ServiceActionOutcome) -> Unit = { outcome ->
      if (finished.compareAndSet(false, true)) {
        onComplete(outcome)
      }
    }
    val stroke = GestureDescription.StrokeDescription(path, 0L, durationMs)
    val gesture = GestureDescription.Builder().addStroke(stroke).build()
    val callback = object : GestureResultCallback() {
      override fun onCompleted(gestureDescription: GestureDescription?) {
        finishOnce(ServiceActionOutcome(ok = true, data = successData))
      }

      override fun onCancelled(gestureDescription: GestureDescription?) {
        finishOnce(
          ServiceActionOutcome(
            ok = false,
            errorCode = "GESTURE_CANCELLED",
            errorMessage = "系统取消了手势操作，请确认屏幕处于解锁亮屏状态。"
          )
        )
      }
    }
    val dispatched = dispatchGesture(gesture, callback, mainHandler)
    if (!dispatched) {
      finishOnce(
        ServiceActionOutcome(
          ok = false,
          errorCode = "GESTURE_DISPATCH_FAILED",
          errorMessage = "无障碍服务无法派发手势，请确认权限正常。"
        )
      )
    } else {
      val timeoutMs = durationMs + GESTURE_TIMEOUT_GRACE_MS
      mainHandler.postDelayed(
        {
          finishOnce(
            ServiceActionOutcome(
              ok = false,
              errorCode = "GESTURE_TIMEOUT",
              errorMessage = "等待系统完成手势超时。"
            )
          )
        },
        timeoutMs
      )
    }
  }

  private fun resolveTargetText(
    node: AccessibilityNodeInfo,
    text: String,
    clearExisting: Boolean
  ): String {
    if (clearExisting || node.isPassword) {
      return text
    }
    val showingHint = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && node.isShowingHintText
    val existing = if (showingHint) "" else node.text?.toString().orEmpty()
    return existing + text
  }

  private fun globalKeyOutcome(key: String, globalAction: Int): ServiceActionOutcome {
    val ok = performGlobalAction(globalAction)
    return if (ok) {
      ServiceActionOutcome(ok = true, data = mapOf("key" to key))
    } else {
      ServiceActionOutcome(
        ok = false,
        errorCode = "KEY_EVENT_FAILED",
        errorMessage = "执行系统按键 $key 失败。"
      )
    }
  }

  private fun performLockKey(): ServiceActionOutcome {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      globalKeyOutcome("lock", GLOBAL_ACTION_LOCK_SCREEN)
    } else {
      ServiceActionOutcome(
        ok = false,
        errorCode = "UNSUPPORTED_ANDROID_API",
        errorMessage = "无障碍锁屏需要 Android 9（API 28）及以上系统。"
      )
    }
  }

  private fun performEnterKey(): ServiceActionOutcome {
    val focused = findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
    val ok = if (focused != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      focused.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id)
    } else {
      focused?.performAction(AccessibilityNodeInfo.ACTION_CLICK) ?: false
    }
    return if (ok) {
      ServiceActionOutcome(ok = true, data = mapOf("key" to "enter"))
    } else {
      ServiceActionOutcome(
        ok = false,
        errorCode = "KEY_EVENT_FAILED",
        errorMessage = "当前焦点控件不支持回车提交。"
      )
    }
  }

  private fun adjustVolume(key: String, direction: Int): ServiceActionOutcome {
    val audioManager = getSystemService(Context.AUDIO_SERVICE) as? AudioManager
    return if (audioManager != null) {
      audioManager.adjustVolume(direction, AudioManager.FLAG_SHOW_UI)
      ServiceActionOutcome(ok = true, data = mapOf("key" to key))
    } else {
      ServiceActionOutcome(
        ok = false,
        errorCode = "KEY_EVENT_FAILED",
        errorMessage = "无法访问系统音量服务。"
      )
    }
  }

  @RequiresApi(Build.VERSION_CODES.R)
  private fun captureScreenshotApi30(
    maxWidth: Int,
    quality: Int,
    onComplete: (ServiceActionOutcome) -> Unit
  ) {
    takeScreenshot(
      Display.DEFAULT_DISPLAY,
      mainExecutor,
      object : TakeScreenshotCallback {
        override fun onSuccess(screenshot: ScreenshotResult) {
          screenshotExecutor.execute {
            val outcome = encodeScreenshotResult(screenshot, maxWidth, quality)
            onComplete(outcome)
          }
        }

        override fun onFailure(errorCode: Int) {
          onComplete(
            ServiceActionOutcome(
              ok = false,
              errorCode = "SCREENSHOT_FAILED",
              errorMessage = describeScreenshotError(errorCode)
            )
          )
        }
      }
    )
  }

  @RequiresApi(Build.VERSION_CODES.R)
  private fun encodeScreenshotResult(
    screenshot: ScreenshotResult,
    maxWidth: Int,
    quality: Int
  ): ServiceActionOutcome {
    val buffer = screenshot.hardwareBuffer
    val wrapped = try {
      Bitmap.wrapHardwareBuffer(buffer, screenshot.colorSpace)
    } finally {
      buffer.close()
    }
    val software = wrapped?.let { hardwareBitmap ->
      try {
        hardwareBitmap.copy(Bitmap.Config.ARGB_8888, false)
      } finally {
        hardwareBitmap.recycle()
      }
    }
    return if (software == null) {
      ServiceActionOutcome(
        ok = false,
        errorCode = "SCREENSHOT_DECODE_FAILED",
        errorMessage = "无法从系统截屏缓冲区转换图像。"
      )
    } else {
      compressBitmapToOutcome(software, maxWidth, quality)
    }
  }

  private fun compressBitmapToOutcome(
    source: Bitmap,
    maxWidth: Int,
    quality: Int
  ): ServiceActionOutcome {
    val outputBitmap = if (source.width > maxWidth && source.width > 0) {
      val scale = maxWidth.toFloat() / source.width.toFloat()
      val targetHeight = (source.height * scale).roundToInt().coerceAtLeast(1)
      try {
        Bitmap.createScaledBitmap(source, maxWidth, targetHeight, true)
      } finally {
        source.recycle()
      }
    } else {
      source
    }
    return try {
      val stream = ByteArrayOutputStream()
      outputBitmap.compress(Bitmap.CompressFormat.JPEG, quality, stream)
      val base64 = Base64.encodeToString(stream.toByteArray(), Base64.NO_WRAP)
      ServiceActionOutcome(
        ok = true,
        data = mapOf(
          "base64" to base64,
          "mimeType" to "image/jpeg",
          "width" to outputBitmap.width,
          "height" to outputBitmap.height
        )
      )
    } finally {
      outputBitmap.recycle()
    }
  }

  @RequiresApi(Build.VERSION_CODES.R)
  private fun describeScreenshotError(errorCode: Int): String {
    return when (errorCode) {
      ERROR_TAKE_SCREENSHOT_INTERVAL_TIME_SHORT -> "截屏过于频繁，请间隔 1 秒后再试。"
      ERROR_TAKE_SCREENSHOT_NO_ACCESSIBILITY_ACCESS -> "无障碍服务缺少截屏权限，请重新开启无障碍服务。"
      ERROR_TAKE_SCREENSHOT_INVALID_DISPLAY -> "未找到可截取的主屏幕显示设备。"
      else -> "系统截屏失败（错误码：$errorCode），当前页面可能开启了防截屏保护。"
    }
  }

  private fun isValidCoordinate(value: Float): Boolean {
    return value.isFinite() && value in 0f..MAX_COORDINATE
  }

  companion object {
    private const val MIN_TAP_MS = 1L
    private const val MIN_SWIPE_MS = 1L
    private const val MAX_GESTURE_MS = 60_000L
    private const val MAX_COORDINATE = 20_000f
    private const val MIN_SCREENSHOT_WIDTH = 64
    private const val MAX_SCREENSHOT_WIDTH = 8192
    private const val MIN_SCREENSHOT_QUALITY = 1
    private const val MAX_SCREENSHOT_QUALITY = 100
    private const val GESTURE_TIMEOUT_GRACE_MS = 5_000L

    @Volatile
    var activeInstance: GlimmerAccessibilityService? = null
      private set

    fun isEnabledInSettings(context: Context): Boolean {
      val accessibilityOn = Settings.Secure.getInt(
        context.contentResolver,
        Settings.Secure.ACCESSIBILITY_ENABLED,
        0
      ) == 1
      val enabledServices = Settings.Secure.getString(
        context.contentResolver,
        Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
      ).orEmpty()
      val expected = ComponentName(context.packageName, GlimmerAccessibilityService::class.java.name)
      return accessibilityOn && enabledServices
        .split(':')
        .mapNotNull { entry -> ComponentName.unflattenFromString(entry.trim()) }
        .any { component -> component == expected }
    }
  }
}
