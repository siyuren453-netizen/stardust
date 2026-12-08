import ExpoModulesCore
import Foundation
import UIKit

private struct KnownIosApp: Sendable {
  let id: String
  let name: String
  let scheme: String
  let aliases: [String]
}

private enum NumericParseResult<Value> {
  case missing
  case valid(Value)
  case invalid(String)
}

private enum ParsedPhoneControlAction: Sendable {
  case diagnostics
  case listApps(query: String?, limit: Int)
  case openApp(target: String)
  case iosShortcut(name: String, inputText: String?, waitForCallback: Bool)
  case uiTree(maxDepth: Int, maxNodes: Int)
  case tap(x: Double, y: Double, durationMs: Int)
  case swipe(x1: Double, y1: Double, x2: Double, y2: Double, durationMs: Int)
  case typeText(text: String, submit: Bool)
  case keyevent(key: String)
  case screenshot(maxWidth: Int, quality: Int)
  case invalid(code: String, message: String)
}

public final class GlimmerPhoneControlModule: Module {
  private static let allCapabilities = [
    "ui_tree",
    "tap",
    "swipe",
    "type",
    "keyevent",
    "open_app",
    "list_apps",
    "screenshot",
    "ios_shortcut",
    "diagnostics"
  ]

  private static let shortcutsOnlyCapabilities = [
    "open_app",
    "list_apps",
    "ios_shortcut",
    "diagnostics"
  ]

  private static let knownApps: [KnownIosApp] = [
    KnownIosApp(
      id: "com.apple.Preferences",
      name: "设置",
      scheme: "App-prefs:",
      aliases: ["设置", "settings", "系统设置"]
    ),
    KnownIosApp(
      id: "com.apple.mobilesafari",
      name: "Safari 浏览器",
      scheme: "x-web-search://",
      aliases: ["safari", "浏览器", "网页"]
    ),
    KnownIosApp(
      id: "com.apple.shortcuts",
      name: "快捷指令",
      scheme: "shortcuts://",
      aliases: ["快捷指令", "shortcuts", "shortcut"]
    ),
    KnownIosApp(
      id: "com.tencent.xin",
      name: "微信",
      scheme: "weixin://",
      aliases: ["微信", "wechat", "weixin"]
    ),
    KnownIosApp(
      id: "com.alipay.iphoneclient",
      name: "支付宝",
      scheme: "alipay://",
      aliases: ["支付宝", "alipay"]
    ),
    KnownIosApp(
      id: "com.apple.mobilenotes",
      name: "备忘录",
      scheme: "mobilenotes://",
      aliases: ["备忘录", "notes", "笔记"]
    ),
    KnownIosApp(
      id: "com.apple.mobilecal",
      name: "日历",
      scheme: "calshow://",
      aliases: ["日历", "calendar"]
    ),
    KnownIosApp(
      id: "com.apple.Maps",
      name: "Apple 地图",
      scheme: "maps://",
      aliases: ["地图", "maps", "apple maps", "苹果地图"]
    ),
    KnownIosApp(
      id: "com.autonavi.amap",
      name: "高德地图",
      scheme: "iosamap://",
      aliases: ["高德", "高德地图", "amap"]
    ),
    KnownIosApp(
      id: "com.meituan.imeituan",
      name: "美团",
      scheme: "imeituan://",
      aliases: ["美团", "meituan"]
    ),
    KnownIosApp(
      id: "com.xingin.discover",
      name: "小红书",
      scheme: "xhsdiscover://",
      aliases: ["小红书", "xiaohongshu", "xhs", "rednote"]
    ),
    KnownIosApp(
      id: "tv.danmaku.bilianime",
      name: "哔哩哔哩",
      scheme: "bilibili://",
      aliases: ["哔哩哔哩", "b站", "bilibili"]
    ),
    KnownIosApp(
      id: "ph.telegra.Telegraph",
      name: "Telegram",
      scheme: "tg://",
      aliases: ["telegram", "tg", "电报"]
    ),
    KnownIosApp(
      id: "com.apple.mobileslideshow",
      name: "照片",
      scheme: "photos-redirect://",
      aliases: ["照片", "相册", "photos"]
    ),
    KnownIosApp(
      id: "com.apple.mobilemail",
      name: "邮件",
      scheme: "mailto:",
      aliases: ["邮件", "邮箱", "mail"]
    )
  ]

