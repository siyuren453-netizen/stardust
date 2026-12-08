import Foundation
import UIKit

enum WdaBridgeError: Error, Sendable {
  case invalidArgument(String)
  case invalidBaseUrl(String)
  case unreachable(String)
  case httpFailure(Int, String)
  case invalidResponse(String)
  case unsupportedKey(String)

  var errorCode: String {
    switch self {
    case .invalidArgument:
      return "INVALID_ARGUMENT"
    case .invalidBaseUrl:
      return "INVALID_WDA_URL"
    case .unreachable:
      return "WDA_UNREACHABLE"
    case .httpFailure:
      return "WDA_HTTP_ERROR"
    case .invalidResponse:
      return "WDA_INVALID_RESPONSE"
    case .unsupportedKey:
      return "UNSUPPORTED_KEY_EVENT"
    }
  }

  var localizedMessage: String {
    switch self {
    case .invalidArgument(let message),
         .invalidBaseUrl(let message),
         .unreachable(let message),
         .invalidResponse(let message),
         .unsupportedKey(let message):
      return message
    case .httpFailure(_, let message):
      return message
    }
  }
}

struct WdaStatusResult: Sendable {
  let baseUrl: String
  let reachable: Bool
  let statusText: String
  let sessionId: String?
  let deviceSummary: String?
  let issues: [String]
  let guidance: [String]
}

struct WdaBounds: Sendable {
  let x: Double
  let y: Double
  let width: Double
  let height: Double

  func toDictionary() -> [String: Any] {
    [
      "x": x,
      "y": y,
      "width": width,
      "height": height
    ]
  }
}

struct WdaUiNode: Sendable {
  let id: String
  let parentId: String?
  let depth: Int
  let className: String?
  let text: String?
  let contentDescription: String?
  let resourceId: String?
  let bounds: WdaBounds
  let clickable: Bool
  let editable: Bool
  let scrollable: Bool
  let focused: Bool
  let passwordMasked: Bool

  func toDictionary() -> [String: Any] {
    var dict: [String: Any] = [
      "id": id,
      "parentId": parentId ?? NSNull(),
      "depth": depth,
      "bounds": bounds.toDictionary(),
      "clickable": clickable,
      "editable": editable,
      "scrollable": scrollable,
      "focused": focused
    ]
    if let className, !className.isEmpty {
      dict["className"] = className
    }
    if let text, !text.isEmpty {
      dict["text"] = text
    }
    if let contentDescription, !contentDescription.isEmpty {
      dict["contentDescription"] = contentDescription
    }
    if let resourceId, !resourceId.isEmpty {
      dict["resourceId"] = resourceId
    }
    if passwordMasked {
      dict["passwordMasked"] = true
    }
    return dict
  }
}

struct WdaUiTreeResult: Sendable {
  let nodes: [WdaUiNode]
  let truncated: Bool

  func toDictionary() -> [String: Any] {
    [
      "nodes": nodes.map { node in node.toDictionary() },
      "nodeCount": nodes.count,
      "truncated": truncated
    ]
  }
}

struct WdaScreenshotResult: Sendable {
  let base64: String
  let mimeType: String
  let width: Int
  let height: Int

  func toDictionary() -> [String: Any] {
    [
      "base64": base64,
      "mimeType": mimeType,
      "width": width,
      "height": height
    ]
  }
}

