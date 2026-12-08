import CoreGraphics
import Darwin
import Foundation
import UIKit
#if canImport(IDevice)
import IDevice
#endif

enum CoreDeviceBridgeError: Error, Sendable {
  case notBundled(String)
  case pairingFileMissing(String)
  case invalidPairingFile(String)
  case invalidTunnelAddress(String)
  case connectionFailed(String)
  case serviceUnavailable(String)
  case appNotFound(String)
  case wdaNotRunning(String)
  case executionFailed(String)

  var errorCode: String {
    switch self {
    case .notBundled:
      return "COREDEVICE_NOT_BUNDLED"
    case .pairingFileMissing:
      return "PAIRING_FILE_MISSING"
    case .invalidPairingFile:
      return "INVALID_PAIRING_FILE"
    case .invalidTunnelAddress:
      return "INVALID_TUNNEL_ADDRESS"
    case .connectionFailed:
      return "COREDEVICE_CONNECTION_FAILED"
    case .serviceUnavailable:
      return "COREDEVICE_SERVICE_UNAVAILABLE"
    case .appNotFound:
      return "APP_NOT_FOUND"
    case .wdaNotRunning:
      return "WDA_NOT_RUNNING"
    case .executionFailed:
      return "COREDEVICE_ACTION_FAILED"
    }
  }

  var localizedMessage: String {
    switch self {
    case .notBundled(let message),
         .pairingFileMissing(let message),
         .invalidPairingFile(let message),
         .invalidTunnelAddress(let message),
         .connectionFailed(let message),
         .serviceUnavailable(let message),
         .appNotFound(let message),
         .wdaNotRunning(let message),
         .executionFailed(let message):
      return message
    }
  }
}

struct CoreDevicePairingFileInfo: Sendable {
  let imported: Bool
  let deviceName: String?
  let udid: String?
  let updatedAt: String?

  func toDictionary() -> [String: Any] {
    [
      "imported": imported,
      "deviceName": deviceName ?? NSNull(),
      "udid": udid ?? NSNull(),
      "updatedAt": updatedAt ?? NSNull()
    ]
  }
}

struct CoreDevicePairingImportResult: Sendable {
  let ok: Bool
  let info: CoreDevicePairingFileInfo?
  let error: String?

  func toDictionary() -> [String: Any] {
    var dict: [String: Any] = ["ok": ok]
    if let info {
      dict["info"] = info.toDictionary()
    }
    if let error, !error.isEmpty {
      dict["error"] = error
    }
    return dict
  }
}

struct CoreDeviceProbeResult: Sendable {
  let bundled: Bool
  let pairingImported: Bool
  let pairingDeviceName: String?
  let tunnelAddress: String
  let connected: Bool
  let screenshotReady: Bool
  let statusText: String
  let issues: [String]
  let guidance: [String]
}

struct CoreDeviceInstalledApp: Sendable {
  let id: String
  let name: String

  func toDictionary() -> [String: Any] {
    [
      "id": id,
      "name": name
    ]
  }
}

struct CoreDeviceLaunchResult: Sendable {
  let id: String
  let name: String
  let pid: UInt64
  let method: String

  func toDictionary() -> [String: Any] {
    [
      "id": id,
      "name": name,
      "pid": pid,
      "method": method
    ]
  }
}

struct CoreDeviceScreenshotResult: Sendable {
  let base64: String
  let mimeType: String
  let width: Int
  let height: Int
  let logicalWidth: Int
  let logicalHeight: Int

  func toDictionary() -> [String: Any] {
    [
      "base64": base64,
      "mimeType": mimeType,
      "width": width,
      "height": height,
      "logicalWidth": logicalWidth,
      "logicalHeight": logicalHeight,
      "source": "coredevice"
    ]
  }
}

enum CoreDeviceWdaAction: Sendable {
  case status
  case source(maxDepth: Int, maxNodes: Int)
  case tap(x: Double, y: Double, durationMs: Int)
  case swipe(x1: Double, y1: Double, x2: Double, y2: Double, durationMs: Int)
  case sendKeys(text: String, submit: Bool)
  case pressButton(key: String)
  case screenshot(maxWidth: Int, quality: Int)
}

enum CoreDeviceWdaOutcome: Sendable {
  case status(rawJson: String)
  case uiTree(WdaUiTreeResult)
  case screenshot(WdaScreenshotResult)
  case tap(x: Double, y: Double, durationMs: Int)
  case swipe(x1: Double, y1: Double, x2: Double, y2: Double, durationMs: Int)
  case typeText(length: Int, submitted: Bool)
  case keyevent(key: String)

  func toDictionary() -> [String: Any] {
    switch self {
    case .status(let rawJson):
      return ["rawJson": rawJson, "source": "coredevice_wda"]
    case .uiTree(let tree):
      var dict = tree.toDictionary()
      dict["mode"] = "coredevice_wda"
      return dict
    case .screenshot(let shot):
      var dict = shot.toDictionary()
      dict["source"] = "coredevice_wda"
      return dict
    case .tap(let x, let y, let durationMs):
      return ["x": x, "y": y, "durationMs": durationMs, "source": "coredevice_wda"]
    case .swipe(let x1, let y1, let x2, let y2, let durationMs):
      return [
        "x1": x1,
        "y1": y1,
        "x2": x2,
        "y2": y2,
        "durationMs": durationMs,
        "source": "coredevice_wda"
      ]
    case .typeText(let length, let submitted):
      return ["length": length, "submitted": submitted, "source": "coredevice_wda"]
    case .keyevent(let key):
      return ["key": key, "source": "coredevice_wda"]
    }
  }
}

private struct StoredPairingMetadata: Codable, Sendable {
  let deviceName: String?
  let udid: String?
  let updatedAt: String
}

final class CoreDeviceBridgeClient: Sendable {
  static let defaultTunnelAddress = "10.7.0.1"
  private static let directoryName = "glimmer-coredevice"
  private static let pairingFileName = "pairing.plist"
  private static let metadataFileName = "pairing-meta.json"
  private static let maxPairingFileBytes = 2 * 1024 * 1024

  #if canImport(IDevice)
  static let isBundled = true
  #else
  static let isBundled = false
  #endif

  private let ffiQueue = DispatchQueue(
    label: "com.glimmer.phoneControl.coreDeviceFfi",
    qos: .userInitiated
  )
  private let storageQueue = DispatchQueue(
    label: "com.glimmer.phoneControl.coreDeviceStorage",
    qos: .userInitiated
  )

  static func normalizeTunnelAddress(_ raw: String?) -> String {
    let trimmed = raw?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    return trimmed.isEmpty ? defaultTunnelAddress : trimmed
  }

  // MARK: - Pairing File Management

  func getPairingFileInfo() async -> CoreDevicePairingFileInfo {
    await withCheckedContinuation { continuation in
      storageQueue.async {
        continuation.resume(returning: Self.readPairingFileInfoSync())
      }
    }
  }

  func importPairingFile(base64Content: String, fileName: String?) async -> CoreDevicePairingImportResult {
    await withCheckedContinuation { continuation in
      storageQueue.async {
        continuation.resume(
          returning: Self.importPairingFileSync(base64Content: base64Content, fileName: fileName)
        )
      }
    }
  }

  func clearPairingFile() async -> Bool {
    await withCheckedContinuation { continuation in
      storageQueue.async {
        continuation.resume(returning: Self.clearPairingFileSync())
      }
    }
  }

  // MARK: - CoreDevice Tunnel Operations