  private let wdaClient = WdaBridgeClient()

  public func definition() -> ModuleDefinition {
    Name("GlimmerPhoneControl")

    AsyncFunction("getStatus") { (options: [String: Any]?, promise: Promise) in
      let iosWdaUrl = options?["iosWdaUrl"] as? String
      let explicitWdaTest = (options?["explicitWdaTest"] as? Bool) ?? false
      let client = self.wdaClient
      Task {
        let status = await Self.collectStatus(
          client: client,
          iosWdaUrl: iosWdaUrl,
          explicitWdaTest: explicitWdaTest
        )
        promise.resolve(status)
      }
    }

    AsyncFunction("openAccessibilitySettings") { (promise: Promise) in
      promise.resolve(false)
    }

    AsyncFunction("listApps") { (query: String?, limit: Int?, promise: Promise) in
      let safeLimit = min(max(limit ?? 50, 1), 500)
      Task {
        let apps = await Self.listKnownApps(query: query, limit: safeLimit)
        promise.resolve(apps)
      }
    }

    AsyncFunction("openApp") { (target: String, iosWdaUrl: String?, promise: Promise) in
      let client = self.wdaClient
      Task {
        let result = await Self.openAppTarget(target: target, iosWdaUrl: iosWdaUrl, client: client)
        promise.resolve(result)
      }
    }

    AsyncFunction("runShortcut") {
      (
        name: String,
        inputText: String?,
        waitForCallback: Bool?,
        callbackRequestId: String?,
        callbackScheme: String?,
        promise: Promise
      ) in
      Task {
        let result = await Self.triggerShortcut(
          name: name,
          inputText: inputText,
          waitForCallback: waitForCallback ?? true,
          callbackRequestId: callbackRequestId,
          callbackScheme: callbackScheme
        )
        promise.resolve(result)
      }
    }

    AsyncFunction("consumePendingAssistantPrompt") {
      GlimmerAssistantHandoff.consumePrompt()
    }

    AsyncFunction("executeAction") { (payload: [String: Any], options: [String: Any]?, promise: Promise) in
      let parsedAction = Self.parseAction(payload)
      let iosWdaUrl = options?["iosWdaUrl"] as? String
      let callbackRequestId = options?["callbackRequestId"] as? String
      let callbackScheme = options?["callbackScheme"] as? String
      let client = self.wdaClient
      Task {
        let result = await Self.runAction(
          action: parsedAction,
          iosWdaUrl: iosWdaUrl,
          callbackRequestId: callbackRequestId,
          callbackScheme: callbackScheme,
          client: client
        )
        promise.resolve(result)
      }
    }
  }

  private static func collectStatus(
    client: WdaBridgeClient,
    iosWdaUrl: String?,
    explicitWdaTest: Bool = false
  ) async -> [String: Any] {
    let wdaStatus = await client.checkStatus(baseUrl: iosWdaUrl, explicitTest: explicitWdaTest)
    let shortcutsAvailable = await canOpenUrlString("shortcuts://")
    let controlMode: String
    let capabilities: [String]
    let ready: Bool
    if wdaStatus.reachable {
      controlMode = "ios_wda"
      capabilities = allCapabilities
      ready = true
    } else if shortcutsAvailable {
      controlMode = "ios_shortcuts_only"
      capabilities = shortcutsOnlyCapabilities
      ready = true
    } else {
      controlMode = "unavailable"
      capabilities = ["diagnostics"]
      ready = false
    }

    var issues = wdaStatus.issues
    var guidance = wdaStatus.guidance
    if !shortcutsAvailable && !wdaStatus.reachable {
      issues.append("未检测到系统“快捷指令”应用，请确认未卸载快捷指令。")
      guidance.append("可在 App Store 重新安装 Apple 官方“快捷指令”应用以启用基础操控。")
    }

    return [
      "platform": "ios",
      "ready": ready,
      "controlMode": controlMode,
      "capabilities": capabilities,
      "iosWdaUrl": wdaStatus.baseUrl,
      "iosWdaReachable": wdaStatus.reachable,
      "iosWdaStatus": wdaStatus.statusText,
      "iosShortcutsAvailable": shortcutsAvailable,
      "issues": issues,
      "guidance": guidance
    ]
  }

