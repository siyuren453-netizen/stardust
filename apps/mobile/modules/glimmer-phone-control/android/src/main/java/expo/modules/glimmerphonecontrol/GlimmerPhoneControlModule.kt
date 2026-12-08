package expo.modules.glimmerphonecontrol

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ResolveInfo
import android.net.Uri
import android.os.Build
import android.provider.Settings
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.Locale
import kotlin.math.roundToInt
import kotlin.math.roundToLong

class GlimmerPhoneControlModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("GlimmerPhoneControl")

    AsyncFunction("getStatus") { _: Map<String, Any?>? ->
      val context = appContext.reactContext
      if (context == null) {
        unavailableContextStatus()
      } else {
        buildStatus(context)
      }
    }

    AsyncFunction("openAccessibilitySettings") {
      val context = appContext.reactContext
      if (context == null) {
        false
      } else {
        launchAccessibilitySettings(context)
      }
    }

    AsyncFunction("listApps") { query: String?, limit: Int? ->
      val context = appContext.reactContext
      if (context == null) {
        emptyList<Map<String, String>>()
      } else {
        listInstalledApps(context, query, limit ?: DEFAULT_APP_LIMIT)
      }
    }

    AsyncFunction("openApp") { target: String ->
      val context = appContext.reactContext
      if (context == null) {
        outcomeMap(
          ServiceActionOutcome(
            ok = false,
            errorCode = "APP_CONTEXT_UNAVAILABLE",
            errorMessage = "应用上下文尚未就绪，请稍后重试。"
          )
        )
      } else {
        outcomeMap(launchApp(context, target))
      }
    }

    AsyncFunction("executeAction") {
        payload: Map<String, Any?>,
        _: Map<String, Any?>?,
        promise: Promise
      ->
      dispatchAction(payload, promise)
    }
  }

  private fun dispatchAction(payload: Map<String, Any?>, promise: Promise) {
    val context = appContext.reactContext
    if (context == null) {
      promise.resolve(
        outcomeMap(
          ServiceActionOutcome(
            ok = false,
            errorCode = "APP_CONTEXT_UNAVAILABLE",
            errorMessage = "应用上下文尚未就绪，请稍后重试。"
          )
        )
      )
      return
    }
    when (payload["action"] as? String) {
      "diagnostics" -> promise.resolve(
        outcomeMap(ServiceActionOutcome(ok = true, data = buildStatus(context)))
      )
      "list_apps" -> dispatchListApps(context, payload, promise)
      "open_app" -> {
        val target = (payload["target"] as? String).orEmpty()
        promise.resolve(outcomeMap(launchApp(context, target)))
      }
      "sms_draft" -> promise.resolve(outcomeMap(openSmsDraft(context, payload)))
      "open_navigation" -> promise.resolve(outcomeMap(openNavigation(context, payload)))
      "reminders_list",
      "reminders_create",
      "reminders_complete",
      "calendar_list",
      "calendar_create",
      "contacts_search",
      "ocr_image" -> promise.resolve(
        outcomeMap(
          ServiceActionOutcome(
            ok = false,
            errorCode = "UNSUPPORTED_ON_ANDROID",
            errorMessage = "当前动作「${payload["action"]}」为 iOS 原生系统工具专属能力，Android 请直接通过无障碍操控对应系统应用。"
          )
        )
      )
      "ios_shortcut" -> promise.resolve(
        outcomeMap(
          ServiceActionOutcome(
            ok = false,
            errorCode = "UNSUPPORTED_ON_ANDROID",
            errorMessage = "快捷指令动作仅支持 iOS 设备。"
          )
        )
      )
      else -> dispatchAccessibilityAction(payload, promise)
    }
  }

  private fun dispatchAccessibilityAction(payload: Map<String, Any?>, promise: Promise) {
    val service = GlimmerAccessibilityService.activeInstance
    if (service == null) {
      promise.resolve(
        outcomeMap(
          ServiceActionOutcome(
            ok = false,
            errorCode = "ACCESSIBILITY_NOT_ENABLED",
            errorMessage = "Android 无障碍服务尚未开启或未连接，请先在系统无障碍设置中启用 Glimmer Phone Control。"
          )
        )
      )
      return
    }
    when (payload["action"] as? String) {
      "ui_tree" -> dispatchUiTree(service, payload, promise)
      "tap" -> dispatchTap(service, payload, promise)
      "swipe" -> dispatchSwipe(service, payload, promise)
      "type" -> {
        val request = TypeActionRequest(
          text = (payload["text"] as? String).orEmpty(),
          nodeId = payload["nodeId"] as? String,
          clearExisting = payload["clearExisting"] as? Boolean ?: false,
          submit = payload["submit"] as? Boolean ?: false
        )
        promise.resolve(outcomeMap(service.performType(request)))
      }
      "keyevent" -> {
        val key = (payload["key"] as? String).orEmpty()
        promise.resolve(outcomeMap(service.performKeyEvent(key)))
      }
      "screenshot" -> dispatchScreenshot(service, payload, promise)
      else -> promise.resolve(
        outcomeMap(
          ServiceActionOutcome(
            ok = false,
            errorCode = "UNSUPPORTED_ACTION",
            errorMessage = "未知的手机控制动作：${payload["action"]}"
          )
        )
      )
    }
  }

  private fun dispatchListApps(
    context: Context,
    payload: Map<String, Any?>,
    promise: Promise
  ) {
    val limit = parseOptionalBoundedInt(
      payload["limit"],
      DEFAULT_APP_LIMIT,
      1..MAX_APP_LIMIT
    )
    if (limit == null) {
      resolveInvalidArgument(promise, "limit 参数必须在 1 到 $MAX_APP_LIMIT 之间。")
      return
    }
    val query = payload["query"] as? String
    val apps = listInstalledApps(context, query, limit)
    promise.resolve(outcomeMap(ServiceActionOutcome(ok = true, data = mapOf("apps" to apps))))
  }

  private fun dispatchUiTree(
    service: GlimmerAccessibilityService,
    payload: Map<String, Any?>,
    promise: Promise
  ) {
    val maxDepth = parseOptionalBoundedInt(
      payload["maxDepth"],
      GlimmerUiTreeCollector.DEFAULT_MAX_DEPTH,
      1..GlimmerUiTreeCollector.MAX_ALLOWED_DEPTH
    )
    val maxNodes = parseOptionalBoundedInt(
      payload["maxNodes"],
      GlimmerUiTreeCollector.DEFAULT_MAX_NODES,
      1..GlimmerUiTreeCollector.MAX_ALLOWED_NODES
    )
    if (maxDepth == null || maxNodes == null) {
      resolveInvalidArgument(promise, "maxDepth（1..64）或 maxNodes（1..2000）参数超出允许范围。")
      return
    }
    val options = UiTreeOptions(
      maxDepth = maxDepth,
      maxNodes = maxNodes,
      includeInvisible = payload["includeInvisible"] as? Boolean ?: false
    )
    promise.resolve(outcomeMap(service.captureUiTree(options)))
  }

  private fun dispatchScreenshot(
    service: GlimmerAccessibilityService,
    payload: Map<String, Any?>,
    promise: Promise
  ) {
    val maxWidth = parseOptionalBoundedInt(
      payload["maxWidth"],
      DEFAULT_SCREENSHOT_MAX_WIDTH,
      MIN_SCREENSHOT_WIDTH..MAX_SCREENSHOT_WIDTH
    )
    val quality = parseOptionalBoundedInt(
      payload["quality"],
      DEFAULT_SCREENSHOT_QUALITY,
      MIN_SCREENSHOT_QUALITY..MAX_SCREENSHOT_QUALITY
    )
    if (maxWidth == null || quality == null) {
      resolveInvalidArgument(promise, "maxWidth（64..8192）或 quality（1..100）参数超出允许范围。")
      return
    }
    service.captureScreenshot(maxWidth, quality) { outcome -> promise.resolve(outcomeMap(outcome)) }
  }

  private fun dispatchTap(
    service: GlimmerAccessibilityService,
    payload: Map<String, Any?>,
    promise: Promise
  ) {
    val x = parseCoordinate(payload["x"])
    val y = parseCoordinate(payload["y"])
    val durationMs = parseOptionalDuration(payload["durationMs"], DEFAULT_TAP_DURATION_MS)
    if (x == null || y == null || durationMs == null) {
      resolveInvalidArgument(promise, "点击操作的坐标（0..20000）或时长（1..60000ms）无效。")
      return
    }
    service.performTap(x, y, durationMs) { outcome -> promise.resolve(outcomeMap(outcome)) }
  }

  private fun dispatchSwipe(
    service: GlimmerAccessibilityService,
    payload: Map<String, Any?>,
    promise: Promise
  ) {
    val request = parseSwipeRequest(payload)
    if (request == null) {
      resolveInvalidArgument(promise, "滑动操作的起止坐标（0..20000）或时长（1..60000ms）无效。")
      return
    }
    service.performSwipe(request) { outcome -> promise.resolve(outcomeMap(outcome)) }
  }

  private fun parseSwipeRequest(payload: Map<String, Any?>): SwipeActionRequest? {
    val coords = listOfNotNull(
      parseCoordinate(payload["x1"]),
      parseCoordinate(payload["y1"]),
      parseCoordinate(payload["x2"]),
      parseCoordinate(payload["y2"])
    )
    val durationMs = parseOptionalDuration(payload["durationMs"], DEFAULT_SWIPE_DURATION_MS)
    return if (coords.size == 4 && durationMs != null) {
      SwipeActionRequest(
        x1 = coords[0],
        y1 = coords[1],
        x2 = coords[2],
        y2 = coords[3],
        durationMs = durationMs
      )
    } else {
      null
    }
  }

  private fun resolveInvalidArgument(promise: Promise, message: String) {
    promise.resolve(
      outcomeMap(
        ServiceActionOutcome(
          ok = false,
          errorCode = "INVALID_ARGUMENT",
          errorMessage = message
        )
      )
    )
  }

  private fun buildStatus(context: Context): Map<String, Any?> {
    val serviceActive = GlimmerAccessibilityService.activeInstance != null
    val enabledInSettings = GlimmerAccessibilityService.isEnabledInSettings(context)
    val accessibilityEnabled = serviceActive && enabledInSettings
    val apiLevel = Build.VERSION.SDK_INT
    val capabilities = mutableListOf("open_app", "list_apps", "sms_draft", "navigation", "diagnostics")
    val issues = mutableListOf<String>()
    val guidance = mutableListOf<String>()
    if (accessibilityEnabled) {
      capabilities.addAll(listOf("ui_tree", "tap", "swipe", "type", "keyevent"))
      if (apiLevel >= Build.VERSION_CODES.R) {
        capabilities.add("screenshot")
      } else {
        issues.add("当前系统为 Android API $apiLevel（低于 Android 11），无障碍截屏不可用，其余操控正常。")
      }
    } else if (enabledInSettings) {
      issues.add("系统设置中已开启无障碍权限，但服务进程尚未连接。")
      guidance.add("请在系统“无障碍”设置中找到 Glimmer Phone Control，先关闭再重新开启。")
      guidance.add("建议在系统电池设置中允许微光后台运行，避免无障碍服务被回收。")
    } else {
      issues.add("尚未开启 Android 无障碍服务，暂无法读取界面或执行点击输入。")
      guidance.add("点击前往系统“无障碍”设置，在已下载的应用中开启 Glimmer Phone Control。")
      guidance.add("若系统提示“受限制的设置”，请先在应用信息页右上角点击“允许受限制的设置”，再返回开启无障碍。")
    }
    return mapOf(
      "platform" to "android",
      "ready" to accessibilityEnabled,
      "controlMode" to if (accessibilityEnabled) "android_accessibility" else "unavailable",
      "accessibilityEnabled" to accessibilityEnabled,
      "androidApiLevel" to apiLevel,
      "capabilities" to capabilities,
      "issues" to issues,
      "guidance" to guidance
    )
  }

  private fun unavailableContextStatus(): Map<String, Any?> = mapOf(
    "platform" to "android",
    "ready" to false,
    "controlMode" to "unavailable",
    "accessibilityEnabled" to false,
    "androidApiLevel" to Build.VERSION.SDK_INT,
    "capabilities" to listOf("diagnostics"),
    "issues" to listOf("应用上下文尚未初始化完成。"),
    "guidance" to listOf("请回到微光前台页面后重新检查状态。")
  )

  private fun openSmsDraft(context: Context, payload: Map<String, Any?>): ServiceActionOutcome {
    val rawRecipients = (payload["recipients"] as? List<*>) ?: emptyList<Any?>()
    val recipients = rawRecipients.mapNotNull { entry ->
      (entry as? String)?.trim()?.takeIf { it.isNotEmpty() }
    }
    val body = (payload["body"] as? String).orEmpty()
    val recipientPart = recipients.joinToString(",")
    val smsUri = Uri.parse("smsto:${Uri.encode(recipientPart, ",;")}")
    val intent = Intent(Intent.ACTION_SENDTO, smsUri).apply {
      putExtra("sms_body", body)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    return try {
      context.startActivity(intent)
      ServiceActionOutcome(
        ok = true,
        data = mapOf(
          "presented" to true,
          "status" to "opened",
          "method" to "intent",
          "recipients" to recipients
        )
      )
    } catch (_: ActivityNotFoundException) {
      ServiceActionOutcome(
        ok = false,
        errorCode = "SMS_UNAVAILABLE",
        errorMessage = "未找到可发送短信的系统应用。"
      )
    } catch (_: SecurityException) {
      ServiceActionOutcome(
        ok = false,
        errorCode = "SMS_UNAVAILABLE",
        errorMessage = "系统拒绝打开短信草稿界面。"
      )
    }
  }

  private fun openNavigation(context: Context, payload: Map<String, Any?>): ServiceActionOutcome {
    val destination = (payload["destination"] as? String)?.trim().orEmpty()
    if (destination.isEmpty()) {
      return ServiceActionOutcome(
        ok = false,
        errorCode = "INVALID_ARGUMENT",
        errorMessage = "请提供导航目的地名称或地址。"
      )
    }
    val mode = when ((payload["mode"] as? String)?.trim()?.lowercase(Locale.ROOT)) {
      "walking" -> "walking"
      "transit" -> "transit"
      else -> "driving"
    }
    val provider = (payload["provider"] as? String)?.trim()?.lowercase(Locale.ROOT) ?: "auto"
    val amapMode = when (mode) {
      "transit" -> "1"
      "walking" -> "2"
      else -> "0"
    }
    val encodedDest = Uri.encode(destination)

    if (provider == "amap" || provider == "auto") {
      val amapUriString = "androidamap://route/plan/?sourceApplication=Glimmer&dname=$encodedDest&dev=0&t=$amapMode"
      val amapIntent = Intent(Intent.ACTION_VIEW, Uri.parse(amapUriString)).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      try {
        context.startActivity(amapIntent)
        return ServiceActionOutcome(
          ok = true,
          data = mapOf(
            "destination" to destination,
            "mode" to mode,
            "provider" to "amap",
            "url" to amapUriString
          )
        )
      } catch (_: ActivityNotFoundException) {
        if (provider == "amap") {
          return ServiceActionOutcome(
            ok = false,
            errorCode = "NAVIGATION_UNAVAILABLE",
            errorMessage = "未检测到已安装的高德地图应用。"
          )
        }
      } catch (_: SecurityException) {
        if (provider == "amap") {
          return ServiceActionOutcome(
            ok = false,
            errorCode = "NAVIGATION_UNAVAILABLE",
            errorMessage = "系统拒绝拉起高德地图导航。"
          )
        }
      }
    }

    val geoUriString = "geo:0,0?q=$encodedDest"
    val geoIntent = Intent(Intent.ACTION_VIEW, Uri.parse(geoUriString)).apply {
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    return try {
      context.startActivity(geoIntent)
      ServiceActionOutcome(
        ok = true,
        data = mapOf(
          "destination" to destination,
          "mode" to mode,
          "provider" to "geo",
          "url" to geoUriString
        )
      )
    } catch (_: ActivityNotFoundException) {
      ServiceActionOutcome(
        ok = false,
        errorCode = "NAVIGATION_UNAVAILABLE",
        errorMessage = "未找到可用的地图导航应用。"
      )
    } catch (_: SecurityException) {
      ServiceActionOutcome(
        ok = false,
        errorCode = "NAVIGATION_UNAVAILABLE",
        errorMessage = "系统拒绝打开地图导航应用。"
      )
    }
  }

  private fun launchAccessibilitySettings(context: Context): Boolean {
    val intent = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).apply {
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    return try {
      context.startActivity(intent)
      true
    } catch (_: ActivityNotFoundException) {
      false
    } catch (_: SecurityException) {
      false
    }
  }

  private fun listInstalledApps(
    context: Context,
    query: String?,
    limit: Int
  ): List<Map<String, String>> {
    val pm = context.packageManager
    val normalizedQuery = query?.trim()?.lowercase(Locale.ROOT).orEmpty()
    val maxResults = limit.coerceIn(1, MAX_APP_LIMIT)
    val seenPackages = HashSet<String>()
    val entries = mutableListOf<Map<String, String>>()
    for (info in queryLauncherActivities(pm)) {
      val packageName = info.activityInfo?.packageName.orEmpty()
      if (packageName.isNotEmpty() && seenPackages.add(packageName)) {
        val label = info.loadLabel(pm)?.toString()?.trim().orEmpty().ifEmpty { packageName }
        if (matchesAppQuery(packageName, label, normalizedQuery)) {
          entries.add(mapOf("id" to packageName, "name" to label))
        }
      }
    }
    return entries.sortedBy { entry -> entry["name"].orEmpty().lowercase(Locale.ROOT) }.take(maxResults)
  }

  private fun launchApp(context: Context, target: String): ServiceActionOutcome {
    val trimmed = target.trim()
    return if (trimmed.isEmpty()) {
      ServiceActionOutcome(
        ok = false,
        errorCode = "INVALID_PARAMETERS",
        errorMessage = "请提供要打开的应用名称或包名。"
      )
    } else {
      launchResolvedApp(context, trimmed)
    }
  }

  private fun launchResolvedApp(context: Context, target: String): ServiceActionOutcome {
    val pm = context.packageManager
    val resolved = resolveAppPackage(pm, target)
    return if (resolved == null) {
      ServiceActionOutcome(
        ok = false,
        errorCode = "APP_NOT_FOUND",
        errorMessage = "未找到匹配的应用：$target"
      )
    } else {
      startPackageActivity(context, pm, resolved.first, resolved.second)
    }
  }

  private fun startPackageActivity(
    context: Context,
    pm: PackageManager,
    packageName: String,
    appName: String
  ): ServiceActionOutcome {
    val launchIntent = pm.getLaunchIntentForPackage(packageName)?.apply {
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    return if (launchIntent == null) {
      ServiceActionOutcome(
        ok = false,
        errorCode = "APP_NOT_LAUNCHABLE",
        errorMessage = "应用 $appName 没有可启动的主入口。"
      )
    } else {
      try {
        context.startActivity(launchIntent)
        ServiceActionOutcome(
          ok = true,
          data = mapOf("id" to packageName, "name" to appName)
        )
      } catch (_: ActivityNotFoundException) {
        ServiceActionOutcome(
          ok = false,
          errorCode = "APP_LAUNCH_FAILED",
          errorMessage = "无法启动应用：$appName"
        )
      } catch (_: SecurityException) {
        ServiceActionOutcome(
          ok = false,
          errorCode = "APP_LAUNCH_FAILED",
          errorMessage = "系统拒绝启动应用：$appName"
        )
      }
    }
  }

  private fun resolveAppPackage(
    pm: PackageManager,
    target: String
  ): Pair<String, String>? {
    if (pm.getLaunchIntentForPackage(target) != null) {
      val appLabel = try {
        val info = pm.getApplicationInfo(target, 0)
        pm.getApplicationLabel(info)?.toString()?.trim().orEmpty().ifEmpty { target }
      } catch (_: PackageManager.NameNotFoundException) {
        target
      }
      return target to appLabel
    }
    val needle = target.lowercase(Locale.ROOT)
    val candidates = queryLauncherActivities(pm).mapNotNull { info ->
      val pkg = info.activityInfo?.packageName?.takeIf { it.isNotEmpty() }
      pkg?.let {
        val label = info.loadLabel(pm)?.toString()?.trim().orEmpty().ifEmpty { it }
        it to label
      }
    }
    val exactMatch = candidates.firstOrNull { (pkg, label) ->
      pkg.equals(target, ignoreCase = true) || label.equals(target, ignoreCase = true)
    }
    return exactMatch ?: candidates.firstOrNull { (pkg, label) ->
      label.lowercase(Locale.ROOT).contains(needle) || pkg.lowercase(Locale.ROOT).contains(needle)
    }
  }

  private fun queryLauncherActivities(pm: PackageManager): List<ResolveInfo> {
    val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      pm.queryIntentActivities(intent, PackageManager.ResolveInfoFlags.of(0L))
    } else {
      @Suppress("DEPRECATION")
      pm.queryIntentActivities(intent, 0)
    }
  }

  private fun matchesAppQuery(packageName: String, label: String, normalizedQuery: String): Boolean {
    return normalizedQuery.isEmpty() ||
      label.lowercase(Locale.ROOT).contains(normalizedQuery) ||
      packageName.lowercase(Locale.ROOT).contains(normalizedQuery)
  }

  private fun outcomeMap(outcome: ServiceActionOutcome): Map<String, Any?> {
    val map = LinkedHashMap<String, Any?>()
    map["ok"] = outcome.ok
    if (outcome.data != null) {
      map["data"] = outcome.data
    }
    if (outcome.errorCode != null) {
      map["errorCode"] = outcome.errorCode
    }
    if (outcome.errorMessage != null) {
      map["errorMessage"] = outcome.errorMessage
    }
    return map
  }

  private fun parseCoordinate(value: Any?): Float? {
    val raw = (value as? Number)?.toDouble()?.takeIf { it.isFinite() }
    return raw?.takeIf { it in 0.0..MAX_COORDINATE }?.toFloat()
  }

  private fun parseOptionalBoundedInt(
    value: Any?,
    defaultValue: Int,
    range: IntRange
  ): Int? {
    if (value == null) {
      return defaultValue
    }
    val raw = (value as? Number)?.toDouble()?.takeIf { it.isFinite() }
    val bounds = range.first.toDouble()..range.last.toDouble()
    return raw?.takeIf { it in bounds }?.roundToInt()?.takeIf { it in range }
  }

  private fun parseOptionalDuration(value: Any?, defaultValue: Long): Long? {
    if (value == null) {
      return defaultValue
    }
    val raw = (value as? Number)?.toDouble()?.takeIf { it.isFinite() }
    val bounds = MIN_DURATION_MS.toDouble()..MAX_DURATION_MS.toDouble()
    return raw?.takeIf { it in bounds }?.roundToLong()?.takeIf { it in MIN_DURATION_MS..MAX_DURATION_MS }
  }

  companion object {
    private const val DEFAULT_APP_LIMIT = 50
    private const val MAX_APP_LIMIT = 500
    private const val DEFAULT_TAP_DURATION_MS = 60L
    private const val DEFAULT_SWIPE_DURATION_MS = 280L
    private const val MIN_DURATION_MS = 1L
    private const val MAX_DURATION_MS = 60_000L
    private const val MAX_COORDINATE = 20_000.0
    private const val DEFAULT_SCREENSHOT_MAX_WIDTH = 1080
    private const val MIN_SCREENSHOT_WIDTH = 64
    private const val MAX_SCREENSHOT_WIDTH = 8192
    private const val DEFAULT_SCREENSHOT_QUALITY = 75
    private const val MIN_SCREENSHOT_QUALITY = 1
    private const val MAX_SCREENSHOT_QUALITY = 100
  }
}