  func probe(tunnelAddress rawAddress: String?) async -> CoreDeviceProbeResult {
    let tunnelAddress = Self.normalizeTunnelAddress(rawAddress)
    let pairingInfo = await getPairingFileInfo()
    #if canImport(IDevice)
    guard pairingInfo.imported else {
      return CoreDeviceProbeResult(
        bundled: true,
        pairingImported: false,
        pairingDeviceName: nil,
        tunnelAddress: tunnelAddress,
        connected: false,
        screenshotReady: false,
        statusText: "未导入配对文件（原生系统工具已就绪）",
        issues: [],
        guidance: ["如需截屏、OCR 读屏和启动任意 App，请导入本机 .mobiledevicepairing 配对文件并开启 LocalDevVPN。"]
      )
    }

    return await withCheckedContinuation { continuation in
      ffiQueue.async {
        let result = Self.probeSync(
          tunnelAddress: tunnelAddress,
          pairingInfo: pairingInfo
        )
        continuation.resume(returning: result)
      }
    }
    #else
    return CoreDeviceProbeResult(
      bundled: false,
      pairingImported: pairingInfo.imported,
      pairingDeviceName: pairingInfo.deviceName,
      tunnelAddress: tunnelAddress,
      connected: false,
      screenshotReady: false,
      statusText: "当前安装包未内置 CoreDevice 引擎（IDevice.xcframework）",
      issues: ["当前构建未包含 IDevice.xcframework，无法建立 CoreDevice 隧道。"],
      guidance: ["请安装包含 IDevice.xcframework 的新版微光 iOS 安装包。"]
    )
    #endif
  }

  func captureRawScreenshotPng(tunnelAddress rawAddress: String?) async throws -> Data {
    #if canImport(IDevice)
    let tunnelAddress = Self.normalizeTunnelAddress(rawAddress)
    let pairingData = try await loadPairingFileData()
    return try await runOnFfiQueue {
      try Self.captureRawScreenshotPngSync(tunnelAddress: tunnelAddress, pairingData: pairingData)
    }
    #else
    _ = rawAddress
    throw CoreDeviceBridgeError.notBundled("当前构建未内置 CoreDevice 引擎（IDevice.xcframework），无法通过 CoreDevice 截屏。")
    #endif
  }

  func takeScreenshot(
    tunnelAddress rawAddress: String?,
    maxWidth: Int,
    quality: Int
  ) async throws -> CoreDeviceScreenshotResult {
    let safeWidth = min(max(maxWidth, 64), 8192)
    let safeQuality = min(max(quality, 1), 100)
    let pngData = try await captureRawScreenshotPng(tunnelAddress: rawAddress)
    let screenSize = await IosSystemTools.currentScreenLogicalSize()
    return try await runOnFfiQueue {
      try Self.encodeScreenshot(
        pngData: pngData,
        maxWidth: safeWidth,
        quality: safeQuality,
        logicalScreenWidth: screenSize.width,
        logicalScreenHeight: screenSize.height
      )
    }
  }

  func listInstalledApps(
    tunnelAddress rawAddress: String?,
    query: String?,
    limit: Int
  ) async throws -> [CoreDeviceInstalledApp] {
    #if canImport(IDevice)
    let tunnelAddress = Self.normalizeTunnelAddress(rawAddress)
    let safeLimit = min(max(limit, 1), 500)
    let pairingData = try await loadPairingFileData()
    return try await runOnFfiQueue {
      try Self.listInstalledAppsSync(
        tunnelAddress: tunnelAddress,
        pairingData: pairingData,
        query: query,
        limit: safeLimit
      )
    }
    #else
    _ = (rawAddress, query, limit)
    throw CoreDeviceBridgeError.notBundled("当前构建未内置 CoreDevice 引擎（IDevice.xcframework）。")
    #endif
  }

  func launchApp(
    tunnelAddress rawAddress: String?,
    target: String,
    preferredBundleId: String? = nil,
    preferredName: String? = nil
  ) async throws -> CoreDeviceLaunchResult {
    let trimmedTarget = target.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmedTarget.isEmpty else {
      throw CoreDeviceBridgeError.appNotFound("请提供要打开的应用名称或 Bundle ID。")
    }
    #if canImport(IDevice)
    let tunnelAddress = Self.normalizeTunnelAddress(rawAddress)
    let pairingData = try await loadPairingFileData()
    return try await runOnFfiQueue {
      try Self.launchAppSync(
        tunnelAddress: tunnelAddress,
        pairingData: pairingData,
        target: trimmedTarget,
        preferredBundleId: preferredBundleId,
        preferredName: preferredName
      )
    }
    #else
    _ = (rawAddress, preferredBundleId, preferredName)
    throw CoreDeviceBridgeError.notBundled("当前构建未内置 CoreDevice 引擎（IDevice.xcframework）。")
    #endif
  }

  func probeWdaOverTunnel(tunnelAddress rawAddress: String?) async -> Bool {
    do {
      _ = try await executeWdaOverTunnel(
        tunnelAddress: rawAddress,
        action: .status,
        timeoutMs: 1_500
      )
      return true
    } catch {
      return false
    }
  }

  func executeWdaOverTunnel(
    tunnelAddress rawAddress: String?,
    action: CoreDeviceWdaAction,
    timeoutMs: UInt64 = 15_000
  ) async throws -> CoreDeviceWdaOutcome {
    #if canImport(IDevice)
    let tunnelAddress = Self.normalizeTunnelAddress(rawAddress)
    let pairingData = try await loadPairingFileData()
    return try await runOnFfiQueue {
      try Self.executeWdaOverTunnelSync(
        tunnelAddress: tunnelAddress,
        pairingData: pairingData,
        action: action,
        timeoutMs: timeoutMs
      )
    }
    #else
    _ = (rawAddress, action, timeoutMs)
    throw CoreDeviceBridgeError.notBundled("当前构建未内置 CoreDevice 引擎，无法通过 CoreDevice 访问本机 WDA。")
    #endif
  }

  // MARK: - Private Storage Helpers

  private func loadPairingFileData() async throws -> Data {
    try await withCheckedThrowingContinuation { continuation in
      storageQueue.async {
        guard let fileUrl = Self.pairingFileUrl(),
              FileManager.default.fileExists(atPath: fileUrl.path) else {
          continuation.resume(
            throwing: CoreDeviceBridgeError.pairingFileMissing("尚未导入 iPhone 配对文件（.mobiledevicepairing），请先在手机控制设置中导入。")
          )
          return
        }
        do {
          let data = try Data(contentsOf: fileUrl)
          guard !data.isEmpty else {
            continuation.resume(
              throwing: CoreDeviceBridgeError.invalidPairingFile("已保存的配对文件为空，请重新导入。")
            )
            return
          }
          continuation.resume(returning: data)
        } catch {
          continuation.resume(
            throwing: CoreDeviceBridgeError.executionFailed("读取配对文件失败：\(error.localizedDescription)")
          )
        }
      }
    }
  }

  private static func storageDirectoryUrl() -> URL? {
    FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first?
      .appendingPathComponent(directoryName, isDirectory: true)
  }

  private static func pairingFileUrl() -> URL? {
    storageDirectoryUrl()?.appendingPathComponent(pairingFileName, isDirectory: false)
  }

  private static func metadataFileUrl() -> URL? {
    storageDirectoryUrl()?.appendingPathComponent(metadataFileName, isDirectory: false)
  }

  private static func readPairingFileInfoSync() -> CoreDevicePairingFileInfo {
    guard let fileUrl = pairingFileUrl(),
          FileManager.default.fileExists(atPath: fileUrl.path) else {
      return CoreDevicePairingFileInfo(imported: false, deviceName: nil, udid: nil, updatedAt: nil)
    }
    if let metaUrl = metadataFileUrl(),
       let metaData = try? Data(contentsOf: metaUrl),
       let decoded = try? JSONDecoder().decode(StoredPairingMetadata.self, from: metaData) {
      return CoreDevicePairingFileInfo(
        imported: true,
        deviceName: decoded.deviceName,
        udid: decoded.udid,
        updatedAt: decoded.updatedAt
      )
    }
    if let rawData = try? Data(contentsOf: fileUrl) {
      let summary = extractSafePairingSummary(from: rawData, fileName: nil)
      let attrs = try? FileManager.default.attributesOfItem(atPath: fileUrl.path)
      let modDate = attrs?[.modificationDate] as? Date
      return CoreDevicePairingFileInfo(
        imported: true,
        deviceName: summary.deviceName,
        udid: summary.udid,
        updatedAt: modDate.map { formatIsoDate($0) }
      )
    }
    return CoreDevicePairingFileInfo(imported: true, deviceName: nil, udid: nil, updatedAt: nil)
  }