  private static func listKnownApps(query: String?, limit: Int) async -> [[String: Any]] {
    let needle = query?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() ?? ""
    let filtered = knownApps.filter { app in
      if needle.isEmpty {
        return true
      }
      return app.name.lowercased().contains(needle) ||
        app.id.lowercased().contains(needle) ||
        app.scheme.lowercased().contains(needle) ||
        app.aliases.contains { alias in alias.lowercased().contains(needle) }
    }

    var installedApps: [KnownIosApp] = []
    for app in filtered {
      if await canOpenUrlString(app.scheme) {
        installedApps.append(app)
      }
    }

    let ordered = Array(installedApps.prefix(limit))
    return ordered.map { app in
      [
        "id": app.id,
        "name": app.name,
        "scheme": app.scheme
      ]
    }
  }

  private static func openAppTarget(
    target: String,
    iosWdaUrl: String?,
    client: WdaBridgeClient
  ) async -> [String: Any] {
    let trimmed = target.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else {
      return failureResult(code: "INVALID_PARAMETERS", message: "请提供要打开的应用名称、Bundle ID 或 URL Scheme。")
    }

    let matched = matchKnownApp(trimmed)
    let candidateBundleId = matched?.id ?? (looksLikeBundleId(trimmed) ? trimmed : nil)

    if let bundleId = candidateBundleId {
      let status = await client.checkStatus(baseUrl: iosWdaUrl)
      if status.reachable {
        do {
          try await client.launchApp(baseUrl: iosWdaUrl, bundleId: bundleId)
          return successResult([
            "id": bundleId,
            "name": matched?.name ?? bundleId,
            "method": "wda"
          ])
        } catch {
          // Fall back to URL scheme launch when WDA launch fails.
        }
      }
    }

    let candidateScheme = matched?.scheme ?? (trimmed.contains(":") ? trimmed : nil)
    guard let scheme = candidateScheme, let url = URL(string: scheme) else {
      return failureResult(
        code: "APP_NOT_FOUND",
        message: "未匹配到 iOS 应用「\(trimmed)」。可连接 WDA 按 Bundle ID 启动，或传入已知应用名 / URL Scheme。"
      )
    }

    let opened = await openUrlOnMain(url)
    if opened {
      return successResult([
        "id": matched?.id ?? scheme,
        "name": matched?.name ?? trimmed,
        "scheme": scheme,
        "method": "url_scheme"
      ])
    }
    return failureResult(
      code: "APP_LAUNCH_FAILED",
      message: "无法通过系统 URL Scheme 打开「\(matched?.name ?? trimmed)」，请确认已安装该应用。"
    )
  }

