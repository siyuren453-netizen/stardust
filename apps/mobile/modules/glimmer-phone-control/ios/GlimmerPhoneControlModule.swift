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
  case remindersList(includeCompleted: Bool, listName: String?, limit: Int)
  case remindersCreate(title: String, notes: String?, dueIso: String?, listName: String?, priority: Int?)
  case remindersComplete(reminderId: String?, title: String?)
  case calendarList(startIso: String?, endIso: String?, limit: Int)
  case calendarCreate(title: String, startIso: String, endIso: String?, location: String?, notes: String?)
  case contactsSearch(query: String, limit: Int)
  case smsDraft(recipients: [String], body: String)
  case openNavigation(destination: String, mode: String?, provider: String?)
  case ocrImage(base64: String?, filePath: String?)
  case invalid(code: String, message: String)
}

public final class GlimmerPhoneControlModule: Module {
  private static let nativeToolCapabilities = [
    "reminders",
    "calendar",
    "contacts",
    "sms_draft",
    "navigation",
    "ocr",
    "open_app",
    "list_apps",
    "diagnostics"
  ]

  private static let wdaInteractiveCapabilities = [
    "tap",
    "swipe",
    "type",
    "keyevent"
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
      id: "com.baidu.map",
      name: "百度地图",
      scheme: "baidumap://",
      aliases: ["百度地图", "baidumap"]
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
  private let coreDeviceClient = CoreDeviceBridgeClient()

  public func definition() -> ModuleDefinition {
    Name("GlimmerPhoneControl")

    AsyncFunction("getStatus") { (options: [String: Any]?, promise: Promise) in
      let iosWdaUrl = options?["iosWdaUrl"] as? String
      let iosTunnelAddress = options?["iosTunnelAddress"] as? String
      let explicitWdaTest = (options?["explicitWdaTest"] as? Bool) ?? false
      let explicitCoreDeviceProbe = (options?["explicitCoreDeviceProbe"] as? Bool) ?? false
      let wda = self.wdaClient
      let coreDevice = self.coreDeviceClient
      Task {
        let status = await Self.collectStatus(
          wdaClient: wda,
          coreDeviceClient: coreDevice,
          iosWdaUrl: iosWdaUrl,
          iosTunnelAddress: iosTunnelAddress,
          explicitWdaTest: explicitWdaTest,
          explicitCoreDeviceProbe: explicitCoreDeviceProbe
        )
        promise.resolve(status)
      }
    }

    AsyncFunction("getPairingFileInfo") { (promise: Promise) in
      let coreDevice = self.coreDeviceClient
      Task {
        let info = await coreDevice.getPairingFileInfo()
        promise.resolve(info.toDictionary())
      }
    }

    AsyncFunction("importPairingFile") { (base64Content: String, fileName: String?, promise: Promise) in
      let coreDevice = self.coreDeviceClient
      Task {
        let result = await coreDevice.importPairingFile(
          base64Content: base64Content,
          fileName: fileName
        )
        promise.resolve(result.toDictionary())
      }
    }

    AsyncFunction("clearPairingFile") { (promise: Promise) in
      let coreDevice = self.coreDeviceClient
      Task {
        let cleared = await coreDevice.clearPairingFile()
        promise.resolve(cleared)
      }
    }

    AsyncFunction("openAccessibilitySettings") { (promise: Promise) in
      promise.resolve(false)
    }

    AsyncFunction("listApps") { (query: String?, limit: Int?, promise: Promise) in
      let safeLimit = min(max(limit ?? 50, 1), 500)
      let coreDevice = self.coreDeviceClient
      Task {
        let apps = await Self.listAppsBestEffort(
          coreDeviceClient: coreDevice,
          iosTunnelAddress: nil,
          query: query,
          limit: safeLimit
        )
        promise.resolve(apps.apps)
      }
    }

    AsyncFunction("openApp") { (target: String, iosWdaUrl: String?, promise: Promise) in
      let wda = self.wdaClient
      let coreDevice = self.coreDeviceClient
      Task {
        let result = await Self.openAppTarget(
          target: target,
          iosWdaUrl: iosWdaUrl,
          iosTunnelAddress: nil,
          wdaClient: wda,
          coreDeviceClient: coreDevice
        )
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
      let iosTunnelAddress = options?["iosTunnelAddress"] as? String
      let callbackRequestId = options?["callbackRequestId"] as? String
      let callbackScheme = options?["callbackScheme"] as? String
      let wda = self.wdaClient
      let coreDevice = self.coreDeviceClient
      Task {
        let result = await Self.runAction(
          action: parsedAction,
          iosWdaUrl: iosWdaUrl,
          iosTunnelAddress: iosTunnelAddress,
          callbackRequestId: callbackRequestId,
          callbackScheme: callbackScheme,
          wdaClient: wda,
          coreDeviceClient: coreDevice
        )
        promise.resolve(result)
      }
    }
  }

  // MARK: - Status & Diagnostics

  private static func collectStatus(
    wdaClient: WdaBridgeClient,
    coreDeviceClient: CoreDeviceBridgeClient,
    iosWdaUrl: String?,
    iosTunnelAddress: String?,
    explicitWdaTest: Bool = false,
    explicitCoreDeviceProbe: Bool = false
  ) async -> [String: Any] {
    let resolvedTunnelAddress = CoreDeviceBridgeClient.normalizeTunnelAddress(iosTunnelAddress)
    let pairingInfo = await coreDeviceClient.getPairingFileInfo()
    let shortcutsAvailable = await canOpenUrlString("shortcuts://")

    let coreDeviceProbe: CoreDeviceProbeResult
    if pairingInfo.imported || explicitCoreDeviceProbe {
      coreDeviceProbe = await coreDeviceClient.probe(tunnelAddress: resolvedTunnelAddress)
    } else {
      let quietStatusText = CoreDeviceBridgeClient.isBundled
        ? "未导入配对文件（原生系统工具已就绪）"
        : "原生系统工具已就绪（当前安装包未内置 CoreDevice）"
      coreDeviceProbe = CoreDeviceProbeResult(
        bundled: CoreDeviceBridgeClient.isBundled,
        pairingImported: false,
        pairingDeviceName: nil,
        tunnelAddress: resolvedTunnelAddress,
        connected: false,
        screenshotReady: false,
        statusText: quietStatusText,
        issues: [],
        guidance: []
      )
    }

    let wdaStatus = await wdaClient.checkStatus(baseUrl: iosWdaUrl, explicitTest: explicitWdaTest)
    let tunnelWdaReachable: Bool
    if !wdaStatus.reachable && coreDeviceProbe.connected {
      tunnelWdaReachable = await coreDeviceClient.probeWdaOverTunnel(tunnelAddress: resolvedTunnelAddress)
    } else {
      tunnelWdaReachable = false
    }
    let effectiveWdaReachable = wdaStatus.reachable || tunnelWdaReachable
    let effectiveWdaStatusText: String
    if wdaStatus.reachable {
      effectiveWdaStatusText = wdaStatus.statusText
    } else if tunnelWdaReachable {
      effectiveWdaStatusText = "已通过 CoreDevice 隧道连接本机 WDA（8100）"
    } else {
      effectiveWdaStatusText = wdaStatus.statusText
    }

    var capabilities = nativeToolCapabilities
    if shortcutsAvailable {
      appendUnique("ios_shortcut", to: &capabilities)
    }

    let controlMode: String
    if coreDeviceProbe.connected {
      controlMode = "ios_coredevice"
      if coreDeviceProbe.screenshotReady || effectiveWdaReachable {
        appendUnique("screenshot", to: &capabilities)
        appendUnique("ui_tree", to: &capabilities)
      }
      if effectiveWdaReachable {
        for cap in wdaInteractiveCapabilities {
          appendUnique(cap, to: &capabilities)
        }
      }
    } else if wdaStatus.reachable {
      controlMode = "ios_wda"
      appendUnique("ui_tree", to: &capabilities)
      appendUnique("screenshot", to: &capabilities)
      for cap in wdaInteractiveCapabilities {
        appendUnique(cap, to: &capabilities)
      }
    } else {
      controlMode = "ios_native_tools"
    }

    var issues: [String] = []
    var guidance: [String] = []

    if pairingInfo.imported || explicitCoreDeviceProbe {
      for item in coreDeviceProbe.issues {
        appendUnique(item, to: &issues)
      }
      for item in coreDeviceProbe.guidance {
        appendUnique(item, to: &guidance)
      }
    }

    if !effectiveWdaReachable {
      for item in wdaStatus.issues {
        appendUnique(item, to: &issues)
      }
      for item in wdaStatus.guidance {
        appendUnique(item, to: &guidance)
      }
    }

    return [
      "platform": "ios",
      "ready": true,
      "controlMode": controlMode,
      "capabilities": capabilities,
      "iosCoreDeviceBundled": coreDeviceProbe.bundled,
      "iosPairingFileImported": pairingInfo.imported,
      "iosPairingDeviceName": pairingInfo.deviceName ?? NSNull(),
      "iosTunnelAddress": resolvedTunnelAddress,
      "iosCoreDeviceConnected": coreDeviceProbe.connected,
      "iosCoreDeviceScreenshotReady": coreDeviceProbe.screenshotReady,
      "iosCoreDeviceStatus": coreDeviceProbe.statusText,
      "iosNativeToolsAvailable": true,
      "iosWdaUrl": wdaStatus.baseUrl,
      "iosWdaReachable": effectiveWdaReachable,
      "iosWdaStatus": effectiveWdaStatusText,
      "iosShortcutsAvailable": shortcutsAvailable,
      "issues": issues,
      "guidance": guidance
    ]
  }

  // MARK: - App Listing & Launch

  private static func listAppsBestEffort(
    coreDeviceClient: CoreDeviceBridgeClient,
    iosTunnelAddress: String?,
    query: String?,
    limit: Int
  ) async -> (apps: [[String: Any]], source: String) {
    if CoreDeviceBridgeClient.isBundled {
      let pairingInfo = await coreDeviceClient.getPairingFileInfo()
      if pairingInfo.imported {
        if let installed = try? await coreDeviceClient.listInstalledApps(
          tunnelAddress: iosTunnelAddress,
          query: query,
          limit: limit
        ) {
          return (installed.map { $0.toDictionary() }, "coredevice")
        }
      }
    }
    let known = await listKnownApps(query: query, limit: limit)
    return (known, "url_scheme")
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
    iosTunnelAddress: String?,
    wdaClient: WdaBridgeClient,
    coreDeviceClient: CoreDeviceBridgeClient
  ) async -> [String: Any] {
    let trimmed = target.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else {
      return failureResult(code: "INVALID_PARAMETERS", message: "请提供要打开的应用名称、Bundle ID 或 URL Scheme。")
    }

    let matched = matchKnownApp(trimmed)
    let candidateBundleId = matched?.id ?? (looksLikeBundleId(trimmed) ? trimmed : nil)

    if CoreDeviceBridgeClient.isBundled {
      let pairingInfo = await coreDeviceClient.getPairingFileInfo()
      if pairingInfo.imported {
        do {
          let launched = try await coreDeviceClient.launchApp(
            tunnelAddress: iosTunnelAddress,
            target: trimmed,
            preferredBundleId: candidateBundleId,
            preferredName: matched?.name
          )
          return successResult(launched.toDictionary())
        } catch {
          // Fall back to WDA or URL scheme when CoreDevice tunnel is unavailable or app launch fails.
        }
      }
    }

    if let bundleId = candidateBundleId {
      let status = await wdaClient.checkStatus(baseUrl: iosWdaUrl)
      if status.reachable {
        do {
          try await wdaClient.launchApp(baseUrl: iosWdaUrl, bundleId: bundleId)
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
        message: "未匹配到 iOS 应用「\(trimmed)」。导入配对文件开启 CoreDevice 隧道后可按名称或 Bundle ID 启动手机上的任意应用。"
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

  // MARK: - Shortcuts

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

  // MARK: - Action Dispatch

  private static func runAction(
    action: ParsedPhoneControlAction,
    iosWdaUrl: String?,
    iosTunnelAddress: String?,
    callbackRequestId: String?,
    callbackScheme: String?,
    wdaClient: WdaBridgeClient,
    coreDeviceClient: CoreDeviceBridgeClient
  ) async -> [String: Any] {
    switch action {
    case .diagnostics:
      let status = await collectStatus(
        wdaClient: wdaClient,
        coreDeviceClient: coreDeviceClient,
        iosWdaUrl: iosWdaUrl,
        iosTunnelAddress: iosTunnelAddress
      )
      return successResult(status)

    case .listApps(let query, let limit):
      let result = await listAppsBestEffort(
        coreDeviceClient: coreDeviceClient,
        iosTunnelAddress: iosTunnelAddress,
        query: query,
        limit: limit
      )
      return successResult([
        "apps": result.apps,
        "source": result.source
      ])

    case .openApp(let target):
      return await openAppTarget(
        target: target,
        iosWdaUrl: iosWdaUrl,
        iosTunnelAddress: iosTunnelAddress,
        wdaClient: wdaClient,
        coreDeviceClient: coreDeviceClient
      )

    case .iosShortcut(let name, let inputText, let waitForCallback):
      return await triggerShortcut(
        name: name,
        inputText: inputText,
        waitForCallback: waitForCallback,
        callbackRequestId: callbackRequestId,
        callbackScheme: callbackScheme
      )

    case .remindersList,
         .remindersCreate,
         .remindersComplete,
         .calendarList,
         .calendarCreate,
         .contactsSearch,
         .smsDraft,
         .openNavigation,
         .ocrImage:
      return await runNativeSystemToolAction(
        action,
        iosWdaUrl: iosWdaUrl,
        iosTunnelAddress: iosTunnelAddress,
        wdaClient: wdaClient,
        coreDeviceClient: coreDeviceClient
      )

    case .screenshot(let maxWidth, let quality):
      return await runScreenshotAction(
        maxWidth: maxWidth,
        quality: quality,
        iosWdaUrl: iosWdaUrl,
        iosTunnelAddress: iosTunnelAddress,
        wdaClient: wdaClient,
        coreDeviceClient: coreDeviceClient
      )

    case .uiTree(let maxDepth, let maxNodes):
      return await runUiTreeAction(
        maxDepth: maxDepth,
        maxNodes: maxNodes,
        iosWdaUrl: iosWdaUrl,
        iosTunnelAddress: iosTunnelAddress,
        wdaClient: wdaClient,
        coreDeviceClient: coreDeviceClient
      )

    case .tap,
         .swipe,
         .typeText,
         .keyevent:
      return await runInteractiveAction(
        action: action,
        iosWdaUrl: iosWdaUrl,
        iosTunnelAddress: iosTunnelAddress,
        wdaClient: wdaClient,
        coreDeviceClient: coreDeviceClient
      )

    case .invalid(let code, let message):
      return failureResult(code: code, message: message)
    }
  }

  private static func runNativeSystemToolAction(
    _ action: ParsedPhoneControlAction,
    iosWdaUrl: String?,
    iosTunnelAddress: String?,
    wdaClient: WdaBridgeClient,
    coreDeviceClient: CoreDeviceBridgeClient
  ) async -> [String: Any] {
    do {
      switch action {
      case .remindersList(let includeCompleted, let listName, let limit):
        let result = try await IosSystemTools.listReminders(
          includeCompleted: includeCompleted,
          listName: listName,
          limit: limit
        )
        return successResult(result.toDictionary())

      case .remindersCreate(let title, let notes, let dueIso, let listName, let priority):
        let item = try await IosSystemTools.createReminder(
          title: title,
          notes: notes,
          dueIso: dueIso,
          listName: listName,
          priority: priority
        )
        return successResult(["reminder": item.toDictionary()])

      case .remindersComplete(let reminderId, let title):
        let item = try await IosSystemTools.completeReminder(reminderId: reminderId, title: title)
        return successResult(["reminder": item.toDictionary()])

      case .calendarList(let startIso, let endIso, let limit):
        let result = try await IosSystemTools.listCalendarEvents(
          startIso: startIso,
          endIso: endIso,
          limit: limit
        )
        return successResult(result.toDictionary())

      case .calendarCreate(let title, let startIso, let endIso, let location, let notes):
        let item = try await IosSystemTools.createCalendarEvent(
          title: title,
          startIso: startIso,
          endIso: endIso,
          location: location,
          notes: notes
        )
        return successResult(["event": item.toDictionary()])

      case .contactsSearch(let query, let limit):
        let result = try await IosSystemTools.searchContacts(query: query, limit: limit)
        return successResult(result.toDictionary())

      case .smsDraft(let recipients, let body):
        let result = try await IosSystemTools.presentSmsDraft(recipients: recipients, body: body)
        return successResult(result.toDictionary())

      case .openNavigation(let destination, let mode, let provider):
        let result = try await IosSystemTools.openNavigation(
          destination: destination,
          mode: mode,
          provider: provider
        )
        return successResult(result.toDictionary())

      case .ocrImage(let base64, let filePath):
        let hasBase64 = !(base64?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ?? true)
        let hasFilePath = !(filePath?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ?? true)
        if !hasBase64 && !hasFilePath {
          let pairingInfo = await coreDeviceClient.getPairingFileInfo()
          if CoreDeviceBridgeClient.isBundled && pairingInfo.imported {
            do {
              let pngData = try await coreDeviceClient.captureRawScreenshotPng(
                tunnelAddress: iosTunnelAddress
              )
              let logicalSize = await IosSystemTools.currentScreenLogicalSize()
              let result = try await IosSystemTools.recognizeText(
                imageData: pngData,
                screenWidthPt: logicalSize.width,
                screenHeightPt: logicalSize.height,
                maxNodes: 400
              )
              return successResult(result.toDictionary(mode: "coredevice_ocr"))
            } catch {
              // Fall through to WDA screenshot fallback if CoreDevice tunnel is unavailable.
            }
          }
          if let wdaShot = try? await wdaClient.captureScreenshot(
            baseUrl: iosWdaUrl,
            maxWidth: 1600,
            quality: 90
          ), let decoded = Data(base64Encoded: wdaShot.base64, options: .ignoreUnknownCharacters) {
            let logicalSize = await IosSystemTools.currentScreenLogicalSize()
            let result = try await IosSystemTools.recognizeText(
              imageData: decoded,
              screenWidthPt: logicalSize.width,
              screenHeightPt: logicalSize.height,
              maxNodes: 400
            )
            return successResult(result.toDictionary(mode: "wda_ocr"))
          }
          return failureResult(
            code: "INVALID_ARGUMENT",
            message: "未提供 base64 或 filePath，且当前无法通过 CoreDevice/WDA 截取实时屏幕。请传入图片参数，或开启 LocalDevVPN 隧道后重试。"
          )
        }
        let result = try await IosSystemTools.ocrImage(base64: base64, filePath: filePath)
        return successResult(result.toDictionary(mode: "vision_ocr"))

      default:
        return failureResult(code: "UNSUPPORTED_ACTION", message: "不支持的系统工具操作类型。")
      }
    } catch let error as IosSystemToolError {
      return failureResult(code: error.errorCode, message: error.localizedMessage)
    } catch {
      return failureResult(
        code: "SYSTEM_TOOL_FAILED",
        message: "执行 iOS 原生系统工具失败：\(error.localizedDescription)"
      )
    }
  }

  private static func runScreenshotAction(
    maxWidth: Int,
    quality: Int,
    iosWdaUrl: String?,
    iosTunnelAddress: String?,
    wdaClient: WdaBridgeClient,
    coreDeviceClient: CoreDeviceBridgeClient
  ) async -> [String: Any] {
    var coreDeviceError: CoreDeviceBridgeError?
    let pairingInfo = await coreDeviceClient.getPairingFileInfo()

    if CoreDeviceBridgeClient.isBundled && pairingInfo.imported {
      do {
        let shot = try await coreDeviceClient.takeScreenshot(
          tunnelAddress: iosTunnelAddress,
          maxWidth: maxWidth,
          quality: quality
        )
        return successResult(shot.toDictionary())
      } catch let error as CoreDeviceBridgeError {
        coreDeviceError = error
      } catch {
        coreDeviceError = .executionFailed(error.localizedDescription)
      }
    }

    do {
      let wdaShot = try await wdaClient.captureScreenshot(
        baseUrl: iosWdaUrl,
        maxWidth: maxWidth,
        quality: quality
      )
      return successResult(wdaShot.toDictionary())
    } catch {
      if CoreDeviceBridgeClient.isBundled && pairingInfo.imported {
        if let outcome = try? await coreDeviceClient.executeWdaOverTunnel(
          tunnelAddress: iosTunnelAddress,
          action: .screenshot(maxWidth: maxWidth, quality: quality)
        ) {
          return successResult(outcome.toDictionary())
        }
      }
      if let coreDeviceError {
        return failureResult(code: coreDeviceError.errorCode, message: coreDeviceError.localizedMessage)
      }
      return failureResult(
        code: "SCREENSHOT_UNAVAILABLE",
        message: "截屏需要导入配对文件并开启 LocalDevVPN（CoreDevice 隧道），或连接运行中的 WDA 服务。"
      )
    }
  }

  private static func runUiTreeAction(
    maxDepth: Int,
    maxNodes: Int,
    iosWdaUrl: String?,
    iosTunnelAddress: String?,
    wdaClient: WdaBridgeClient,
    coreDeviceClient: CoreDeviceBridgeClient
  ) async -> [String: Any] {
    let wdaStatus = await wdaClient.checkStatus(baseUrl: iosWdaUrl)
    if wdaStatus.reachable {
      do {
        let tree = try await wdaClient.fetchUiTree(
          baseUrl: iosWdaUrl,
          maxDepth: maxDepth,
          maxNodes: maxNodes
        )
        return successResult(tree.toDictionary())
      } catch {
        // Fall through to CoreDevice OCR screen reading when WDA fails.
      }
    }

    let pairingInfo = await coreDeviceClient.getPairingFileInfo()
    if CoreDeviceBridgeClient.isBundled && pairingInfo.imported {
      do {
        let pngData = try await coreDeviceClient.captureRawScreenshotPng(
          tunnelAddress: iosTunnelAddress
        )
        let logicalSize = await IosSystemTools.currentScreenLogicalSize()
        let ocrResult = try await IosSystemTools.recognizeText(
          imageData: pngData,
          screenWidthPt: logicalSize.width,
          screenHeightPt: logicalSize.height,
          maxNodes: maxNodes
        )
        return successResult(ocrResult.toDictionary(mode: "coredevice_ocr"))
      } catch let coreError as CoreDeviceBridgeError {
        if let wdaTree = try? await coreDeviceClient.executeWdaOverTunnel(
          tunnelAddress: iosTunnelAddress,
          action: .source(maxDepth: maxDepth, maxNodes: maxNodes)
        ) {
          return successResult(wdaTree.toDictionary())
        }
        return failureResult(code: coreError.errorCode, message: coreError.localizedMessage)
      } catch let ocrError as IosSystemToolError {
        return failureResult(code: ocrError.errorCode, message: ocrError.localizedMessage)
      } catch {
        return failureResult(
          code: "UI_TREE_FAILED",
          message: "CoreDevice 截屏 OCR 读屏失败：\(error.localizedDescription)"
        )
      }
    }

    return failureResult(
      code: "UI_TREE_UNAVAILABLE",
      message: "读取屏幕内容需要导入配对文件并开启 LocalDevVPN（CoreDevice OCR 读屏），或连接运行中的 WDA 服务。"
    )
  }

  private static func runInteractiveAction(
    action: ParsedPhoneControlAction,
    iosWdaUrl: String?,
    iosTunnelAddress: String?,
    wdaClient: WdaBridgeClient,
    coreDeviceClient: CoreDeviceBridgeClient
  ) async -> [String: Any] {
    let externalStatus = await wdaClient.checkStatus(baseUrl: iosWdaUrl)
    if externalStatus.reachable {
      do {
        switch action {
        case .tap(let x, let y, let durationMs):
          try await wdaClient.tap(baseUrl: iosWdaUrl, x: x, y: y, durationMs: durationMs)
          return successResult(["x": x, "y": y, "durationMs": durationMs])
        case .swipe(let x1, let y1, let x2, let y2, let durationMs):
          try await wdaClient.swipe(baseUrl: iosWdaUrl, x1: x1, y1: y1, x2: x2, y2: y2, durationMs: durationMs)
          return successResult(["x1": x1, "y1": y1, "x2": x2, "y2": y2, "durationMs": durationMs])
        case .typeText(let text, let submit):
          try await wdaClient.typeText(baseUrl: iosWdaUrl, text: text, submit: submit)
          return successResult(["length": text.count, "submitted": submit])
        case .keyevent(let key):
          try await wdaClient.pressKey(baseUrl: iosWdaUrl, key: key)
          return successResult(["key": key])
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

    let pairingInfo = await coreDeviceClient.getPairingFileInfo()
    if CoreDeviceBridgeClient.isBundled && pairingInfo.imported {
      let tunnelAction: CoreDeviceWdaAction?
      switch action {
      case .tap(let x, let y, let durationMs):
        tunnelAction = .tap(x: x, y: y, durationMs: durationMs)
      case .swipe(let x1, let y1, let x2, let y2, let durationMs):
        tunnelAction = .swipe(x1: x1, y1: y1, x2: x2, y2: y2, durationMs: durationMs)
      case .typeText(let text, let submit):
        tunnelAction = .sendKeys(text: text, submit: submit)
      case .keyevent(let key):
        tunnelAction = .pressButton(key: key)
      default:
        tunnelAction = nil
      }

      if let tunnelAction {
        do {
          let outcome = try await coreDeviceClient.executeWdaOverTunnel(
            tunnelAddress: iosTunnelAddress,
            action: tunnelAction
          )
          return successResult(outcome.toDictionary())
        } catch let error as CoreDeviceBridgeError {
          if case .wdaNotRunning = error {
            return failureResult(
              code: "WDA_NOT_RUNNING",
              message: "屏幕点击、滑动与输入需要先启动 XCTest/WDA 点按引擎（8100 端口）。当前无需 WDA 即可直接使用提醒、日历、联系人、短信草稿、导航、截屏 OCR 读屏与打开应用。"
            )
          }
          return failureResult(code: error.errorCode, message: error.localizedMessage)
        } catch {
          return failureResult(
            code: "WDA_ACTION_FAILED",
            message: "通过 CoreDevice 执行 WDA 操作失败：\(error.localizedDescription)"
          )
        }
      }
    }

    return failureResult(
      code: "WDA_NOT_RUNNING",
      message: "屏幕点击、滑动与输入需要先启动 XCTest/WDA 点按引擎。当前可直接使用的免 WDA 功能包括提醒、日历、联系人、短信草稿、导航、识图 OCR 及打开应用。"
    )
  }

  // MARK: - Payload Parsing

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
    case "reminders_list":
      return parseRemindersListAction(payload)
    case "reminders_create":
      return parseRemindersCreateAction(payload)
    case "reminders_complete":
      return .remindersComplete(
        reminderId: payload["reminderId"] as? String,
        title: payload["title"] as? String
      )
    case "calendar_list":
      return parseCalendarListAction(payload)
    case "calendar_create":
      return .calendarCreate(
        title: (payload["title"] as? String) ?? "",
        startIso: (payload["startIso"] as? String) ?? "",
        endIso: payload["endIso"] as? String,
        location: payload["location"] as? String,
        notes: payload["notes"] as? String
      )
    case "contacts_search":
      return parseContactsSearchAction(payload)
    case "sms_draft":
      return parseSmsDraftAction(payload)
    case "open_navigation":
      return .openNavigation(
        destination: (payload["destination"] as? String) ?? "",
        mode: payload["mode"] as? String,
        provider: payload["provider"] as? String
      )
    case "ocr_image":
      return .ocrImage(
        base64: payload["base64"] as? String,
        filePath: payload["filePath"] as? String
      )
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

  private static func parseRemindersListAction(_ payload: [String: Any]) -> ParsedPhoneControlAction {
    let limit: Int
    switch parseBoundedInt(payload["limit"], min: 1, max: 200, label: "limit") {
    case .missing:
      limit = 50
    case .valid(let value):
      limit = value
    case .invalid(let message):
      return .invalid(code: "INVALID_ARGUMENT", message: message)
    }
    return .remindersList(
      includeCompleted: (payload["includeCompleted"] as? Bool) ?? false,
      listName: payload["listName"] as? String,
      limit: limit
    )
  }

  private static func parseRemindersCreateAction(_ payload: [String: Any]) -> ParsedPhoneControlAction {
    let priority: Int?
    switch parseBoundedInt(payload["priority"], min: 0, max: 9, label: "priority") {
    case .missing:
      priority = nil
    case .valid(let value):
      priority = value
    case .invalid(let message):
      return .invalid(code: "INVALID_ARGUMENT", message: message)
    }
    return .remindersCreate(
      title: (payload["title"] as? String) ?? "",
      notes: payload["notes"] as? String,
      dueIso: payload["dueIso"] as? String,
      listName: payload["listName"] as? String,
      priority: priority
    )
  }

  private static func parseCalendarListAction(_ payload: [String: Any]) -> ParsedPhoneControlAction {
    let limit: Int
    switch parseBoundedInt(payload["limit"], min: 1, max: 200, label: "limit") {
    case .missing:
      limit = 50
    case .valid(let value):
      limit = value
    case .invalid(let message):
      return .invalid(code: "INVALID_ARGUMENT", message: message)
    }
    return .calendarList(
      startIso: payload["startIso"] as? String,
      endIso: payload["endIso"] as? String,
      limit: limit
    )
  }

  private static func parseContactsSearchAction(_ payload: [String: Any]) -> ParsedPhoneControlAction {
    let limit: Int
    switch parseBoundedInt(payload["limit"], min: 1, max: 25, label: "limit") {
    case .missing:
      limit = 10
    case .valid(let value):
      limit = value
    case .invalid(let message):
      return .invalid(code: "INVALID_ARGUMENT", message: message)
    }
    return .contactsSearch(
      query: (payload["query"] as? String) ?? "",
      limit: limit
    )
  }

  private static func parseSmsDraftAction(_ payload: [String: Any]) -> ParsedPhoneControlAction {
    let rawRecipients = (payload["recipients"] as? [Any]) ?? []
    let recipients = rawRecipients.compactMap { entry -> String? in
      guard let text = entry as? String else { return nil }
      let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
      return trimmed.isEmpty ? nil : trimmed
    }
    return .smsDraft(
      recipients: recipients,
      body: (payload["body"] as? String) ?? ""
    )
  }

  // MARK: - Helpers

  private static func appendUnique(_ value: String, to list: inout [String]) {
    let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, !list.contains(trimmed) else {
      return
    }
    list.append(trimmed)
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
      let parsedVal = number.doubleValue
      parsed = parsedVal
    } else {
      parsed = nil
    }
    guard let value = parsed, value.isFinite, value >= minValue, value <= maxValue else {
      return .invalid("\(label) 超出允许范围或不是有限数字。")
    }
    return .valid(value)
  }
}