  private static func importPairingFileSync(
    base64Content: String,
    fileName: String?
  ) -> CoreDevicePairingImportResult {
    let trimmed = base64Content.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else {
      return CoreDevicePairingImportResult(ok: false, info: nil, error: "配对文件内容为空。")
    }

    let cleanedBase64: String
    if trimmed.hasPrefix("data:"), let commaIndex = trimmed.firstIndex(of: ",") {
      cleanedBase64 = String(trimmed[trimmed.index(after: commaIndex)...])
    } else {
      cleanedBase64 = trimmed
    }

    let rawData: Data
    if let decoded = Data(base64Encoded: cleanedBase64, options: .ignoreUnknownCharacters), !decoded.isEmpty {
      rawData = decoded
    } else if (trimmed.hasPrefix("<?xml") || trimmed.hasPrefix("<!DOCTYPE plist")),
              let xmlData = trimmed.data(using: .utf8), !xmlData.isEmpty {
      rawData = xmlData
    } else {
      return CoreDevicePairingImportResult(
        ok: false,
        info: nil,
        error: "无法解码配对文件（Base64 无效），请确认选择的是正确的 .mobiledevicepairing / .plist 文件。"
      )
    }

    guard rawData.count <= maxPairingFileBytes else {
      return CoreDevicePairingImportResult(
        ok: false,
        info: nil,
        error: "配对文件过大（超过 2 MB），请确认选择了正确的配对文件。"
      )
    }

    guard let plistObject = try? PropertyListSerialization.propertyList(
      from: rawData,
      options: [],
      format: nil
    ) as? [String: Any] else {
      return CoreDevicePairingImportResult(
        ok: false,
        info: nil,
        error: "文件不是有效的 Apple plist 格式，请确认导出的是 .mobiledevicepairing 配对文件。"
      )
    }

    let hasExpectedKeys = plistObject["HostID"] != nil ||
      plistObject["SystemBUID"] != nil ||
      plistObject["RootCertificate"] != nil ||
      plistObject["DeviceCertificate"] != nil
    guard hasExpectedKeys else {
      return CoreDevicePairingImportResult(
        ok: false,
        info: nil,
        error: "配对文件缺少必要字段（HostID / 证书信息），请重新使用工具导出完整的配对文件。"
      )
    }

    #if canImport(IDevice)
    do {
      try validatePairingBytesWithIdevice(rawData)
    } catch let error as CoreDeviceBridgeError {
      return CoreDevicePairingImportResult(ok: false, info: nil, error: error.localizedMessage)
    } catch {
      return CoreDevicePairingImportResult(
        ok: false,
        info: nil,
        error: "配对文件校验失败：\(error.localizedDescription)"
      )
    }
    #endif

    guard let dirUrl = storageDirectoryUrl(),
          let targetUrl = pairingFileUrl(),
          let metaUrl = metadataFileUrl() else {
      return CoreDevicePairingImportResult(ok: false, info: nil, error: "无法访问应用沙盒存储目录。")
    }

    do {
      try FileManager.default.createDirectory(at: dirUrl, withIntermediateDirectories: true)
      var resourceValues = URLResourceValues()
      resourceValues.isExcludedFromBackup = true
      var mutableDirUrl = dirUrl
      try? mutableDirUrl.setResourceValues(resourceValues)

      try rawData.write(
        to: targetUrl,
        options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]
      )

      let summary = extractSafePairingSummary(from: plistObject, fileName: fileName)
      let updatedAt = formatIsoDate(Date())
      let metadata = StoredPairingMetadata(
        deviceName: summary.deviceName,
        udid: summary.udid,
        updatedAt: updatedAt
      )
      let metaBytes = try JSONEncoder().encode(metadata)
      try metaBytes.write(
        to: metaUrl,
        options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]
      )