  private static func triggerShortcut(
    name: String,
    inputText: String?,
    waitForCallback: Bool,
    callbackRequestId: String?,
    callbackScheme: String?
  ) async -> [String: Any] {
    let trimmedName = name.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmedName.isEmpty else {
      return failureResult(code: "INVALID_ARGUMENT", message: "请提供要运行的快捷指令名称。")
    }

    var components = URLComponents()
    components.scheme = "shortcuts"
    if waitForCallback {
      components.host = "x-callback-url"
      components.path = "/run-shortcut"
    } else {
      components.host = "run-shortcut"
    }

    var queryItems = [URLQueryItem(name: "name", value: trimmedName)]
    if let inputText, !inputText.isEmpty {
      queryItems.append(URLQueryItem(name: "input", value: "text"))
      queryItems.append(URLQueryItem(name: "text", value: inputText))
    }

    let resolvedRequestId = callbackRequestId?.trimmingCharacters(in: .whitespacesAndNewlines)
    let resolvedScheme = resolveCallbackScheme(callbackScheme)
    var effectiveRequestId: String?
    if waitForCallback {
      let requestId: String
      if let resolvedRequestId, !resolvedRequestId.isEmpty {
        requestId = resolvedRequestId
      } else {
        requestId = UUID().uuidString
      }
      effectiveRequestId = requestId
      queryItems.append(URLQueryItem(name: "x-source", value: "Glimmer"))
      queryItems.append(
        URLQueryItem(
          name: "x-success",
          value: buildCallbackUrl(scheme: resolvedScheme, requestId: requestId, status: "success")
        )
      )
      queryItems.append(
        URLQueryItem(
          name: "x-cancel",
          value: buildCallbackUrl(scheme: resolvedScheme, requestId: requestId, status: "cancel")
        )
      )
      queryItems.append(
        URLQueryItem(
          name: "x-error",
          value: buildCallbackUrl(scheme: resolvedScheme, requestId: requestId, status: "error")
        )
      )
    }
    components.queryItems = queryItems

    guard let url = components.url else {
      return failureResult(code: "INVALID_ARGUMENT", message: "无法构造快捷指令调用链接。")
    }
    let opened = await openUrlOnMain(url)
    if opened {
      var data: [String: Any] = [
        "name": trimmedName,
        "url": url.absoluteString,
        "waitForCallback": waitForCallback,
        "callbackScheme": resolvedScheme
      ]
      if let effectiveRequestId {
        data["callbackRequestId"] = effectiveRequestId
      }
      return successResult(data)
    }
    return failureResult(
      code: "SHORTCUT_OPEN_FAILED",
      message: "未能唤起 Apple“快捷指令”，请确认设备已安装“快捷指令”应用。"
    )
  }

  private static func runAction(
    action: ParsedPhoneControlAction,
    iosWdaUrl: String?,
    callbackRequestId: String?,
    callbackScheme: String?,
    client: WdaBridgeClient
  ) async -> [String: Any] {
    switch action {
    case .diagnostics:
      let status = await collectStatus(client: client, iosWdaUrl: iosWdaUrl)
      return successResult(status)
    case .listApps(let query, let limit):
      let apps = await listKnownApps(query: query, limit: limit)
      return successResult(["apps": apps])
    case .openApp(let target):
      return await openAppTarget(target: target, iosWdaUrl: iosWdaUrl, client: client)
    case .iosShortcut(let name, let inputText, let waitForCallback):
      return await triggerShortcut(
        name: name,
        inputText: inputText,
        waitForCallback: waitForCallback,
        callbackRequestId: callbackRequestId,
        callbackScheme: callbackScheme
      )
    case .invalid(let code, let message):
      return failureResult(code: code, message: message)
    default:
      return await runWdaAction(action: action, iosWdaUrl: iosWdaUrl, client: client)
    }
  }