actor WdaBridgeClient {
  static let defaultBaseUrl = "http://127.0.0.1:8100"
  private static let passwordRedactedText = "[PASSWORD]"

  private static let editableElementTypes: Set<String> = [
    "XCUIElementTypeTextField",
    "XCUIElementTypeSecureTextField",
    "XCUIElementTypeTextView",
    "XCUIElementTypeSearchField"
  ]

  private static let scrollableElementTypes: Set<String> = [
    "XCUIElementTypeScrollView",
    "XCUIElementTypeTable",
    "XCUIElementTypeCollectionView",
    "XCUIElementTypeWebView"
  ]

  private static let clickableElementTypes: Set<String> = [
    "XCUIElementTypeButton",
    "XCUIElementTypeCell",
    "XCUIElementTypeLink",
    "XCUIElementTypeTab",
    "XCUIElementTypeSwitch",
    "XCUIElementTypeMenuItem",
    "XCUIElementTypeTextField",
    "XCUIElementTypeSecureTextField",
    "XCUIElementTypeTextView",
    "XCUIElementTypeSearchField"
  ]

  private let statusSession: URLSession
  private let actionSession: URLSession
  private var cachedBaseUrl: String?
  private var cachedSessionId: String?

  init() {
    let statusConfig = URLSessionConfiguration.ephemeral
    statusConfig.timeoutIntervalForRequest = 3
    statusConfig.timeoutIntervalForResource = 4
    statusConfig.waitsForConnectivity = false
    statusSession = URLSession(configuration: statusConfig)

    let actionConfig = URLSessionConfiguration.ephemeral
    actionConfig.timeoutIntervalForRequest = 15
    actionConfig.timeoutIntervalForResource = 20
    actionConfig.waitsForConnectivity = false
    actionSession = URLSession(configuration: actionConfig)
  }

  static func normalizeBaseUrl(_ raw: String?) -> String {
    let trimmed = raw?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    if trimmed.isEmpty {
      return defaultBaseUrl
    }
    return trimmed.hasSuffix("/") ? String(trimmed.dropLast()) : trimmed
  }

  static func isDefaultBaseUrl(_ raw: String?) -> Bool {
    normalizeBaseUrl(raw) == defaultBaseUrl
  }

  func checkStatus(baseUrl rawUrl: String?, explicitTest: Bool = false) async -> WdaStatusResult {
    let baseUrl = Self.normalizeBaseUrl(rawUrl)
    let isDefault = Self.isDefaultBaseUrl(rawUrl)
    guard let statusUrl = buildUrl(baseUrl: baseUrl, path: "/status") else {
      return WdaStatusResult(
        baseUrl: baseUrl,
        reachable: false,
        statusText: "地址格式无效",
        sessionId: nil,
        deviceSummary: nil,
        issues: ["WDA 地址格式无效：\(baseUrl)"],
        guidance: ["请填写有效的 http:// 或 https:// 地址，或留空使用默认快捷指令模式。"]
      )
    }

    do {
      let (data, httpCode) = try await performRawRequest(
        url: statusUrl,
        method: "GET",
        bodyData: nil,
        session: statusSession
      )
      guard (200..<300).contains(httpCode) else {
        if isDefault && !explicitTest {
          return WdaStatusResult(
            baseUrl: baseUrl,
            reachable: false,
            statusText: "基础操控已就绪（快捷指令与应用跳转）",
            sessionId: nil,
            deviceSummary: nil,
            issues: [],
            guidance: []
          )
        }
        return WdaStatusResult(
          baseUrl: baseUrl,
          reachable: false,
          statusText: "WDA 返回 HTTP \(httpCode)",
          sessionId: nil,
          deviceSummary: nil,
          issues: ["WDA 服务返回状态码 HTTP \(httpCode)，暂未就绪。"],
          guidance: ["请确认 WDA 服务已启动且端口可访问；不连接 WDA 也可正常使用快捷指令与应用跳转。"]
        )
      }
      let parsed = Self.parseStatusPayload(data)
      if let sessionId = parsed.sessionId, !sessionId.isEmpty {
        cachedBaseUrl = baseUrl
        cachedSessionId = sessionId
      }
      let statusLabel = parsed.deviceSummary.map { summary in
        "已连接 WDA（\(summary)）"
      } ?? "已连接 WDA"
      return WdaStatusResult(
        baseUrl: baseUrl,
        reachable: true,
        statusText: statusLabel,
        sessionId: parsed.sessionId,
        deviceSummary: parsed.deviceSummary,
        issues: [],
        guidance: []
      )
    } catch {
      return buildUnreachableStatus(
        baseUrl: baseUrl,
        error: error,
        isDefault: isDefault,
        explicitTest: explicitTest
      )
    }
  }

  func ensureSession(baseUrl rawUrl: String?) async throws -> String {
    let baseUrl = Self.normalizeBaseUrl(rawUrl)
    if cachedBaseUrl == baseUrl, let existing = cachedSessionId, !existing.isEmpty {
      return existing
    }

    let status = await checkStatus(baseUrl: baseUrl)
    if status.reachable, let active = status.sessionId, !active.isEmpty {
      cachedBaseUrl = baseUrl
      cachedSessionId = active
      return active
    }

    let emptyCapabilities: [String: Any] = [:]
    let bodyData = try Self.encodeJson(["capabilities": emptyCapabilities])
    guard let sessionUrl = buildUrl(baseUrl: baseUrl, path: "/session") else {
      throw WdaBridgeError.invalidBaseUrl("WebDriverAgent 地址无效：\(baseUrl)")
    }
    let (data, httpCode) = try await performRawRequest(
      url: sessionUrl,
      method: "POST",
      bodyData: bodyData,
      session: actionSession
    )
    guard (200..<300).contains(httpCode) else {
      throw WdaBridgeError.httpFailure(
        httpCode,
        "创建 WebDriverAgent 会话失败（HTTP \(httpCode)），请确认 WDA Runner 正常运行。"
      )
    }
    guard let sessionId = Self.extractSessionId(from: data), !sessionId.isEmpty else {
      throw WdaBridgeError.invalidResponse("WebDriverAgent 未返回有效 sessionId。")
    }
    cachedBaseUrl = baseUrl
    cachedSessionId = sessionId
    return sessionId
  }

  func fetchUiTree(
    baseUrl rawUrl: String?,
    maxDepth: Int,
    maxNodes: Int
  ) async throws -> WdaUiTreeResult {
    let baseUrl = Self.normalizeBaseUrl(rawUrl)
    let safeDepth = try Self.validateIntRange(maxDepth, min: 1, max: 64, label: "maxDepth")
    let safeNodes = try Self.validateIntRange(maxNodes, min: 1, max: 2000, label: "maxNodes")

    if let directUrl = buildUrl(baseUrl: baseUrl, path: "/source?format=json") {
      if let (data, httpCode) = try? await performRawRequest(
        url: directUrl,
        method: "GET",
        bodyData: nil,
        session: actionSession
      ), (200..<300).contains(httpCode),
        let parsed = Self.parseUiTree(data: data, maxDepth: safeDepth, maxNodes: safeNodes) {
        return parsed
      }
    }

    let data = try await performSessionRequest(
      baseUrl: baseUrl,
      pathSuffix: "/source?format=json",
      method: "GET",
      bodyData: nil
    )
    guard let parsed = Self.parseUiTree(data: data, maxDepth: safeDepth, maxNodes: safeNodes) else {
      throw WdaBridgeError.invalidResponse("无法解析 WebDriverAgent 返回的界面树 JSON。")
    }
    return parsed
  }

  func captureScreenshot(
    baseUrl rawUrl: String?,
    maxWidth: Int,
    quality: Int
  ) async throws -> WdaScreenshotResult {
    let baseUrl = Self.normalizeBaseUrl(rawUrl)
    let safeWidth = try Self.validateIntRange(maxWidth, min: 64, max: 8192, label: "maxWidth")
    let safeQuality = try Self.validateIntRange(quality, min: 1, max: 100, label: "quality")

    var screenshotData: Data?
    if let directUrl = buildUrl(baseUrl: baseUrl, path: "/screenshot"),
       let (data, httpCode) = try? await performRawRequest(
         url: directUrl,
         method: "GET",
         bodyData: nil,
         session: actionSession
       ), (200..<300).contains(httpCode) {
      screenshotData = data
    }

    let payloadData: Data
    if let screenshotData {
      payloadData = screenshotData
    } else {
      payloadData = try await performSessionRequest(
        baseUrl: baseUrl,
        pathSuffix: "/screenshot",
        method: "GET",
        bodyData: nil
      )
    }

    return try Self.decodeAndCompressScreenshot(
      data: payloadData,
      maxWidth: safeWidth,
      quality: safeQuality
    )
  }

  func tap(baseUrl rawUrl: String?, x: Double, y: Double, durationMs: Int) async throws {
    let baseUrl = Self.normalizeBaseUrl(rawUrl)
    let safeX = try Self.safeBoundedInt(x, min: 0, max: 20_000, label: "x")
    let safeY = try Self.safeBoundedInt(y, min: 0, max: 20_000, label: "y")
    let safeDuration = try Self.validateIntRange(durationMs, min: 1, max: 60_000, label: "durationMs")
    let body: [String: Any] = [
      "actions": [
        [
          "type": "pointer",
          "id": "finger1",
          "parameters": ["pointerType": "touch"],
          "actions": [
            ["type": "pointerMove", "duration": 0, "x": safeX, "y": safeY],
            ["type": "pointerDown", "button": 0],
            ["type": "pause", "duration": safeDuration],
            ["type": "pointerUp", "button": 0]
          ]
        ]
      ]
    ]
    let bodyData = try Self.encodeJson(body)
    _ = try await performSessionRequest(
      baseUrl: baseUrl,
      pathSuffix: "/actions",
      method: "POST",
      bodyData: bodyData
    )
  }

  func swipe(
    baseUrl rawUrl: String?,
    x1: Double,
    y1: Double,
    x2: Double,
    y2: Double,
    durationMs: Int
  ) async throws {
    let baseUrl = Self.normalizeBaseUrl(rawUrl)
    let safeX1 = try Self.safeBoundedInt(x1, min: 0, max: 20_000, label: "x1")
    let safeY1 = try Self.safeBoundedInt(y1, min: 0, max: 20_000, label: "y1")
    let safeX2 = try Self.safeBoundedInt(x2, min: 0, max: 20_000, label: "x2")
    let safeY2 = try Self.safeBoundedInt(y2, min: 0, max: 20_000, label: "y2")
    let safeDuration = try Self.validateIntRange(durationMs, min: 1, max: 60_000, label: "durationMs")
    let body: [String: Any] = [
      "actions": [
        [
          "type": "pointer",
          "id": "finger1",
          "parameters": ["pointerType": "touch"],
          "actions": [
            ["type": "pointerMove", "duration": 0, "x": safeX1, "y": safeY1],
            ["type": "pointerDown", "button": 0],
            ["type": "pointerMove", "duration": safeDuration, "x": safeX2, "y": safeY2],
            ["type": "pointerUp", "button": 0]
          ]
        ]
      ]
    ]
    let bodyData = try Self.encodeJson(body)
    _ = try await performSessionRequest(
      baseUrl: baseUrl,
      pathSuffix: "/actions",
      method: "POST",
      bodyData: bodyData
    )
  }

  func typeText(baseUrl rawUrl: String?, text: String, submit: Bool) async throws {
    let baseUrl = Self.normalizeBaseUrl(rawUrl)
    var chars = text.map { char in String(char) }
    if submit {
      chars.append("\n")
    }
    let bodyData = try Self.encodeJson(["value": chars])
    _ = try await performSessionRequest(
      baseUrl: baseUrl,
      pathSuffix: "/wda/keys",
      method: "POST",
      bodyData: bodyData
    )
  }

  func pressKey(baseUrl rawUrl: String?, key: String) async throws {
    let baseUrl = Self.normalizeBaseUrl(rawUrl)
    let emptyPayload: [String: Any] = [:]
    let emptyBody = try Self.encodeJson(emptyPayload)
    switch key {
    case "home":
      try await performDirectPost(baseUrl: baseUrl, path: "/wda/homescreen", bodyData: emptyBody)
    case "lock":
      try await performDirectPost(baseUrl: baseUrl, path: "/wda/lock", bodyData: emptyBody)
    case "volume_up":
      let bodyData = try Self.encodeJson(["name": "volumeUp"])
      _ = try await performSessionRequest(
        baseUrl: baseUrl,
        pathSuffix: "/wda/pressButton",
        method: "POST",
        bodyData: bodyData
      )
    case "volume_down":
      let bodyData = try Self.encodeJson(["name": "volumeDown"])
      _ = try await performSessionRequest(
        baseUrl: baseUrl,
        pathSuffix: "/wda/pressButton",
        method: "POST",
        bodyData: bodyData
      )
    case "enter":
      try await typeText(baseUrl: baseUrl, text: "\n", submit: false)
    case "back":
      try await swipe(baseUrl: baseUrl, x1: 8, y1: 400, x2: 260, y2: 400, durationMs: 240)
    default:
      throw WdaBridgeError.unsupportedKey("iOS WDA 模式暂不支持按键：\(key)")
    }
  }

  func launchApp(baseUrl rawUrl: String?, bundleId: String) async throws {
    let baseUrl = Self.normalizeBaseUrl(rawUrl)
    let bodyData = try Self.encodeJson(["bundleId": bundleId])
    _ = try await performSessionRequest(
      baseUrl: baseUrl,
      pathSuffix: "/wda/apps/launch",
      method: "POST",
      bodyData: bodyData
    )
  }

  private func performDirectPost(baseUrl: String, path: String, bodyData: Data) async throws {
    guard let url = buildUrl(baseUrl: baseUrl, path: path) else {
      throw WdaBridgeError.invalidBaseUrl("WebDriverAgent 地址无效：\(baseUrl)")
    }
    let (_, httpCode) = try await performRawRequest(
      url: url,
      method: "POST",
      bodyData: bodyData,
      session: actionSession
    )
    guard (200..<300).contains(httpCode) else {
      throw WdaBridgeError.httpFailure(httpCode, "WebDriverAgent 执行 \(path) 失败（HTTP \(httpCode)）。")
    }
  }

  private func performSessionRequest(
    baseUrl: String,
    pathSuffix: String,
    method: String,
    bodyData: Data?
  ) async throws -> Data {
    let sessionId = try await ensureSession(baseUrl: baseUrl)
    let firstResult = try await executeOnSession(
      baseUrl: baseUrl,
      sessionId: sessionId,
      pathSuffix: pathSuffix,
      method: method,
      bodyData: bodyData
    )
    if (200..<300).contains(firstResult.httpCode) {
      return firstResult.data
    }
    if firstResult.httpCode == 404 {
      cachedSessionId = nil
      let freshSessionId = try await ensureSession(baseUrl: baseUrl)
      let retryResult = try await executeOnSession(
        baseUrl: baseUrl,
        sessionId: freshSessionId,
        pathSuffix: pathSuffix,
        method: method,
        bodyData: bodyData
      )
      guard (200..<300).contains(retryResult.httpCode) else {
        throw WdaBridgeError.httpFailure(
          retryResult.httpCode,
          "WebDriverAgent 操作失败（HTTP \(retryResult.httpCode)）。"
        )
      }
      return retryResult.data
    }
    throw WdaBridgeError.httpFailure(
      firstResult.httpCode,
      "WebDriverAgent 操作失败（HTTP \(firstResult.httpCode)）。"
    )
  }

  private func executeOnSession(
    baseUrl: String,
    sessionId: String,
    pathSuffix: String,
    method: String,
    bodyData: Data?
  ) async throws -> (data: Data, httpCode: Int) {
    guard let url = buildUrl(baseUrl: baseUrl, path: "/session/\(sessionId)\(pathSuffix)") else {
      throw WdaBridgeError.invalidBaseUrl("WebDriverAgent 地址无效：\(baseUrl)")
    }
    return try await performRawRequest(url: url, method: method, bodyData: bodyData, session: actionSession)
  }

  private func performRawRequest(
    url: URL,
    method: String,
    bodyData: Data?,
    session: URLSession
  ) async throws -> (Data, Int) {
    var request = URLRequest(url: url)
    request.httpMethod = method
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    if let bodyData {
      request.httpBody = bodyData
      request.setValue("application/json; charset=utf-8", forHTTPHeaderField: "Content-Type")
    }
    do {
      let (data, response) = try await session.data(for: request)
      guard let http = response as? HTTPURLResponse else {
        throw WdaBridgeError.invalidResponse("WebDriverAgent 未返回标准 HTTP 响应。")
      }
      return (data, http.statusCode)
    } catch let error as WdaBridgeError {
      throw error
    } catch let urlError as URLError {
      switch urlError.code {
      case .timedOut:
        throw WdaBridgeError.unreachable("连接 WDA 服务超时（\(url.host ?? "127.0.0.1")）。")
      case .cannotConnectToHost, .cannotFindHost, .networkConnectionLost, .notConnectedToInternet:
        throw WdaBridgeError.unreachable("当前未检测到运行中的 WDA 服务。")
      default:
        throw WdaBridgeError.unreachable("暂未连接到 WDA 服务，请检查地址与网络状态。")
      }
    } catch {
      throw WdaBridgeError.unreachable("暂未连接到 WDA 服务，请检查地址或服务状态。")
    }
  }

  private func buildUrl(baseUrl: String, path: String) -> URL? {
    guard let parsedBase = URL(string: baseUrl),
          let scheme = parsedBase.scheme?.lowercased(),
          (scheme == "http" || scheme == "https"),
          parsedBase.host != nil else {
      return nil
    }
    return URL(string: baseUrl + path)
  }

  private func buildUnreachableStatus(
    baseUrl: String,
    error: Error,
    isDefault: Bool,
    explicitTest: Bool
  ) -> WdaStatusResult {
    if isDefault && !explicitTest {
      return WdaStatusResult(
        baseUrl: baseUrl,
        reachable: false,
        statusText: "基础操控已就绪（快捷指令与应用跳转）",
        sessionId: nil,
        deviceSummary: nil,
        issues: [],
        guidance: []
      )
    }

    let reason: String
    if let urlError = error as? URLError {
      switch urlError.code {
      case .timedOut:
        reason = "连接 WDA 服务超时（\(baseUrl)），请确认服务已启动且网络互通。"
      case .cannotConnectToHost, .cannotFindHost, .networkConnectionLost, .notConnectedToInternet:
        reason = "当前未检测到运行中的 WDA 服务（\(baseUrl)）。"
      default:
        reason = "暂未连接到 WDA 服务（\(baseUrl)），请检查地址或网络状态。"
      }
    } else if let bridgeError = error as? WdaBridgeError {
      reason = bridgeError.localizedMessage
    } else {
      reason = "暂未连接到 WDA 服务（\(baseUrl)）。"
    }

    return WdaStatusResult(
      baseUrl: baseUrl,
      reachable: false,
      statusText: "未连接 WDA（基础操控可用）",
      sessionId: nil,
      deviceSummary: nil,
      issues: [reason],
      guidance: [
        "请确认 WDA 服务正在运行；不连接 WDA 时仍可直接使用快捷指令与应用跳转。"
      ]
    )
  }

  private static func encodeJson(_ object: Any) throws -> Data {
    try JSONSerialization.data(withJSONObject: object, options: [])
  }

  private static func parseStatusPayload(_ data: Data) -> (sessionId: String?, deviceSummary: String?) {
    guard let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
      return (nil, nil)
    }
    let sessionId = extractSessionId(fromObject: root)
    let value = root["value"] as? [String: Any]
    let osInfo = value?["os"] as? [String: Any]
    let osName = osInfo?["name"] as? String
    let osVersion = osInfo?["version"] as? String
    let summary: String?
    if let osName, let osVersion, !osName.isEmpty, !osVersion.isEmpty {
      summary = "\(osName) \(osVersion)"
    } else {
      summary = value?["state"] as? String
    }
    return (sessionId, summary)
  }

  private static func extractSessionId(from data: Data) -> String? {
    guard let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
      return nil
    }
    return extractSessionId(fromObject: root)
  }

  private static func extractSessionId(fromObject root: [String: Any]) -> String? {
    if let direct = root["sessionId"] as? String, !direct.isEmpty {
      return direct
    }
    if let value = root["value"] as? [String: Any],
       let nested = value["sessionId"] as? String,
       !nested.isEmpty {
      return nested
    }
    return nil
  }

  private static func parseUiTree(data: Data, maxDepth: Int, maxNodes: Int) -> WdaUiTreeResult? {
    guard let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
      return nil
    }
    let rootNode: [String: Any]
    if let value = json["value"] as? [String: Any] {
      rootNode = value
    } else {
      rootNode = json
    }
    var collected: [WdaUiNode] = []
    var truncated = false
    flattenUiNode(
      raw: rootNode,
      nodeId: "n0",
      parentId: nil,
      depth: 0,
      maxDepth: maxDepth,
      maxNodes: maxNodes,
      into: &collected,
      truncated: &truncated
    )
    return WdaUiTreeResult(nodes: collected, truncated: truncated)
  }

  private static func flattenUiNode(
    raw: [String: Any],
    nodeId: String,
    parentId: String?,
    depth: Int,
    maxDepth: Int,
    maxNodes: Int,
    into nodes: inout [WdaUiNode],
    truncated: inout Bool
  ) {
    if nodes.count >= maxNodes {
      truncated = true
      return
    }

    let typeName = stringField(raw["type"])
    let isPassword = typeName?.localizedCaseInsensitiveContains("SecureTextField") ?? false
    let rawValue = stringField(raw["value"])
    let rawLabel = stringField(raw["label"])
    let rawName = stringField(raw["name"])

    let safeText: String?
    let safeDescription: String?
    let safeResourceId: String?
    if isPassword {
      safeText = passwordRedactedText
      safeDescription = nil
      safeResourceId = nil
    } else {
      safeText = rawValue ?? rawLabel
      safeDescription = rawLabel
      safeResourceId = rawName
    }

    let enabled = boolField(raw["isEnabled"], defaultValue: true)
    let hittable = boolField(raw["isHittable"], defaultValue: false)
    let focused = boolField(raw["hasFocus"], defaultValue: false) || boolField(raw["isFocused"], defaultValue: false)
    let typeValue = typeName ?? ""
    let editable = editableElementTypes.contains(typeValue)
    let scrollable = scrollableElementTypes.contains(typeValue)
    let clickable = enabled && (hittable || clickableElementTypes.contains(typeValue))

    nodes.append(
      WdaUiNode(
        id: nodeId,
        parentId: parentId,
        depth: depth,
        className: typeName,
        text: safeText,
        contentDescription: safeDescription,
        resourceId: safeResourceId,
        bounds: parseBounds(raw["rect"]),
        clickable: clickable,
        editable: editable,
        scrollable: scrollable,
        focused: focused,
        passwordMasked: isPassword
      )
    )

    guard let children = raw["children"] as? [[String: Any]], !children.isEmpty else {
      return
    }
    if depth >= maxDepth {
      truncated = true
      return
    }
    for (index, child) in children.enumerated() {
      if nodes.count >= maxNodes {
        truncated = true
        break
      }
      flattenUiNode(
        raw: child,
        nodeId: "\(nodeId).\(index)",
        parentId: nodeId,
        depth: depth + 1,
        maxDepth: maxDepth,
        maxNodes: maxNodes,
        into: &nodes,
        truncated: &truncated
      )
    }
  }

  private static func decodeAndCompressScreenshot(
    data: Data,
    maxWidth: Int,
    quality: Int
  ) throws -> WdaScreenshotResult {
    guard let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let rawBase64 = json["value"] as? String,
          let pngData = Data(base64Encoded: rawBase64, options: .ignoreUnknownCharacters),
          let image = UIImage(data: pngData) else {
      throw WdaBridgeError.invalidResponse("WebDriverAgent 返回的截图数据无效。")
    }

    let pixelWidth = image.size.width * image.scale
    let pixelHeight = image.size.height * image.scale
    guard pixelWidth.isFinite, pixelHeight.isFinite, pixelWidth > 0, pixelHeight > 0 else {
      throw WdaBridgeError.invalidResponse("截图尺寸为空。")
    }

    let maxWidthFloat = CGFloat(maxWidth)
    let targetSize: CGSize
    if pixelWidth > maxWidthFloat {
      let ratio = maxWidthFloat / pixelWidth
      targetSize = CGSize(width: maxWidthFloat.rounded(), height: max(1, (pixelHeight * ratio).rounded()))
    } else {
      targetSize = CGSize(width: pixelWidth.rounded(), height: pixelHeight.rounded())
    }

    guard let outWidth = Int(exactly: Double(targetSize.width).rounded()),
          let outHeight = Int(exactly: Double(targetSize.height).rounded()),
          outWidth > 0,
          outHeight > 0 else {
      throw WdaBridgeError.invalidResponse("截图缩放尺寸超出允许范围。")
    }

    let format = UIGraphicsImageRendererFormat()
    format.scale = 1.0
    format.opaque = true
    let renderer = UIGraphicsImageRenderer(size: targetSize, format: format)
    let renderedImage = renderer.image { _ in
      image.draw(in: CGRect(origin: .zero, size: targetSize))
    }

    let compression = CGFloat(quality) / 100.0
    guard let jpegData = renderedImage.jpegData(compressionQuality: compression) else {
      throw WdaBridgeError.invalidResponse("无法将截图压缩为 JPEG 图像。")
    }

    return WdaScreenshotResult(
      base64: jpegData.base64EncodedString(),
      mimeType: "image/jpeg",
      width: outWidth,
      height: outHeight
    )
  }

  private static func safeBoundedInt(
    _ value: Double,
    min minValue: Int,
    max maxValue: Int,
    label: String
  ) throws -> Int {
    guard value.isFinite else {
      throw WdaBridgeError.invalidArgument("\(label) 必须是有限数字。")
    }
    guard let intVal = Int(exactly: value.rounded()), intVal >= minValue, intVal <= maxValue else {
      throw WdaBridgeError.invalidArgument("\(label) 超出允许范围（\(minValue)...\(maxValue)）。")
    }
    return intVal
  }

  private static func validateIntRange(
    _ value: Int,
    min minValue: Int,
    max maxValue: Int,
    label: String
  ) throws -> Int {
    guard value >= minValue, value <= maxValue else {
      throw WdaBridgeError.invalidArgument("\(label) 超出允许范围（\(minValue)...\(maxValue)）。")
    }
    return value
  }

  private static func parseBounds(_ raw: Any?) -> WdaBounds {
    guard let dict = raw as? [String: Any] else {
      return WdaBounds(x: 0, y: 0, width: 0, height: 0)
    }
    return WdaBounds(
      x: doubleField(dict["x"]),
      y: doubleField(dict["y"]),
      width: max(0, doubleField(dict["width"])),
      height: max(0, doubleField(dict["height"]))
    )
  }

  private static func stringField(_ value: Any?) -> String? {
    if let text = value as? String {
      return text.isEmpty ? nil : text
    }
    if let number = value as? NSNumber {
      return number.stringValue
    }
    return nil
  }

  private static func boolField(_ value: Any?, defaultValue: Bool) -> Bool {
    if let flag = value as? Bool {
      return flag
    }
    if let text = value as? String {
      return text.lowercased() == "true" || text == "1"
    }
    if let number = value as? NSNumber {
      return number.boolValue
    }
    return defaultValue
  }

  private static func doubleField(_ value: Any?) -> Double {
    if value is Bool {
      return 0
    }
    if let num = value as? Double {
      return num.isFinite ? num : 0
    }
    if let num = value as? Int {
      return Double(num)
    }
    if let num = value as? NSNumber {
      let parsed = num.doubleValue
      return parsed.isFinite ? parsed : 0
    }
    if let text = value as? String, let parsed = Double(text), parsed.isFinite {
      return parsed
    }
    return 0
  }
}