      let info = CoreDevicePairingFileInfo(
        imported: true,
        deviceName: metadata.deviceName,
        udid: metadata.udid,
        updatedAt: metadata.updatedAt
      )
      return CoreDevicePairingImportResult(ok: true, info: info, error: nil)
    } catch {
      return CoreDevicePairingImportResult(
        ok: false,
        info: nil,
        error: "保存配对文件失败：\(error.localizedDescription)"
      )
    }
  }

  private static func clearPairingFileSync() -> Bool {
    let fm = FileManager.default
    var ok = true
    if let fileUrl = pairingFileUrl(), fm.fileExists(atPath: fileUrl.path) {
      do {
        try fm.removeItem(at: fileUrl)
      } catch {
        ok = false
      }
    }
    if let metaUrl = metadataFileUrl(), fm.fileExists(atPath: metaUrl.path) {
      try? fm.removeItem(at: metaUrl)
    }
    return ok
  }

  private static func extractSafePairingSummary(
    from rawData: Data,
    fileName: String?
  ) -> (deviceName: String?, udid: String?) {
    guard let plist = try? PropertyListSerialization.propertyList(
      from: rawData,
      options: [],
      format: nil
    ) as? [String: Any] else {
      return (cleanFileDisplayName(fileName), nil)
    }
    return extractSafePairingSummary(from: plist, fileName: fileName)
  }

  private static func extractSafePairingSummary(
    from plist: [String: Any],
    fileName: String?
  ) -> (deviceName: String?, udid: String?) {
    // Only extract non-sensitive metadata; never expose private keys or escrow bags.
    let udidCandidates = [
      plist["UDID"] as? String,
      plist["DeviceUDID"] as? String,
      plist["Identifier"] as? String,
      plist["UniqueDeviceID"] as? String
    ]
    let udid = udidCandidates
      .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
      .first(where: { !$0.isEmpty })

    let nameCandidates = [
      plist["DeviceName"] as? String,
      plist["Name"] as? String,
      cleanFileDisplayName(fileName)
    ]
    let deviceName = nameCandidates
      .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
      .first(where: { !$0.isEmpty })

    return (deviceName, udid)
  }

  private static func cleanFileDisplayName(_ fileName: String?) -> String? {
    guard let raw = fileName?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else {
      return nil
    }
    let lastComponent = URL(fileURLWithPath: raw).lastPathComponent
    let stem = URL(fileURLWithPath: lastComponent).deletingPathExtension().lastPathComponent
      .trimmingCharacters(in: .whitespacesAndNewlines)
    return stem.isEmpty ? nil : stem
  }

  private static func formatIsoDate(_ date: Date) -> String {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime]
    return formatter.string(from: date)
  }

  private func runOnFfiQueue<T: Sendable>(
    _ work: @escaping @Sendable () throws -> T
  ) async throws -> T {
    try await withCheckedThrowingContinuation { continuation in
      ffiQueue.async {
        do {
          continuation.resume(returning: try work())
        } catch {
          continuation.resume(throwing: error)
        }
      }
    }
  }

  // MARK: - Screenshot Encoding

  private static func encodeScreenshot(
    pngData: Data,
    maxWidth: Int,
    quality: Int,
    logicalScreenWidth: Double,
    logicalScreenHeight: Double
  ) throws -> CoreDeviceScreenshotResult {
    let compressed = try compressImageData(pngData: pngData, maxWidth: maxWidth, quality: quality)
    let isLandscape = compressed.width > compressed.height
    let screenIsLandscape = logicalScreenWidth > logicalScreenHeight
    let resolvedLogicalW: Int
    let resolvedLogicalH: Int
    if logicalScreenWidth > 0 && logicalScreenHeight > 0 {
      if isLandscape != screenIsLandscape {
        resolvedLogicalW = Int(logicalScreenHeight.rounded())
        resolvedLogicalH = Int(logicalScreenWidth.rounded())
      } else {
        resolvedLogicalW = Int(logicalScreenWidth.rounded())
        resolvedLogicalH = Int(logicalScreenHeight.rounded())
      }
    } else {
      resolvedLogicalW = compressed.width
      resolvedLogicalH = compressed.height
    }

    return CoreDeviceScreenshotResult(
      base64: compressed.base64,
      mimeType: compressed.mimeType,
      width: compressed.width,
      height: compressed.height,
      logicalWidth: max(1, resolvedLogicalW),
      logicalHeight: max(1, resolvedLogicalH)
    )
  }

  private static func compressImageData(
    pngData: Data,
    maxWidth: Int,
    quality: Int
  ) throws -> WdaScreenshotResult {
    guard let image = UIImage(data: pngData) else {
      throw CoreDeviceBridgeError.executionFailed("无法解码 CoreDevice 返回的截图图像数据。")
    }

    let pixelWidth = image.size.width * image.scale
    let pixelHeight = image.size.height * image.scale
    guard pixelWidth.isFinite, pixelHeight.isFinite, pixelWidth > 0, pixelHeight > 0 else {
      throw CoreDeviceBridgeError.executionFailed("截图尺寸无效。")
    }

    let maxWidthFloat = CGFloat(maxWidth)
    let targetSize: CGSize
    if pixelWidth > maxWidthFloat {
      let ratio = maxWidthFloat / pixelWidth
      targetSize = CGSize(
        width: maxWidthFloat.rounded(),
        height: max(1, (pixelHeight * ratio).rounded())
      )
    } else {
      targetSize = CGSize(width: pixelWidth.rounded(), height: pixelHeight.rounded())
    }

    let outWidth = max(1, Int(targetSize.width.rounded()))
    let outHeight = max(1, Int(targetSize.height.rounded()))

    let format = UIGraphicsImageRendererFormat()
    format.scale = 1.0
    format.opaque = true
    let renderer = UIGraphicsImageRenderer(size: targetSize, format: format)
    let renderedImage = renderer.image { _ in
      image.draw(in: CGRect(origin: .zero, size: targetSize))
    }

    let compression = CGFloat(min(max(quality, 1), 100)) / 100.0
    guard let jpegData = renderedImage.jpegData(compressionQuality: compression) else {
      throw CoreDeviceBridgeError.executionFailed("无法将截图压缩为 JPEG 格式。")
    }

    return WdaScreenshotResult(
      base64: jpegData.base64EncodedString(),
      mimeType: "image/jpeg",
      width: outWidth,
      height: outHeight
    )
  }

  // MARK: - IDevice C FFI Implementation

  #if canImport(IDevice)
  private static func consumeFfiError(
    _ err: UnsafeMutablePointer<IdeviceFfiError>
  ) -> (code: Int32, subCode: Int32, message: String) {
    let code = err.pointee.code
    let subCode = err.pointee.sub_code
    let message = err.pointee.message.map { String(cString: $0) } ?? "未知 CoreDevice FFI 错误"
    idevice_error_free(err)
    return (code, subCode, message)
  }

  private static func validatePairingBytesWithIdevice(_ data: Data) throws {
    guard !data.isEmpty else {
      throw CoreDeviceBridgeError.invalidPairingFile("配对文件内容为空。")
    }
    var handle: OpaquePointer?
    let err: UnsafeMutablePointer<IdeviceFfiError>? = try data.withUnsafeBytes { rawBuf -> UnsafeMutablePointer<IdeviceFfiError>? in
      guard let base = rawBuf.bindMemory(to: UInt8.self).baseAddress else {
        throw CoreDeviceBridgeError.invalidPairingFile("配对文件字节缓冲区无效。")
      }
      return idevice_pairing_file_from_bytes(base, uintptr_t(data.count), &handle)
    }
    defer {
      if let handle {
        idevice_pairing_file_free(handle)
      }
    }
    if let err {
      let detail = consumeFfiError(err)
      throw CoreDeviceBridgeError.invalidPairingFile(
        "配对文件未通过 CoreDevice 校验（\(detail.message)），请确认文件完整且未损坏。"
      )
    }
    guard handle != nil else {
      throw CoreDeviceBridgeError.invalidPairingFile("配对文件解析结果为空。")
    }
  }

  private static func makeLockdownSockaddr(ip: String) throws -> sockaddr_in {
    var addr = sockaddr_in()
    addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    addr.sin_family = sa_family_t(AF_INET)
    addr.sin_port = UInt16(LOCKDOWN_PORT).bigEndian
    let result = ip.withCString { cStr in
      inet_pton(AF_INET, cStr, &addr.sin_addr)
    }
    guard result == 1 else {
      throw CoreDeviceBridgeError.invalidTunnelAddress("CoreDevice 隧道地址不是有效的 IPv4 地址：\(ip)")
    }
    return addr
  }

  private static func verifyLockdownReachable(
    addr: inout sockaddr_in,
    tunnelAddress: String,
    timeoutMs: Int32 = 1_500
  ) throws {
    let fd = Darwin.socket(AF_INET, SOCK_STREAM, 0)
    guard fd >= 0 else {
      throw mapTunnelFailure(tunnelAddress: tunnelAddress, detail: "socket() failed (errno=\(errno))")
    }
    defer {
      _ = Darwin.close(fd)
    }

    var noSigPipe: Int32 = 1
    _ = Darwin.setsockopt(
      fd,
      SOL_SOCKET,
      SO_NOSIGPIPE,
      &noSigPipe,
      socklen_t(MemoryLayout<Int32>.size)
    )

    let existingFlags = Darwin.fcntl(fd, F_GETFL, 0)
    guard existingFlags >= 0, Darwin.fcntl(fd, F_SETFL, existingFlags | O_NONBLOCK) >= 0 else {
      throw mapTunnelFailure(
        tunnelAddress: tunnelAddress,
        detail: "fcntl(O_NONBLOCK) failed (errno=\(errno))"
      )
    }

    let connectRc: Int32 = withUnsafePointer(to: &addr) { addrPtr in
      addrPtr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockaddrPtr in
        Darwin.connect(fd, sockaddrPtr, socklen_t(MemoryLayout<sockaddr_in>.size))
      }
    }
    if connectRc == 0 {
      return
    }
    let connectErr = errno
    guard connectErr == EINPROGRESS else {
      throw mapTunnelFailure(
        tunnelAddress: tunnelAddress,
        detail: "TCP connect failed (errno=\(connectErr))"
      )
    }

    let deadline = CFAbsoluteTimeGetCurrent() + Double(timeoutMs) / 1_000.0
    while true {
      let remainingMs = Int32(max(1.0, ((deadline - CFAbsoluteTimeGetCurrent()) * 1_000.0).rounded()))
      var pfd = pollfd(fd: fd, events: Int16(POLLOUT), revents: 0)
      let pollRc = Darwin.poll(&pfd, 1, remainingMs)
      if pollRc > 0 {
        break
      }
      if pollRc == 0 {
        throw mapTunnelFailure(
          tunnelAddress: tunnelAddress,
          detail: "连接 \(tunnelAddress):\(LOCKDOWN_PORT) 超时（\(timeoutMs)ms）"
        )
      }
      let pollErr = errno
      if pollErr == EINTR && CFAbsoluteTimeGetCurrent() < deadline {
        continue
      }
      throw mapTunnelFailure(tunnelAddress: tunnelAddress, detail: "poll() failed (errno=\(pollErr))")
    }

    var soError: Int32 = 0
    var soLen = socklen_t(MemoryLayout<Int32>.size)
    guard Darwin.getsockopt(fd, SOL_SOCKET, SO_ERROR, &soError, &soLen) == 0 else {
      throw mapTunnelFailure(
        tunnelAddress: tunnelAddress,
        detail: "getsockopt(SO_ERROR) failed (errno=\(errno))"
      )
    }
    if soError != 0 {
      throw mapTunnelFailure(
        tunnelAddress: tunnelAddress,
        detail: "TCP handshake failed (errno=\(soError))"
      )
    }
  }

  private static func createTcpProvider(
    tunnelAddress: String,
    pairingData: Data
  ) throws -> OpaquePointer {
    var addr = try makeLockdownSockaddr(ip: tunnelAddress)
    try verifyLockdownReachable(addr: &addr, tunnelAddress: tunnelAddress)

    var pairingHandle: OpaquePointer?
    let parseErr: UnsafeMutablePointer<IdeviceFfiError>? = try pairingData.withUnsafeBytes { rawBuf -> UnsafeMutablePointer<IdeviceFfiError>? in
      guard let base = rawBuf.bindMemory(to: UInt8.self).baseAddress else {
        throw CoreDeviceBridgeError.invalidPairingFile("已保存的配对文件为空。")
      }
      return idevice_pairing_file_from_bytes(base, uintptr_t(pairingData.count), &pairingHandle)
    }
    if let parseErr {
      let detail = consumeFfiError(parseErr)
      throw CoreDeviceBridgeError.invalidPairingFile("读取已保存的配对文件失败：\(detail.message)")
    }
    guard let validPairing = pairingHandle else {
      throw CoreDeviceBridgeError.invalidPairingFile("配对文件句柄创建失败。")
    }
    defer {
      if let remaining = pairingHandle {
        idevice_pairing_file_free(remaining)
      }
    }

    var provider: OpaquePointer?
    // idevice_tcp_provider_new takes ownership of `pairing_file` and consumes it.
    let providerErr: UnsafeMutablePointer<IdeviceFfiError>? = withUnsafePointer(to: &addr) { addrPtr -> UnsafeMutablePointer<IdeviceFfiError>? in
      addrPtr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockaddrPtr -> UnsafeMutablePointer<IdeviceFfiError>? in
        "Glimmer".withCString { labelPtr -> UnsafeMutablePointer<IdeviceFfiError>? in
          idevice_tcp_provider_new(sockaddrPtr, validPairing, labelPtr, &provider)
        }
      }
    }
    pairingHandle = nil

    if let providerErr {
      let detail = consumeFfiError(providerErr)
      throw mapTunnelFailure(tunnelAddress: tunnelAddress, detail: detail.message)
    }
    guard let validProvider = provider else {
      throw CoreDeviceBridgeError.connectionFailed("无法创建 CoreDevice TCP 连接器。")
    }
    return validProvider
  }

  private static func withRsdSession<T>(
    tunnelAddress: String,
    pairingData: Data,
    _ body: (_ adapter: OpaquePointer, _ handshake: OpaquePointer) throws -> T
  ) throws -> T {
    let provider = try createTcpProvider(tunnelAddress: tunnelAddress, pairingData: pairingData)
    defer {
      idevice_provider_free(provider)
    }

    var proxy: OpaquePointer?
    if let err = core_device_proxy_connect(provider, &proxy) {
      let detail = consumeFfiError(err)
      throw mapTunnelFailure(tunnelAddress: tunnelAddress, detail: detail.message)
    }
    guard let connectedProxy = proxy else {
      throw CoreDeviceBridgeError.connectionFailed("CoreDeviceProxy 握手未返回有效句柄。")
    }
    defer {
      if let remainingProxy = proxy {
        core_device_proxy_free(remainingProxy)
      }
    }

    var rsdPort: UInt16 = 0
    if let err = core_device_proxy_get_server_rsd_port(connectedProxy, &rsdPort) {
      let detail = consumeFfiError(err)
      throw CoreDeviceBridgeError.connectionFailed("获取 RSD 端口失败：\(detail.message)")
    }

    var adapter: OpaquePointer?
    // core_device_proxy_create_tcp_adapter consumes `handle`; it must never be freed afterwards.
    let adapterErr = core_device_proxy_create_tcp_adapter(connectedProxy, &adapter)
    proxy = nil
    if let adapterErr {
      let detail = consumeFfiError(adapterErr)
      throw CoreDeviceBridgeError.connectionFailed("创建 CoreDevice 软件 TCP 适配器失败：\(detail.message)")
    }
    guard let validAdapter = adapter else {
      throw CoreDeviceBridgeError.connectionFailed("CoreDevice TCP 适配器句柄为空。")
    }
    defer {
      if let closeErr = adapter_close(validAdapter) {
        idevice_error_free(closeErr)
      }
      adapter_free(validAdapter)
    }

    var rsdStream: OpaquePointer?
    if let err = adapter_connect(validAdapter, rsdPort, &rsdStream) {
      let detail = consumeFfiError(err)
      throw CoreDeviceBridgeError.connectionFailed("连接本机 RSD 端口（\(rsdPort)）失败：\(detail.message)")
    }
    guard let validStream = rsdStream else {
      throw CoreDeviceBridgeError.connectionFailed("RSD 流连接句柄为空。")
    }
    defer {
      if let remainingStream = rsdStream {
        idevice_stream_free(remainingStream)
      }
    }

    var handshake: OpaquePointer?
    // rsd_handshake_new consumes `socket`; it must never be freed afterwards.
    let handshakeErr = rsd_handshake_new(validStream, &handshake)
    rsdStream = nil
    if let handshakeErr {
      let detail = consumeFfiError(handshakeErr)
      throw CoreDeviceBridgeError.connectionFailed("RSD 服务发现握手失败：\(detail.message)")
    }
    guard let validHandshake = handshake else {
      throw CoreDeviceBridgeError.connectionFailed("RSD 握手句柄为空。")
    }
    defer {
      rsd_handshake_free(validHandshake)
    }

    return try body(validAdapter, validHandshake)
  }

  private static func probeSync(
    tunnelAddress: String,
    pairingInfo: CoreDevicePairingFileInfo
  ) -> CoreDeviceProbeResult {
    guard let fileUrl = pairingFileUrl(),
          let pairingData = try? Data(contentsOf: fileUrl),
          !pairingData.isEmpty else {
      return CoreDeviceProbeResult(
        bundled: true,
        pairingImported: false,
        pairingDeviceName: nil,
        tunnelAddress: tunnelAddress,
        connected: false,
        screenshotReady: false,
        statusText: "未导入配对文件",
        issues: [],
        guidance: ["请先导入 .mobiledevicepairing 配对文件。"]
      )
    }

    do {
      let dvtReady: Bool = try withRsdSession(tunnelAddress: tunnelAddress, pairingData: pairingData) { _, handshake in
        let serviceNames = [
          "com.apple.instruments.dtservicehub",
          "com.apple.instruments.remoteserver.DVTSecureSocketProxy"
        ]
        for service in serviceNames {
          var available = false
          let err = service.withCString { cName in
            rsd_service_available(handshake, cName, &available)
          }
          if let err {
            idevice_error_free(err)
            continue
          }
          if available {
            return true
          }
        }
        return false
      }

      if dvtReady {
        return CoreDeviceProbeResult(
          bundled: true,
          pairingImported: true,
          pairingDeviceName: pairingInfo.deviceName,
          tunnelAddress: tunnelAddress,
          connected: true,
          screenshotReady: true,
          statusText: "CoreDevice 已连接（可截屏、OCR 读屏与启动任意应用）",
          issues: [],
          guidance: []
        )
      }

      return CoreDeviceProbeResult(
        bundled: true,
        pairingImported: true,
        pairingDeviceName: pairingInfo.deviceName,
        tunnelAddress: tunnelAddress,
        connected: true,
        screenshotReady: false,
        statusText: "CoreDevice 隧道已连通，但未检测到 DVT 截屏服务",
        issues: ["已连通本机 CoreDevice 隧道，但设备未提供 DVT 截屏服务（可能尚未开启开发者模式或未挂载开发者磁盘镜像）。"],
        guidance: ["请在“设置 → 隐私与安全性 → 开发者模式”中开启开发者模式，并确认已解锁屏幕。"]
      )
    } catch let error as CoreDeviceBridgeError {
      return CoreDeviceProbeResult(
        bundled: true,
        pairingImported: true,
        pairingDeviceName: pairingInfo.deviceName,
        tunnelAddress: tunnelAddress,
        connected: false,
        screenshotReady: false,
        statusText: "CoreDevice 未连通（原生系统工具仍可用）",
        issues: [error.localizedMessage],
        guidance: [
          "请确认已开启 LocalDevVPN 或本地回环隧道（\(tunnelAddress)），手机已解锁，且“开发者模式”已开启。"
        ]
      )
    } catch {
      return CoreDeviceProbeResult(
        bundled: true,
        pairingImported: true,
        pairingDeviceName: pairingInfo.deviceName,
        tunnelAddress: tunnelAddress,
        connected: false,
        screenshotReady: false,
        statusText: "CoreDevice 未连通（原生系统工具仍可用）",
        issues: ["连接 CoreDevice 隧道失败：\(error.localizedDescription)"],
        guidance: ["请确认已开启 LocalDevVPN 并保持屏幕解锁后重试。"]
      )
    }
  }

  private static func captureRawScreenshotPngSync(
    tunnelAddress: String,
    pairingData: Data
  ) throws -> Data {
    try withRsdSession(tunnelAddress: tunnelAddress, pairingData: pairingData) { adapter, handshake in
      var remoteServer: OpaquePointer?
      if let err = remote_server_connect_rsd(adapter, handshake, &remoteServer) {
        let detail = consumeFfiError(err)
        throw CoreDeviceBridgeError.serviceUnavailable(
          "连接 DVT RemoteServer 失败（\(detail.message)），请确认已开启开发者模式且已挂载开发者镜像。"
        )
      }
      guard let validServer = remoteServer else {
        throw CoreDeviceBridgeError.serviceUnavailable("DVT RemoteServer 句柄为空。")
      }
      defer {
        remote_server_free(validServer)
      }

      var screenshotClient: OpaquePointer?
      if let err = screenshot_client_new(validServer, &screenshotClient) {
        let detail = consumeFfiError(err)
        throw CoreDeviceBridgeError.serviceUnavailable("初始化 DVT 截屏通道失败：\(detail.message)")
      }
      guard let validClient = screenshotClient else {
        throw CoreDeviceBridgeError.serviceUnavailable("DVT 截屏客户端句柄为空。")
      }
      defer {
        screenshot_client_free(validClient)
      }

      var pngPtr: UnsafeMutablePointer<UInt8>?
      var pngLen: uintptr_t = 0
      if let err = screenshot_client_take_screenshot(validClient, &pngPtr, &pngLen) {
        let detail = consumeFfiError(err)
        throw CoreDeviceBridgeError.executionFailed("CoreDevice 截屏失败：\(detail.message)")
      }
      defer {
        if let pngPtr {
          idevice_data_free(pngPtr, pngLen)
        }
      }
      guard let validPtr = pngPtr, pngLen > 0 else {
        throw CoreDeviceBridgeError.executionFailed("CoreDevice 截屏返回空图像数据。")
      }
      return Data(bytes: validPtr, count: Int(pngLen))
    }
  }

  private static func listInstalledAppsSync(
    tunnelAddress: String,
    pairingData: Data,
    query: String?,
    limit: Int
  ) throws -> [CoreDeviceInstalledApp] {
    try withRsdSession(tunnelAddress: tunnelAddress, pairingData: pairingData) { adapter, handshake in
      try fetchInstalledApps(adapter: adapter, handshake: handshake, query: query, limit: limit)
    }
  }

  private static func fetchInstalledApps(
    adapter: OpaquePointer,
    handshake: OpaquePointer,
    query: String?,
    limit: Int
  ) throws -> [CoreDeviceInstalledApp] {
    var appService: OpaquePointer?
    if let err = app_service_connect_rsd(adapter, handshake, &appService) {
      let detail = consumeFfiError(err)
      throw CoreDeviceBridgeError.serviceUnavailable("连接 CoreDevice AppService 失败：\(detail.message)")
    }
    guard let validAppService = appService else {
      throw CoreDeviceBridgeError.serviceUnavailable("AppService 句柄为空。")
    }
    defer {
      app_service_free(validAppService)
    }

    var appsPtr: UnsafeMutablePointer<AppListEntryC>?
    var appsCount: uintptr_t = 0
    // app_clips=0, removable_apps=1, hidden_apps=0, internal_apps=0, default_apps=1
    if let err = app_service_list_apps(validAppService, 0, 1, 0, 0, 1, &appsPtr, &appsCount) {
      let detail = consumeFfiError(err)
      throw CoreDeviceBridgeError.executionFailed("读取已安装应用列表失败：\(detail.message)")
    }
    defer {
      if let appsPtr {
        app_service_free_app_list(appsPtr, appsCount)
      }
    }

    let needle = query?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() ?? ""
    var seenIds = Set<String>()
    var results: [CoreDeviceInstalledApp] = []

    if let appsPtr, appsCount > 0 {
      for index in 0..<Int(appsCount) {
        let entry = appsPtr[index]
        if entry.is_hidden != 0 || entry.is_internal != 0 {
          continue
        }
        guard let rawId = entry.bundle_identifier else {
          continue
        }
        let bundleId = String(cString: rawId).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !bundleId.isEmpty, seenIds.insert(bundleId).inserted else {
          continue
        }
        let name = entry.name.map { String(cString: $0).trimmingCharacters(in: .whitespacesAndNewlines) } ?? ""
        let displayName = name.isEmpty ? bundleId : name

        if !needle.isEmpty {
          let matched = displayName.lowercased().contains(needle) || bundleId.lowercased().contains(needle)
          if !matched {
            continue
          }
        }
        results.append(CoreDeviceInstalledApp(id: bundleId, name: displayName))
      }
    }

    results.sort { lhs, rhs in
      lhs.name.localizedCaseInsensitiveCompare(rhs.name) == .orderedAscending
    }
    return Array(results.prefix(limit))
  }

  private static func launchAppSync(
    tunnelAddress: String,
    pairingData: Data,
    target: String,
    preferredBundleId: String?,
    preferredName: String?
  ) throws -> CoreDeviceLaunchResult {
    try withRsdSession(tunnelAddress: tunnelAddress, pairingData: pairingData) { adapter, handshake in
      var resolvedBundleId = preferredBundleId
      var resolvedName = preferredName

      if resolvedBundleId == nil && looksLikeBundleId(target) {
        resolvedBundleId = target
      }

      if resolvedBundleId == nil {
        let allApps = try fetchInstalledApps(adapter: adapter, handshake: handshake, query: nil, limit: 500)
        let needle = target.lowercased()
        let exact = allApps.first {
          $0.id.lowercased() == needle || $0.name.lowercased() == needle
        }
        let partial = exact ?? allApps.first {
          $0.name.lowercased().contains(needle) || $0.id.lowercased().contains(needle)
        }
        if let matched = partial {
          resolvedBundleId = matched.id
          resolvedName = matched.name
        }
      }

      guard let bundleId = resolvedBundleId else {
        throw CoreDeviceBridgeError.appNotFound("未在设备上找到匹配「\(target)」的已安装应用。")
      }
      let displayName = resolvedName ?? bundleId

      var appServiceErrorDetail: String?
      var appService: OpaquePointer?
      if let err = app_service_connect_rsd(adapter, handshake, &appService) {
        appServiceErrorDetail = consumeFfiError(err).message
      } else if let validAppService = appService {
        defer {
          app_service_free(validAppService)
        }
        var launchResponse: UnsafeMutablePointer<LaunchResponseC>?
        let launchErr = bundleId.withCString { cBundleId in
          app_service_launch_app(validAppService, cBundleId, nil, 0, 0, 0, nil, &launchResponse)
        }
        defer {
          if let launchResponse {
            app_service_free_launch_response(launchResponse)
          }
        }
        if let launchErr {
          appServiceErrorDetail = consumeFfiError(launchErr).message
        } else {
          let pid = UInt64(launchResponse?.pointee.pid ?? 0)
          return CoreDeviceLaunchResult(
            id: bundleId,
            name: displayName,
            pid: pid,
            method: "coredevice_app_service"
          )
        }
      }

      // Fallback to DVT ProcessControl when AppService launch is rejected.
      var remoteServer: OpaquePointer?
      if let err = remote_server_connect_rsd(adapter, handshake, &remoteServer) {
        let detail = consumeFfiError(err)
        throw CoreDeviceBridgeError.executionFailed(
          "启动应用「\(displayName)」失败：AppService(\(appServiceErrorDetail ?? "不可用"))，ProcessControl(\(detail.message))"
        )
      }
      guard let validServer = remoteServer else {
        throw CoreDeviceBridgeError.executionFailed("启动应用「\(displayName)」失败：无法建立 DVT 服务。")
      }
      defer {
        remote_server_free(validServer)
      }

      var processControl: OpaquePointer?
      if let err = process_control_new(validServer, &processControl) {
        let detail = consumeFfiError(err)
        throw CoreDeviceBridgeError.executionFailed("启动应用「\(displayName)」失败：\(detail.message)")
      }
      guard let validProcessControl = processControl else {
        throw CoreDeviceBridgeError.executionFailed("ProcessControl 句柄创建失败。")
      }
      defer {
        process_control_free(validProcessControl)
      }

      var pid: UInt64 = 0
      let pcErr = bundleId.withCString { cBundleId in
        process_control_launch_app(validProcessControl, cBundleId, nil, 0, nil, 0, false, false, &pid)
      }
      if let pcErr {
        let detail = consumeFfiError(pcErr)
        throw CoreDeviceBridgeError.executionFailed("启动应用「\(displayName)」失败：\(detail.message)")
      }
      return CoreDeviceLaunchResult(
        id: bundleId,
        name: displayName,
        pid: pid,
        method: "coredevice_process_control"
      )
    }
  }

  private static func executeWdaOverTunnelSync(
    tunnelAddress: String,
    pairingData: Data,
    action: CoreDeviceWdaAction,
    timeoutMs: UInt64
  ) throws -> CoreDeviceWdaOutcome {
    let createdProvider = try createTcpProvider(
      tunnelAddress: tunnelAddress,
      pairingData: pairingData
    )
    var ownedProvider: OpaquePointer? = createdProvider
    defer {
      if let remainingProvider = ownedProvider {
        idevice_provider_free(remainingProvider)
      }
    }

    var wdaClient: OpaquePointer?
    // wda_client_new consumes `provider` on both success and failure.
    let initErr = wda_client_new(createdProvider, &wdaClient)
    ownedProvider = nil
    if let initErr {
      let detail = consumeFfiError(initErr)
      throw CoreDeviceBridgeError.wdaNotRunning("初始化 CoreDevice WDA 客户端失败：\(detail.message)")
    }
    guard let validWda = wdaClient else {
      throw CoreDeviceBridgeError.wdaNotRunning("CoreDevice WDA 客户端句柄为空。")
    }
    defer {
      wda_client_free(validWda)
    }

    if let timeoutErr = wda_client_set_timeout_ms(validWda, timeoutMs) {
      idevice_error_free(timeoutErr)
    }

    if case .status = action {
      var outJson: UnsafeMutablePointer<CChar>?
      if let err = wda_client_status(validWda, &outJson) {
        let detail = consumeFfiError(err)
        throw CoreDeviceBridgeError.wdaNotRunning("本机 8100 端口未检测到运行中的 WDA 服务：\(detail.message)")
      }
      defer {
        if let outJson {
          idevice_string_free(outJson)
        }
      }
      let jsonString = outJson.map { String(cString: $0) } ?? "{}"
      return .status(rawJson: jsonString)
    }

    var sessionPtr: UnsafeMutablePointer<CChar>?
    if let err = wda_client_start_session(validWda, nil, &sessionPtr) {
      let detail = consumeFfiError(err)
      throw CoreDeviceBridgeError.wdaNotRunning("本机 XCTest/WDA 服务未启动或未响应（8100 端口）：\(detail.message)")
    }
    let constSessionPtr: UnsafePointer<CChar>? = sessionPtr.map { UnsafePointer($0) }
    defer {
      if let sid = constSessionPtr, let delErr = wda_client_delete_session(validWda, sid) {
        idevice_error_free(delErr)
      }
      if let sessionPtr {
        idevice_string_free(sessionPtr)
      }
    }

    switch action {
    case .status:
      return .status(rawJson: "{}")

    case .source(let maxDepth, let maxNodes):
      var xmlPtr: UnsafeMutablePointer<CChar>?
      if let err = wda_client_source(validWda, constSessionPtr, &xmlPtr) {
        let detail = consumeFfiError(err)
        throw CoreDeviceBridgeError.executionFailed("获取 WDA 界面树失败：\(detail.message)")
      }
      defer {
        if let xmlPtr {
          idevice_string_free(xmlPtr)
        }
      }
      guard let xmlPtr else {
        throw CoreDeviceBridgeError.executionFailed("WDA 界面树返回为空。")
      }
      let xmlString = String(cString: xmlPtr)
      let tree = WdaXmlTreeParser.parse(xml: xmlString, maxDepth: maxDepth, maxNodes: maxNodes)
      return .uiTree(tree)

    case .tap(let x, let y, let durationMs):
      if durationMs > 300 {
        let seconds = Double(durationMs) / 1000.0
        if let err = wda_client_touch_and_hold(validWda, seconds, true, x, true, y, nil, constSessionPtr) {
          let detail = consumeFfiError(err)
          throw CoreDeviceBridgeError.executionFailed("WDA 长按操作失败：\(detail.message)")
        }
      } else {
        if let err = wda_client_tap(validWda, true, x, true, y, nil, constSessionPtr) {
          let detail = consumeFfiError(err)
          throw CoreDeviceBridgeError.executionFailed("WDA 点击操作失败：\(detail.message)")
        }
      }
      return .tap(x: x, y: y, durationMs: durationMs)

    case .swipe(let x1, let y1, let x2, let y2, let durationMs):
      let seconds = max(0.05, Double(durationMs) / 1000.0)
      if let err = wda_client_swipe(
        validWda,
        Int64(x1.rounded()),
        Int64(y1.rounded()),
        Int64(x2.rounded()),
        Int64(y2.rounded()),
        seconds,
        constSessionPtr
      ) {
        let detail = consumeFfiError(err)
        throw CoreDeviceBridgeError.executionFailed("WDA 滑动操作失败：\(detail.message)")
      }
      return .swipe(x1: x1, y1: y1, x2: x2, y2: y2, durationMs: durationMs)

    case .sendKeys(let text, let submit):
      let payloadText = submit ? "\(text)\n" : text
      let err = payloadText.withCString { cText in
        wda_client_send_keys(validWda, cText, constSessionPtr)
      }
      if let err {
        let detail = consumeFfiError(err)
        throw CoreDeviceBridgeError.executionFailed("WDA 输入文本失败：\(detail.message)")
      }
      return .typeText(length: text.count, submitted: submit)

    case .pressButton(let key):
      switch key {
      case "home":
        if let err = "home".withCString({ wda_client_press_button(validWda, $0, constSessionPtr) }) {
          throw CoreDeviceBridgeError.executionFailed("WDA 返回主屏失败：\(consumeFfiError(err).message)")
        }
      case "volume_up":
        if let err = "volumeUp".withCString({ wda_client_press_button(validWda, $0, constSessionPtr) }) {
          throw CoreDeviceBridgeError.executionFailed("WDA 增大音量失败：\(consumeFfiError(err).message)")
        }
      case "volume_down":
        if let err = "volumeDown".withCString({ wda_client_press_button(validWda, $0, constSessionPtr) }) {
          throw CoreDeviceBridgeError.executionFailed("WDA 降低音量失败：\(consumeFfiError(err).message)")
        }
      case "enter":
        if let err = "\n".withCString({ wda_client_send_keys(validWda, $0, constSessionPtr) }) {
          throw CoreDeviceBridgeError.executionFailed("WDA 发送回车失败：\(consumeFfiError(err).message)")
        }
      case "back":
        if let err = wda_client_swipe(validWda, 8, 400, 260, 400, 0.24, constSessionPtr) {
          throw CoreDeviceBridgeError.executionFailed("WDA 返回手势失败：\(consumeFfiError(err).message)")
        }
      case "lock":
        if let err = "lock".withCString({ wda_client_press_button(validWda, $0, constSessionPtr) }) {
          throw CoreDeviceBridgeError.executionFailed("WDA 锁屏失败：\(consumeFfiError(err).message)")
        }
      default:
        throw CoreDeviceBridgeError.executionFailed("iOS WDA 暂不支持按键：\(key)")
      }
      return .keyevent(key: key)

    case .screenshot(let maxWidth, let quality):
      var bytesPtr: UnsafeMutablePointer<UInt8>?
      var bytesLen: uintptr_t = 0
      if let err = wda_client_screenshot(validWda, constSessionPtr, &bytesPtr, &bytesLen) {
        let detail = consumeFfiError(err)
        throw CoreDeviceBridgeError.executionFailed("WDA 截屏失败：\(detail.message)")
      }
      defer {
        if let bytesPtr {
          idevice_data_free(bytesPtr, bytesLen)
        }
      }
      guard let bytesPtr, bytesLen > 0 else {
        throw CoreDeviceBridgeError.executionFailed("WDA 截屏返回空数据。")
      }
      let pngData = Data(bytes: bytesPtr, count: Int(bytesLen))
      let shot = try compressImageData(pngData: pngData, maxWidth: maxWidth, quality: quality)
      return .screenshot(shot)
    }
  }

  private static func mapTunnelFailure(tunnelAddress: String, detail: String) -> CoreDeviceBridgeError {
    let lower = detail.lowercased()
    if lower.contains("refused") || lower.contains("unreachable") || lower.contains("timed out") || lower.contains("timeout") {
      return .connectionFailed(
        "无法连接本机 CoreDevice 隧道（\(tunnelAddress):62078），请确认已开启 LocalDevVPN 且设备已解锁。（原始信息：\(detail)）"
      )
    }
    if lower.contains("password") || lower.contains("locked") || lower.contains("passcode") {
      return .connectionFailed("设备处于锁屏状态，请先解锁 iPhone 后重试。（原始信息：\(detail)）")
    }
    if lower.contains("developer") {
      return .serviceUnavailable("请先在系统“设置 → 隐私与安全性 → 开发者模式”中开启开发者模式。（原始信息：\(detail)）")
    }
    return .connectionFailed("CoreDevice 隧道连接失败（\(tunnelAddress)）：\(detail)")
  }

  private static func looksLikeBundleId(_ value: String) -> Bool {
    !value.contains(":") && !value.contains(" ") && value.contains(".")
  }
  #endif
}