  private static func runWdaAction(
    action: ParsedPhoneControlAction,
    iosWdaUrl: String?,
    client: WdaBridgeClient
  ) async -> [String: Any] {
    do {
      switch action {
      case .uiTree(let maxDepth, let maxNodes):
        let tree = try await client.fetchUiTree(baseUrl: iosWdaUrl, maxDepth: maxDepth, maxNodes: maxNodes)
        return successResult(tree.toDictionary())
      case .tap(let x, let y, let durationMs):
        try await client.tap(baseUrl: iosWdaUrl, x: x, y: y, durationMs: durationMs)
        return successResult(["x": x, "y": y, "durationMs": durationMs])
      case .swipe(let x1, let y1, let x2, let y2, let durationMs):
        try await client.swipe(baseUrl: iosWdaUrl, x1: x1, y1: y1, x2: x2, y2: y2, durationMs: durationMs)
        return successResult(["x1": x1, "y1": y1, "x2": x2, "y2": y2, "durationMs": durationMs])
      case .typeText(let text, let submit):
        try await client.typeText(baseUrl: iosWdaUrl, text: text, submit: submit)
        return successResult(["length": text.count, "submitted": submit])
      case .keyevent(let key):
        try await client.pressKey(baseUrl: iosWdaUrl, key: key)
        return successResult(["key": key])
      case .screenshot(let maxWidth, let quality):
        let shot = try await client.captureScreenshot(baseUrl: iosWdaUrl, maxWidth: maxWidth, quality: quality)
        return successResult(shot.toDictionary())
      default:
        return failureResult(code: "UNSUPPORTED_ACTION", message: "不支持的操作类型。")
      }
    } catch let error as WdaBridgeError {
      return failureResult(code: error.errorCode, message: error.localizedMessage)
    } catch {
      return failureResult(
        code: "WDA_ACTION_FAILED",
        message: "执行 iOS WDA 操作失败：\(error.localizedDescription)"
      )
    }
  }

  private static func parseAction(_ payload: [String: Any]) -> ParsedPhoneControlAction {
    guard let action = payload["action"] as? String else {
      return .invalid(code: "INVALID_ARGUMENT", message: "缺少 action 字段。")
    }
    switch action {
    case "diagnostics":
      return .diagnostics
    case "list_apps":
      return parseListAppsAction(payload)
    case "open_app":
      return .openApp(target: (payload["target"] as? String) ?? "")
    case "ios_shortcut":
      return .iosShortcut(
        name: (payload["name"] as? String) ?? "",
        inputText: payload["inputText"] as? String,
        waitForCallback: (payload["waitForCallback"] as? Bool) ?? true
      )
    case "ui_tree":
      return parseUiTreeAction(payload)
    case "tap":
      return parseTapAction(payload)
    case "swipe":
      return parseSwipeAction(payload)
    case "type":
      return .typeText(
        text: (payload["text"] as? String) ?? "",
        submit: (payload["submit"] as? Bool) ?? false
      )
    case "keyevent":
      return .keyevent(key: (payload["key"] as? String) ?? "")
    case "screenshot":
      return parseScreenshotAction(payload)
    default:
      return .invalid(code: "UNSUPPORTED_ACTION", message: "未知的手机控制动作：\(action)")
    }
  }

  private static func parseListAppsAction(_ payload: [String: Any]) -> ParsedPhoneControlAction {
    switch parseBoundedInt(payload["limit"], min: 1, max: 500, label: "limit") {
    case .missing:
      return .listApps(query: payload["query"] as? String, limit: 50)
    case .valid(let limit):
      return .listApps(query: payload["query"] as? String, limit: limit)
    case .invalid(let message):
      return .invalid(code: "INVALID_ARGUMENT", message: message)
    }
  }

  private static func parseUiTreeAction(_ payload: [String: Any]) -> ParsedPhoneControlAction {
    let maxDepth: Int
    switch parseBoundedInt(payload["maxDepth"], min: 1, max: 64, label: "maxDepth") {
    case .missing:
      maxDepth = 14
    case .valid(let value):
      maxDepth = value
    case .invalid(let message):
      return .invalid(code: "INVALID_ARGUMENT", message: message)
    }

    let maxNodes: Int
    switch parseBoundedInt(payload["maxNodes"], min: 1, max: 2000, label: "maxNodes") {
    case .missing:
      maxNodes = 220
    case .valid(let value):
      maxNodes = value
    case .invalid(let message):
      return .invalid(code: "INVALID_ARGUMENT", message: message)
    }
    return .uiTree(maxDepth: maxDepth, maxNodes: maxNodes)
  }