// MARK: - Lightweight WDA XML Source Parser

#if canImport(IDevice)
private final class WdaXmlTreeParser: NSObject, XMLParserDelegate {
  private static let passwordRedactedText = "[PASSWORD]"
  private static let editableTypes: Set<String> = [
    "XCUIElementTypeTextField",
    "XCUIElementTypeSecureTextField",
    "XCUIElementTypeTextView",
    "XCUIElementTypeSearchField"
  ]
  private static let scrollableTypes: Set<String> = [
    "XCUIElementTypeScrollView",
    "XCUIElementTypeTable",
    "XCUIElementTypeCollectionView",
    "XCUIElementTypeWebView"
  ]
  private static let clickableTypes: Set<String> = [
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

  private let maxDepth: Int
  private let maxNodes: Int
  private var nodes: [WdaUiNode] = []
  private var truncated = false
  private var parentIdStack: [String] = []
  private var childCountStack: [Int] = [0]

  private init(maxDepth: Int, maxNodes: Int) {
    self.maxDepth = max(1, maxDepth)
    self.maxNodes = max(1, maxNodes)
    super.init()
  }

  static func parse(xml: String, maxDepth: Int, maxNodes: Int) -> WdaUiTreeResult {
    let delegate = WdaXmlTreeParser(maxDepth: maxDepth, maxNodes: maxNodes)
    if let data = xml.data(using: .utf8) {
      let parser = XMLParser(data: data)
      parser.delegate = delegate
      parser.parse()
    }
    return WdaUiTreeResult(nodes: delegate.nodes, truncated: delegate.truncated)
  }

  func parser(
    _ parser: XMLParser,
    didStartElement elementName: String,
    namespaceURI: String?,
    qualifiedName qName: String?,
    attributes attributeDict: [String: String] = [:]
  ) {
    let depth = parentIdStack.count
    let childIndex = childCountStack.last ?? 0
    if !childCountStack.isEmpty {
      childCountStack[childCountStack.count - 1] = childIndex + 1
    }

    let parentId = parentIdStack.last
    let nodeId = parentId.map { "\($0).\(childIndex)" } ?? "n0"

    if depth > maxDepth || nodes.count >= maxNodes {
      truncated = true
      parentIdStack.append(nodeId)
      childCountStack.append(0)
      return
    }

    let typeName = attributeDict["type"] ?? elementName
    let isPassword = typeName.localizedCaseInsensitiveContains("SecureTextField")
    let rawValue = nonEmpty(attributeDict["value"])
    let rawLabel = nonEmpty(attributeDict["label"])
    let rawName = nonEmpty(attributeDict["name"])

    let safeText: String? = isPassword ? Self.passwordRedactedText : (rawValue ?? rawLabel)
    let safeDesc: String? = isPassword ? nil : rawLabel
    let safeResourceId: String? = isPassword ? nil : rawName

    let enabled = (attributeDict["enabled"] ?? "true").lowercased() != "false"
    let accessible = (attributeDict["accessible"] ?? "false").lowercased() == "true"
    let editable = Self.editableTypes.contains(typeName)
    let scrollable = Self.scrollableTypes.contains(typeName)
    let clickable = enabled && (accessible || Self.clickableTypes.contains(typeName))

    let x = Double(attributeDict["x"] ?? "") ?? 0
    let y = Double(attributeDict["y"] ?? "") ?? 0
    let width = max(0, Double(attributeDict["width"] ?? "") ?? 0)
    let height = max(0, Double(attributeDict["height"] ?? "") ?? 0)

    nodes.append(
      WdaUiNode(
        id: nodeId,
        parentId: parentId,
        depth: depth,
        className: typeName,
        text: safeText,
        contentDescription: safeDesc,
        resourceId: safeResourceId,
        bounds: WdaBounds(x: x, y: y, width: width, height: height),
        clickable: clickable,
        editable: editable,
        scrollable: scrollable,
        focused: false,
        passwordMasked: isPassword
      )
    )

    parentIdStack.append(nodeId)
    childCountStack.append(0)
  }

  func parser(
    _ parser: XMLParser,
    didEndElement elementName: String,
    namespaceURI: String?,
    qualifiedName qName: String?
  ) {
    if !parentIdStack.isEmpty {
      parentIdStack.removeLast()
    }
    if childCountStack.count > 1 {
      childCountStack.removeLast()
    }
  }

  private func nonEmpty(_ raw: String?) -> String? {
    guard let trimmed = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else {
      return nil
    }
    return trimmed
  }
}
#endif