  private static func parseTapAction(_ payload: [String: Any]) -> ParsedPhoneControlAction {
    guard case .valid(let x) = parseBoundedDouble(payload["x"], min: 0, max: 20_000, label: "x"),
          case .valid(let y) = parseBoundedDouble(payload["y"], min: 0, max: 20_000, label: "y") else {
      return .invalid(code: "INVALID_ARGUMENT", message: "点击操作坐标 x、y 必须为 0 到 20000 之间的有限数字。")
    }
    let durationMs: Int
    switch parseBoundedInt(payload["durationMs"], min: 1, max: 60_000, label: "durationMs") {
    case .missing:
      durationMs = 60
    case .valid(let value):
      durationMs = value
    case .invalid(let message):
      return .invalid(code: "INVALID_ARGUMENT", message: message)
    }
    return .tap(x: x, y: y, durationMs: durationMs)
  }

  private static func parseSwipeAction(_ payload: [String: Any]) -> ParsedPhoneControlAction {
    guard case .valid(let x1) = parseBoundedDouble(payload["x1"], min: 0, max: 20_000, label: "x1"),
          case .valid(let y1) = parseBoundedDouble(payload["y1"], min: 0, max: 20_000, label: "y1"),
          case .valid(let x2) = parseBoundedDouble(payload["x2"], min: 0, max: 20_000, label: "x2"),
          case .valid(let y2) = parseBoundedDouble(payload["y2"], min: 0, max: 20_000, label: "y2") else {
      return .invalid(code: "INVALID_ARGUMENT", message: "滑动操作起止坐标必须为 0 到 20000 之间的有限数字。")
    }
    let durationMs: Int
    switch parseBoundedInt(payload["durationMs"], min: 1, max: 60_000, label: "durationMs") {
    case .missing:
      durationMs = 280
    case .valid(let value):
      durationMs = value
    case .invalid(let message):
      return .invalid(code: "INVALID_ARGUMENT", message: message)
    }
    return .swipe(x1: x1, y1: y1, x2: x2, y2: y2, durationMs: durationMs)
  }

  private static func parseScreenshotAction(_ payload: [String: Any]) -> ParsedPhoneControlAction {
    let maxWidth: Int
    switch parseBoundedInt(payload["maxWidth"], min: 64, max: 8192, label: "maxWidth") {
    case .missing:
      maxWidth = 1080
    case .valid(let value):
      maxWidth = value
    case .invalid(let message):
      return .invalid(code: "INVALID_ARGUMENT", message: message)
    }

    let quality: Int
    switch parseBoundedInt(payload["quality"], min: 1, max: 100, label: "quality") {
    case .missing:
      quality = 75
    case .valid(let value):
      quality = value
    case .invalid(let message):
      return .invalid(code: "INVALID_ARGUMENT", message: message)
    }
    return .screenshot(maxWidth: maxWidth, quality: quality)
  }

  private static func matchKnownApp(_ target: String) -> KnownIosApp? {
    let needle = target.lowercased()
    if let exact = knownApps.first(where: { app in
      app.id.lowercased() == needle ||
        app.name.lowercased() == needle ||
        app.scheme.lowercased() == needle ||
        app.aliases.contains { alias in alias.lowercased() == needle }
    }) {
      return exact
    }
    return knownApps.first { app in
      app.name.lowercased().contains(needle) ||
        app.aliases.contains { alias in alias.lowercased().contains(needle) }
    }
  }

  private static func looksLikeBundleId(_ value: String) -> Bool {
    !value.contains(":") && !value.contains(" ") && value.contains(".")
  }

  private static func resolveCallbackScheme(_ preferred: String?) -> String {
    if let validPreferred = sanitizeUrlScheme(preferred) {
      return validPreferred
    }
    if let urlTypes = Bundle.main.object(forInfoDictionaryKey: "CFBundleURLTypes") as? [[String: Any]] {
      for entry in urlTypes {
        if let schemes = entry["CFBundleURLSchemes"] as? [String] {
          for candidate in schemes {
            if let valid = sanitizeUrlScheme(candidate) {
              return valid
            }
          }
        }
      }
    }
    return "glimmer"
  }

  private static func sanitizeUrlScheme(_ raw: String?) -> String? {
    guard let trimmed = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else {
      return nil
    }
    let scalars = trimmed.unicodeScalars
    guard let first = scalars.first, isAsciiLetter(first) else {
      return nil
    }
    let allValid = scalars.allSatisfy { scalar in isValidSchemeBodyScalar(scalar) }
    return allValid ? trimmed.lowercased() : nil
  }

  private static func isAsciiLetter(_ scalar: Unicode.Scalar) -> Bool {
    (scalar.value >= 65 && scalar.value <= 90) || (scalar.value >= 97 && scalar.value <= 122)
  }

  private static func isValidSchemeBodyScalar(_ scalar: Unicode.Scalar) -> Bool {
    isAsciiLetter(scalar) ||
      (scalar.value >= 48 && scalar.value <= 57) ||
      scalar.value == 43 ||
      scalar.value == 45 ||
      scalar.value == 46
  }

  private static func buildCallbackUrl(scheme: String, requestId: String, status: String) -> String {
    var components = URLComponents()
    components.scheme = scheme
    components.host = "phone-control"
    components.path = "/callback"
    components.queryItems = [
      URLQueryItem(name: "requestId", value: requestId),
      URLQueryItem(name: "status", value: status)
    ]
    return components.url?.absoluteString ?? "\(scheme)://phone-control/callback?requestId=\(requestId)"
  }

  @MainActor
  private static func canOpenUrlString(_ raw: String) -> Bool {
    guard let url = URL(string: raw) else {
      return false
    }
    return UIApplication.shared.canOpenURL(url)
  }

  @MainActor
  private static func openUrlOnMain(_ url: URL) async -> Bool {
    await UIApplication.shared.open(url)
  }

  private static func successResult(_ data: [String: Any]) -> [String: Any] {
    [
      "ok": true,
      "data": data
    ]
  }

  private static func failureResult(code: String, message: String) -> [String: Any] {
    [
      "ok": false,
      "errorCode": code,
      "errorMessage": message
    ]
  }

  private static func parseBoundedInt(
    _ raw: Any?,
    min minValue: Int,
    max maxValue: Int,
    label: String
  ) -> NumericParseResult<Int> {
    guard let raw, !(raw is NSNull) else {
      return .missing
    }
    if raw is Bool {
      return .invalid("\(label) 必须是有效整数（\(minValue)...\(maxValue)）。")
    }
    let parsed: Int?
    if let intVal = raw as? Int {
      parsed = intVal
    } else if let doubleVal = raw as? Double {
      parsed = doubleVal.isFinite ? Int(exactly: doubleVal.rounded()) : nil
    } else if let number = raw as? NSNumber {
      let doubleVal = number.doubleValue
      parsed = doubleVal.isFinite ? Int(exactly: doubleVal.rounded()) : nil
    } else {
      parsed = nil
    }
    guard let value = parsed, value >= minValue, value <= maxValue else {
      return .invalid("\(label) 超出允许范围（\(minValue)...\(maxValue)）或不是有效数字。")
    }
    return .valid(value)
  }

  private static func parseBoundedDouble(
    _ raw: Any?,
    min minValue: Double,
    max maxValue: Double,
    label: String
  ) -> NumericParseResult<Double> {
    guard let raw, !(raw is NSNull) else {
      return .missing
    }
    if raw is Bool {
      return .invalid("\(label) 必须是有限数字。")
    }
    let parsed: Double?
    if let doubleVal = raw as? Double {
      parsed = doubleVal
    } else if let intVal = raw as? Int {
      parsed = Double(intVal)
    } else if let number = raw as? NSNumber {
      parsed = number.doubleValue
    } else {
      parsed = nil
    }
    guard let value = parsed, value.isFinite, value >= minValue, value <= maxValue else {
      return .invalid("\(label) 超出允许范围或不是有限数字。")
    }
    return .valid(value)
  }
}
