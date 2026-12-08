import Contacts
import CoreGraphics
import EventKit
import Foundation
import ImageIO
import MessageUI
import UIKit
import Vision

enum IosSystemToolError: Error, Sendable {
  case invalidArgument(String)
  case permissionDenied(String)
  case notFound(String)
  case unavailable(String)
  case executionFailed(String)

  var errorCode: String {
    switch self {
    case .invalidArgument:
      return "INVALID_ARGUMENT"
    case .permissionDenied:
      return "PERMISSION_DENIED"
    case .notFound:
      return "NOT_FOUND"
    case .unavailable:
      return "TOOL_UNAVAILABLE"
    case .executionFailed:
      return "SYSTEM_TOOL_FAILED"
    }
  }

  var localizedMessage: String {
    switch self {
    case .invalidArgument(let message),
         .permissionDenied(let message),
         .notFound(let message),
         .unavailable(let message),
         .executionFailed(let message):
      return message
    }
  }
}

struct IosReminderItem: Sendable {
  let id: String
  let title: String
  let notes: String?
  let completed: Bool
  let priority: Int
  let dueIso: String?
  let listName: String?

  func toDictionary() -> [String: Any] {
    var dict: [String: Any] = [
      "id": id,
      "title": title,
      "completed": completed,
      "priority": priority
    ]
    if let notes, !notes.isEmpty {
      dict["notes"] = notes
    }
    if let dueIso, !dueIso.isEmpty {
      dict["dueIso"] = dueIso
    }
    if let listName, !listName.isEmpty {
      dict["listName"] = listName
    }
    return dict
  }
}

struct IosReminderListResult: Sendable {
  let reminders: [IosReminderItem]
  let totalCount: Int
  let availableLists: [String]

  func toDictionary() -> [String: Any] {
    [
      "reminders": reminders.map { $0.toDictionary() },
      "count": reminders.count,
      "totalCount": totalCount,
      "availableLists": availableLists
    ]
  }
}

struct IosCalendarEventItem: Sendable {
  let id: String
  let title: String
  let startIso: String
  let endIso: String
  let isAllDay: Bool
  let location: String?
  let notes: String?
  let calendarName: String?

  func toDictionary() -> [String: Any] {
    var dict: [String: Any] = [
      "id": id,
      "title": title,
      "startIso": startIso,
      "endIso": endIso,
      "isAllDay": isAllDay
    ]
    if let location, !location.isEmpty {
      dict["location"] = location
    }
    if let notes, !notes.isEmpty {
      dict["notes"] = notes
    }
    if let calendarName, !calendarName.isEmpty {
      dict["calendarName"] = calendarName
    }
    return dict
  }
}

struct IosCalendarEventListResult: Sendable {
  let events: [IosCalendarEventItem]
  let startIso: String
  let endIso: String

  func toDictionary() -> [String: Any] {
    [
      "events": events.map { $0.toDictionary() },
      "count": events.count,
      "startIso": startIso,
      "endIso": endIso
    ]
  }
}

struct IosContactItem: Sendable {
  let id: String
  let name: String
  let organization: String?
  let phones: [String]
  let emails: [String]

  func toDictionary() -> [String: Any] {
    var dict: [String: Any] = [
      "id": id,
      "name": name,
      "phones": phones,
      "emails": emails
    ]
    if let organization, !organization.isEmpty {
      dict["organization"] = organization
    }
    return dict
  }
}

struct IosContactSearchResult: Sendable {
  let query: String
  let contacts: [IosContactItem]

  func toDictionary() -> [String: Any] {
    [
      "query": query,
      "contacts": contacts.map { $0.toDictionary() },
      "count": contacts.count
    ]
  }
}

struct IosSmsDraftResult: Sendable {
  let presented: Bool
  let status: String
  let method: String
  let recipients: [String]

  func toDictionary() -> [String: Any] {
    [
      "presented": presented,
      "status": status,
      "method": method,
      "recipients": recipients
    ]
  }
}

struct IosNavigationResult: Sendable {
  let destination: String
  let mode: String
  let provider: String
  let url: String

  func toDictionary() -> [String: Any] {
    [
      "destination": destination,
      "mode": mode,
      "provider": provider,
      "url": url
    ]
  }
}

struct IosOcrBounds: Sendable {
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

struct IosOcrNode: Sendable {
  let id: String
  let text: String
  let bounds: IosOcrBounds
  let centerX: Double
  let centerY: Double
  let confidence: Double

  func toDictionary() -> [String: Any] {
    [
      "id": id,
      "parentId": NSNull(),
      "depth": 0,
      "className": "OcrText",
      "text": text,
      "contentDescription": text,
      "bounds": bounds.toDictionary(),
      "centerX": centerX,
      "centerY": centerY,
      "confidence": confidence,
      "clickable": true,
      "editable": false,
      "scrollable": false,
      "focused": false
    ]
  }
}

struct IosOcrRecognitionResult: Sendable {
  let nodes: [IosOcrNode]
  let truncated: Bool
  let fullText: String
  let width: Int
  let height: Int

  func toDictionary(mode: String? = nil) -> [String: Any] {
    var dict: [String: Any] = [
      "nodes": nodes.map { $0.toDictionary() },
      "nodeCount": nodes.count,
      "truncated": truncated,
      "fullText": fullText,
      "width": width,
      "height": height
    ]
    if let mode, !mode.isEmpty {
      dict["mode"] = mode
    }
    return dict
  }
}

@MainActor
private final class SmsDraftPresenter: NSObject, MFMessageComposeViewControllerDelegate {
  private static var activePresenters: [ObjectIdentifier: SmsDraftPresenter] = [:]

  private weak var presentedController: MFMessageComposeViewController?
  private var continuation: CheckedContinuation<IosSmsDraftResult, Never>?
  private let recipients: [String]

  init(recipients: [String]) {
    self.recipients = recipients
    super.init()
  }

  func present(
    on hostController: UIViewController,
    body: String
  ) async -> IosSmsDraftResult {
    await withCheckedContinuation { continuation in
      let composer = MFMessageComposeViewController()
      composer.messageComposeDelegate = self
      if !recipients.isEmpty {
        composer.recipients = recipients
      }
      composer.body = body
      self.presentedController = composer
      self.continuation = continuation
      Self.activePresenters[ObjectIdentifier(self)] = self

      hostController.present(composer, animated: true) { [weak self, weak composer] in
        guard let self else { return }
        if composer?.presentingViewController == nil {
          self.resolveOnce(
            with: IosSmsDraftResult(
              presented: false,
              status: "presentation_failed",
              method: "composer",
              recipients: self.recipients
            )
          )
        }
      }

      // Guard against UIKit silently ignoring present() without calling completion during modal transitions.
      Task { @MainActor [weak self, weak composer] in
        try? await Task.sleep(nanoseconds: 1_200_000_000)
        guard let self, self.continuation != nil else { return }
        if composer?.presentingViewController == nil {
          self.resolveOnce(
            with: IosSmsDraftResult(
              presented: false,
              status: "presentation_failed",
              method: "composer",
              recipients: self.recipients
            )
          )
        }
      }
    }
  }

  nonisolated func messageComposeViewController(
    _ controller: MFMessageComposeViewController,
    didFinishWith result: MessageComposeResult
  ) {
    let status: String
    switch result {
    case .sent:
      status = "sent"
    case .cancelled:
      status = "cancelled"
    case .failed:
      status = "failed"
    @unknown default:
      status = "failed"
    }
    Task { @MainActor [weak self] in
      self?.complete(status: status)
    }
  }

  private func complete(status: String) {
    let outcome = IosSmsDraftResult(
      presented: true,
      status: status,
      method: "composer",
      recipients: recipients
    )
    if let controller = presentedController {
      controller.dismiss(animated: true) { [weak self] in
        self?.resolveOnce(with: outcome)
      }
    } else {
      resolveOnce(with: outcome)
    }
  }

  private func resolveOnce(with result: IosSmsDraftResult) {
    Self.activePresenters.removeValue(forKey: ObjectIdentifier(self))
    let pending = continuation
    continuation = nil
    pending?.resume(returning: result)
  }
}

private final class SharedEventStoreBox: @unchecked Sendable {
  let store = EKEventStore()
}

enum IosSystemTools {
  private static let workQueue = DispatchQueue(
    label: "com.glimmer.phoneControl.iosSystemTools",
    qos: .userInitiated,
    attributes: .concurrent
  )
  private static let eventKitQueue = DispatchQueue(
    label: "com.glimmer.phoneControl.iosEventKit",
    qos: .userInitiated
  )
  private static let sharedEventStoreBox = SharedEventStoreBox()

  private static func runOnEventKitQueue<T: Sendable>(
    _ work: @escaping @Sendable () throws -> T
  ) async throws -> T {
    try await withCheckedThrowingContinuation { continuation in
      eventKitQueue.async {
        do {
          continuation.resume(returning: try work())
        } catch {
          continuation.resume(throwing: error)
        }
      }
    }
  }

  // MARK: - Reminders

  static func listReminders(
    includeCompleted: Bool,
    listName: String?,
    limit: Int
  ) async throws -> IosReminderListResult {
    try await ensureRemindersAccess()
    let safeLimit = min(max(limit, 1), 200)
    let trimmedList = listName?.trimmingCharacters(in: .whitespacesAndNewlines)
    return try await fetchRemindersAsync(
      includeCompleted: includeCompleted,
      listName: (trimmedList?.isEmpty == false) ? trimmedList : nil,
      limit: safeLimit
    )
  }

  static func createReminder(
    title: String,
    notes: String?,
    dueIso: String?,
    listName: String?,
    priority: Int?
  ) async throws -> IosReminderItem {
    let trimmedTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmedTitle.isEmpty else {
      throw IosSystemToolError.invalidArgument("请提供提醒事项的标题。")
    }
    let dueDate: Date?
    if let rawDue = dueIso?.trimmingCharacters(in: .whitespacesAndNewlines), !rawDue.isEmpty {
      guard let parsed = parseIsoDate(rawDue) else {
        throw IosSystemToolError.invalidArgument("提醒截止时间格式无效，请使用 ISO 8601 格式（例如 2026-05-01T09:00:00+08:00）。")
      }
      dueDate = parsed
    } else {
      dueDate = nil
    }

    try await ensureRemindersAccess()
    let safePriority = priority.map { min(max($0, 0), 9) } ?? 0
    let trimmedNotes = notes?.trimmingCharacters(in: .whitespacesAndNewlines)
    let trimmedList = listName?.trimmingCharacters(in: .whitespacesAndNewlines)

    return try await runOnEventKitQueue {
      let store = sharedEventStoreBox.store
      let targetCalendar: EKCalendar?
      if let trimmedList, !trimmedList.isEmpty {
        targetCalendar = findMatchingCalendar(
          in: store.calendars(for: .reminder),
          named: trimmedList
        )
      } else {
        targetCalendar = store.defaultCalendarForNewReminders() ??
          store.calendars(for: .reminder).first(where: { $0.allowsContentModifications })
      }
      guard let calendar = targetCalendar else {
        throw IosSystemToolError.unavailable("未找到可写入的提醒事项列表，请先在系统“提醒事项”中确认已启用列表。")
      }

      let reminder = EKReminder(eventStore: store)
      reminder.title = trimmedTitle
      reminder.calendar = calendar
      reminder.priority = safePriority
      if let trimmedNotes, !trimmedNotes.isEmpty {
        reminder.notes = trimmedNotes
      }
      if let dueDate {
        reminder.dueDateComponents = Calendar.current.dateComponents(
          [.year, .month, .day, .hour, .minute, .second],
          from: dueDate
        )
      }
      do {
        try store.save(reminder, commit: true)
      } catch {
        throw IosSystemToolError.executionFailed("保存提醒事项失败：\(error.localizedDescription)")
      }
      return makeReminderItem(from: reminder)
    }
  }

  static func completeReminder(
    reminderId: String?,
    title: String?
  ) async throws -> IosReminderItem {
    let trimmedId = reminderId?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let trimmedTitle = title?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    guard !trimmedId.isEmpty || !trimmedTitle.isEmpty else {
      throw IosSystemToolError.invalidArgument("请提供要完成的提醒事项 reminderId 或 title。")
    }

    try await ensureRemindersAccess()

    let resolvedId: String
    if !trimmedId.isEmpty {
      if let directId = await findReminderIdDirectly(trimmedId) {
        resolvedId = directId
      } else if let scannedId = await scanReminderId(reminderId: trimmedId, title: trimmedTitle) {
        resolvedId = scannedId
      } else {
        throw IosSystemToolError.notFound("未找到编号为「\(trimmedId)」的提醒事项。")
      }
    } else if let scannedId = await scanReminderId(reminderId: nil, title: trimmedTitle) {
      resolvedId = scannedId
    } else {
      throw IosSystemToolError.notFound("未找到标题匹配「\(trimmedTitle)」的未完成提醒事项。")
    }

    return try await runOnEventKitQueue {
      let store = sharedEventStoreBox.store
      guard let reminder = store.calendarItem(withIdentifier: resolvedId) as? EKReminder else {
        throw IosSystemToolError.notFound("提醒事项已不存在或无法读取。")
      }
      reminder.isCompleted = true
      reminder.completionDate = Date()
      do {
        try store.save(reminder, commit: true)
      } catch {
        throw IosSystemToolError.executionFailed("更新提醒事项完成状态失败：\(error.localizedDescription)")
      }
      return makeReminderItem(from: reminder)
    }
  }

  // MARK: - Calendar

  static func listCalendarEvents(
    startIso: String?,
    endIso: String?,
    limit: Int
  ) async throws -> IosCalendarEventListResult {
    let now = Date()
    let startDate: Date
    if let rawStart = startIso?.trimmingCharacters(in: .whitespacesAndNewlines), !rawStart.isEmpty {
      guard let parsed = parseIsoDate(rawStart) else {
        throw IosSystemToolError.invalidArgument("日程开始时间格式无效，请使用 ISO 8601 格式。")
      }
      startDate = parsed
    } else {
      startDate = now
    }

    let endDate: Date
    if let rawEnd = endIso?.trimmingCharacters(in: .whitespacesAndNewlines), !rawEnd.isEmpty {
      guard let parsed = parseIsoDate(rawEnd) else {
        throw IosSystemToolError.invalidArgument("日程结束时间格式无效，请使用 ISO 8601 格式。")
      }
      endDate = parsed
    } else {
      endDate = Calendar.current.date(byAdding: .day, value: 7, to: startDate) ??
        startDate.addingTimeInterval(7 * 24 * 3600)
    }

    guard endDate > startDate else {
      throw IosSystemToolError.invalidArgument("日程结束时间必须晚于开始时间。")
    }

    try await ensureEventsAccess()
    let safeLimit = min(max(limit, 1), 200)

    return try await runOnEventKitQueue {
      let store = sharedEventStoreBox.store
      let predicate = store.predicateForEvents(withStart: startDate, end: endDate, calendars: nil)
      let events = store.events(matching: predicate)
        .sorted { lhs, rhs in lhs.startDate < rhs.startDate }
        .prefix(safeLimit)
        .map { makeCalendarEventItem(from: $0) }
      return IosCalendarEventListResult(
        events: Array(events),
        startIso: formatIsoDate(startDate),
        endIso: formatIsoDate(endDate)
      )
    }
  }

  static func createCalendarEvent(
    title: String,
    startIso: String,
    endIso: String?,
    location: String?,
    notes: String?
  ) async throws -> IosCalendarEventItem {
    let trimmedTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmedTitle.isEmpty else {
      throw IosSystemToolError.invalidArgument("请提供日历日程的标题。")
    }
    guard let startDate = parseIsoDate(startIso.trimmingCharacters(in: .whitespacesAndNewlines)) else {
      throw IosSystemToolError.invalidArgument("日程开始时间格式无效，请使用 ISO 8601 格式。")
    }
    let endDate: Date
    if let rawEnd = endIso?.trimmingCharacters(in: .whitespacesAndNewlines), !rawEnd.isEmpty {
      guard let parsed = parseIsoDate(rawEnd) else {
        throw IosSystemToolError.invalidArgument("日程结束时间格式无效，请使用 ISO 8601 格式。")
      }
      endDate = parsed
    } else {
      endDate = startDate.addingTimeInterval(3600)
    }
    guard endDate > startDate else {
      throw IosSystemToolError.invalidArgument("日程结束时间必须晚于开始时间。")
    }

    try await ensureEventsAccess()
    let trimmedLocation = location?.trimmingCharacters(in: .whitespacesAndNewlines)
    let trimmedNotes = notes?.trimmingCharacters(in: .whitespacesAndNewlines)

    return try await runOnEventKitQueue {
      let store = sharedEventStoreBox.store
      let calendar = store.defaultCalendarForNewEvents ??
        store.calendars(for: .event).first(where: { $0.allowsContentModifications })
      guard let targetCalendar = calendar else {
        throw IosSystemToolError.unavailable("未找到可写入的系统日历，请先在“日历”应用中确认已启用默认日历。")
      }

      let event = EKEvent(eventStore: store)
      event.title = trimmedTitle
      event.startDate = startDate
      event.endDate = endDate
      event.calendar = targetCalendar
      if let trimmedLocation, !trimmedLocation.isEmpty {
        event.location = trimmedLocation
      }
      if let trimmedNotes, !trimmedNotes.isEmpty {
        event.notes = trimmedNotes
      }
      do {
        try store.save(event, span: .thisEvent, commit: true)
      } catch {
        throw IosSystemToolError.executionFailed("保存日历日程失败：\(error.localizedDescription)")
      }
      return makeCalendarEventItem(from: event)
    }
  }

  // MARK: - Contacts

  static func searchContacts(query: String, limit: Int) async throws -> IosContactSearchResult {
    let trimmedQuery = query.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmedQuery.isEmpty else {
      throw IosSystemToolError.invalidArgument("请提供要查询的联系人姓名、手机号或邮箱关键词。")
    }
    try await ensureContactsAccess()
    let safeLimit = min(max(limit, 1), 25)
    let needle = trimmedQuery.lowercased()
    let digitNeedle = normalizePhoneDigits(trimmedQuery)

    return try await runOnWorkQueue {
      let store = CNContactStore()
      let keys: [CNKeyDescriptor] = [
        CNContactIdentifierKey as CNKeyDescriptor,
        CNContactGivenNameKey as CNKeyDescriptor,
        CNContactFamilyNameKey as CNKeyDescriptor,
        CNContactMiddleNameKey as CNKeyDescriptor,
        CNContactNicknameKey as CNKeyDescriptor,
        CNContactOrganizationNameKey as CNKeyDescriptor,
        CNContactPhoneNumbersKey as CNKeyDescriptor,
        CNContactEmailAddressesKey as CNKeyDescriptor,
        CNContactFormatter.descriptorForRequiredKeys(for: .fullName)
      ]
      let request = CNContactFetchRequest(keysToFetch: keys)
      request.sortOrder = .userDefault

      var matches: [IosContactItem] = []
      do {
        try store.enumerateContacts(with: request) { contact, stop in
          let formattedName = CNContactFormatter.string(from: contact, style: .fullName)?
            .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
          let joinedCnName = "\(contact.familyName)\(contact.givenName)"
            .trimmingCharacters(in: .whitespacesAndNewlines)
          let joinedEnName = "\(contact.givenName) \(contact.familyName)"
            .trimmingCharacters(in: .whitespacesAndNewlines)
          let organization = contact.organizationName.trimmingCharacters(in: .whitespacesAndNewlines)
          let nickname = contact.nickname.trimmingCharacters(in: .whitespacesAndNewlines)
          let phones = contact.phoneNumbers.map { $0.value.stringValue.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
          let emails = contact.emailAddresses.map { String($0.value).trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }

          let nameHit = formattedName.lowercased().contains(needle) ||
            joinedCnName.lowercased().contains(needle) ||
            joinedEnName.lowercased().contains(needle) ||
            nickname.lowercased().contains(needle) ||
            organization.lowercased().contains(needle)
          let emailHit = emails.contains { $0.lowercased().contains(needle) }
          let phoneHit = phones.contains { phone in
            phone.lowercased().contains(needle) ||
              (!digitNeedle.isEmpty && normalizePhoneDigits(phone).contains(digitNeedle))
          }

          guard nameHit || emailHit || phoneHit else {
            return
          }

          let displayName: String
          if !formattedName.isEmpty {
            displayName = formattedName
          } else if !joinedCnName.isEmpty {
            displayName = joinedCnName
          } else if !organization.isEmpty {
            displayName = organization
          } else if let firstPhone = phones.first {
            displayName = firstPhone
          } else if let firstEmail = emails.first {
            displayName = firstEmail
          } else {
            displayName = "未命名联系人"
          }

          matches.append(
            IosContactItem(
              id: contact.identifier,
              name: displayName,
              organization: organization.isEmpty ? nil : organization,
              phones: phones,
              emails: emails
            )
          )
          if matches.count >= safeLimit {
            stop.pointee = true
          }
        }
      } catch {
        throw IosSystemToolError.executionFailed("读取通讯录失败：\(error.localizedDescription)")
      }
      return IosContactSearchResult(query: trimmedQuery, contacts: matches)
    }
  }

  // MARK: - SMS Draft

  @MainActor
  static func presentSmsDraft(
    recipients: [String],
    body: String
  ) async throws -> IosSmsDraftResult {
    let cleanRecipients = recipients
      .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
      .filter { !$0.isEmpty }

    if MFMessageComposeViewController.canSendText(),
       let host = await waitForPresenterHostReady(maxWaitMs: 1_000) {
      let presenter = SmsDraftPresenter(recipients: cleanRecipients)
      let result = await presenter.present(on: host, body: body)
      if result.presented {
        return result
      }
    }

    guard let fallbackUrl = buildSmsSchemeUrl(recipients: cleanRecipients, body: body) else {
      throw IosSystemToolError.unavailable("当前设备无法创建短信草稿。")
    }
    let opened = await UIApplication.shared.open(fallbackUrl)
    guard opened else {
      throw IosSystemToolError.unavailable("未能打开系统“信息”应用起草短信，请确认设备支持短信功能。")
    }
    return IosSmsDraftResult(
      presented: true,
      status: "opened",
      method: "url_scheme",
      recipients: cleanRecipients
    )
  }

  // MARK: - Navigation

  @MainActor
  static func openNavigation(
    destination: String,
    mode: String?,
    provider: String?
  ) async throws -> IosNavigationResult {
    let trimmedDestination = destination.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmedDestination.isEmpty else {
      throw IosSystemToolError.invalidArgument("请提供导航目的地名称或地址。")
    }

    let normalizedMode: String
    switch mode?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
    case "walking":
      normalizedMode = "walking"
    case "transit":
      normalizedMode = "transit"
    default:
      normalizedMode = "driving"
    }

    let requestedProvider = provider?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() ?? "auto"
    let amapInstalled = URL(string: "iosamap://").map { UIApplication.shared.canOpenURL($0) } ?? false

    let useAmap: Bool
    switch requestedProvider {
    case "amap":
      guard amapInstalled else {
        throw IosSystemToolError.unavailable("未检测到已安装的高德地图，可改用 Apple 地图导航。")
      }
      useAmap = true
    case "apple":
      useAmap = false
    default:
      useAmap = amapInstalled
    }

    if useAmap {
      let amapType: String
      switch normalizedMode {
      case "transit":
        amapType = "1"
      case "walking":
        amapType = "2"
      default:
        amapType = "0"
      }
      var components = URLComponents()
      components.scheme = "iosamap"
      components.host = "path"
      components.queryItems = [
        URLQueryItem(name: "sourceApplication", value: "Glimmer"),
        URLQueryItem(name: "dname", value: trimmedDestination),
        URLQueryItem(name: "dev", value: "0"),
        URLQueryItem(name: "t", value: amapType)
      ]
      if let url = components.url, await UIApplication.shared.open(url) {
        return IosNavigationResult(
          destination: trimmedDestination,
          mode: normalizedMode,
          provider: "amap",
          url: url.absoluteString
        )
      }
      if requestedProvider == "amap" {
        throw IosSystemToolError.executionFailed("拉起高德地图导航失败。")
      }
    }

    let appleDirflg: String
    switch normalizedMode {
    case "walking":
      appleDirflg = "w"
    case "transit":
      appleDirflg = "r"
    default:
      appleDirflg = "d"
    }
    var appleComponents = URLComponents()
    appleComponents.scheme = "maps"
    appleComponents.queryItems = [
      URLQueryItem(name: "daddr", value: trimmedDestination),
      URLQueryItem(name: "dirflg", value: appleDirflg)
    ]
    guard let appleUrl = appleComponents.url else {
      throw IosSystemToolError.executionFailed("无法构造 Apple 地图导航链接。")
    }
    let opened = await UIApplication.shared.open(appleUrl)
    guard opened else {
      throw IosSystemToolError.executionFailed("无法打开 Apple 地图应用。")
    }
    return IosNavigationResult(
      destination: trimmedDestination,
      mode: normalizedMode,
      provider: "apple",
      url: appleUrl.absoluteString
    )
  }

  // MARK: - Vision OCR

  static func ocrImage(base64: String?, filePath: String?) async throws -> IosOcrRecognitionResult {
    let imageData: Data
    if let rawBase64 = base64?.trimmingCharacters(in: .whitespacesAndNewlines), !rawBase64.isEmpty {
      let cleaned = stripDataUrlPrefix(rawBase64)
      guard let decoded = Data(base64Encoded: cleaned, options: .ignoreUnknownCharacters), !decoded.isEmpty else {
        throw IosSystemToolError.invalidArgument("提供的 base64 图片数据无法解码。")
      }
      imageData = decoded
    } else if let rawPath = filePath?.trimmingCharacters(in: .whitespacesAndNewlines), !rawPath.isEmpty {
      let url = rawPath.hasPrefix("file://") ? (URL(string: rawPath) ?? URL(fileURLWithPath: rawPath)) : URL(fileURLWithPath: rawPath)
      guard FileManager.default.fileExists(atPath: url.path) else {
        throw IosSystemToolError.notFound("未找到待识别图片文件：\(rawPath)")
      }
      do {
        imageData = try Data(contentsOf: url)
      } catch {
        throw IosSystemToolError.executionFailed("读取图片文件失败：\(error.localizedDescription)")
      }
    } else {
      throw IosSystemToolError.invalidArgument("请提供 base64 或 filePath 图片参数进行文字识别。")
    }

    return try await recognizeText(
      imageData: imageData,
      screenWidthPt: nil,
      screenHeightPt: nil,
      maxNodes: 400
    )
  }

  static func recognizeText(
    imageData: Data,
    screenWidthPt: Double?,
    screenHeightPt: Double?,
    maxNodes: Int = 220
  ) async throws -> IosOcrRecognitionResult {
    let safeMaxNodes = min(max(maxNodes, 1), 2000)
    return try await runOnWorkQueue {
      guard let image = UIImage(data: imageData) else {
        throw IosSystemToolError.invalidArgument("无法解析待识别的图像数据。")
      }
      let cgImage: CGImage
      if let directCg = image.cgImage {
        cgImage = directCg
      } else {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1.0
        let renderer = UIGraphicsImageRenderer(size: image.size, format: format)
        let rendered = renderer.image { _ in
          image.draw(in: CGRect(origin: .zero, size: image.size))
        }
        guard let fallbackCg = rendered.cgImage else {
          throw IosSystemToolError.executionFailed("无法转换图像进行 OCR 识别。")
        }
        cgImage = fallbackCg
      }

      let pixelWidth = Double(cgImage.width)
      let pixelHeight = Double(cgImage.height)
      guard pixelWidth > 0, pixelHeight > 0 else {
        throw IosSystemToolError.invalidArgument("图像尺寸为空。")
      }

      let coordWidth: Double
      let coordHeight: Double
      if let screenW = screenWidthPt, let screenH = screenHeightPt,
         screenW.isFinite, screenH.isFinite, screenW > 0, screenH > 0 {
        let imageIsLandscape = pixelWidth > pixelHeight
        let screenIsLandscape = screenW > screenH
        if imageIsLandscape != screenIsLandscape {
          coordWidth = screenH
          coordHeight = screenW
        } else {
          coordWidth = screenW
          coordHeight = screenH
        }
      } else {
        coordWidth = pixelWidth
        coordHeight = pixelHeight
      }

      let request = VNRecognizeTextRequest()
      request.recognitionLevel = .accurate
      request.recognitionLanguages = ["zh-Hans", "zh-Hant", "en-US"]
      request.usesLanguageCorrection = true

      let orientation = cgImagePropertyOrientation(from: image.imageOrientation)
      let handler = VNImageRequestHandler(cgImage: cgImage, orientation: orientation, options: [:])
      do {
        try handler.perform([request])
      } catch {
        throw IosSystemToolError.executionFailed("Vision OCR 识别失败：\(error.localizedDescription)")
      }

      let observations = request.results ?? []
      struct RawBox {
        let text: String
        let x: Double
        let y: Double
        let width: Double
        let height: Double
        let centerX: Double
        let centerY: Double
        let confidence: Double
      }

      var rawBoxes: [RawBox] = []
      rawBoxes.reserveCapacity(observations.count)
      for observation in observations {
        guard let topCandidate = observation.topCandidates(1).first else {
          continue
        }
        let text = topCandidate.string.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else {
          continue
        }
        let box = observation.boundingBox
        let x = clamp(Double(box.origin.x) * coordWidth, min: 0, max: coordWidth)
        let y = clamp(Double(1.0 - box.origin.y - box.size.height) * coordHeight, min: 0, max: coordHeight)
        let width = clamp(Double(box.size.width) * coordWidth, min: 0, max: coordWidth - x)
        let height = clamp(Double(box.size.height) * coordHeight, min: 0, max: coordHeight - y)
        rawBoxes.append(
          RawBox(
            text: text,
            x: round1(x),
            y: round1(y),
            width: round1(width),
            height: round1(height),
            centerX: round1(x + width / 2.0),
            centerY: round1(y + height / 2.0),
            confidence: round2(Double(topCandidate.confidence))
          )
        )
      }

      // Group boxes into visual lines (strict weak ordering on y, then x within each row).
      let sortedByY = rawBoxes.sorted { lhs, rhs in
        if lhs.centerY != rhs.centerY {
          return lhs.centerY < rhs.centerY
        }
        return lhs.x < rhs.x
      }

      var rows: [[RawBox]] = []
      for item in sortedByY {
        if var lastRow = rows.last, let anchor = lastRow.first {
          let tolerance = max(12.0, min(anchor.height, item.height) * 0.6)
          if abs(item.centerY - anchor.centerY) <= tolerance {
            lastRow.append(item)
            rows[rows.count - 1] = lastRow
            continue
          }
        }
        rows.append([item])
      }

      var orderedBoxes: [RawBox] = []
      orderedBoxes.reserveCapacity(sortedByY.count)
      var lineTexts: [String] = []
      lineTexts.reserveCapacity(rows.count)
      for row in rows {
        let sortedRow = row.sorted { $0.x < $1.x }
        orderedBoxes.append(contentsOf: sortedRow)
        lineTexts.append(sortedRow.map { $0.text }.joined(separator: " "))
      }

      let truncated = orderedBoxes.count > safeMaxNodes
      let limitedBoxes = Array(orderedBoxes.prefix(safeMaxNodes))
      let nodes = limitedBoxes.enumerated().map { index, box in
        IosOcrNode(
          id: "ocr_\(index + 1)",
          text: box.text,
          bounds: IosOcrBounds(x: box.x, y: box.y, width: box.width, height: box.height),
          centerX: box.centerX,
          centerY: box.centerY,
          confidence: box.confidence
        )
      }

      return IosOcrRecognitionResult(
        nodes: nodes,
        truncated: truncated,
        fullText: lineTexts.joined(separator: "\n"),
        width: max(1, Int(coordWidth.rounded())),
        height: max(1, Int(coordHeight.rounded()))
      )
    }
  }

  @MainActor
  static func currentScreenLogicalSize() -> (width: Double, height: Double) {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    if let scene = scenes.first(where: { $0.activationState == .foregroundActive }) ?? scenes.first {
      let bounds = scene.screen.bounds
      return (Double(bounds.width), Double(bounds.height))
    }
    return (393.0, 852.0)
  }

  // MARK: - Private Helpers

  private static func ensureRemindersAccess() async throws {
    let status = EKEventStore.authorizationStatus(for: .reminder)
    if status == .fullAccess {
      return
    }
    if status == .denied || status == .restricted {
      throw IosSystemToolError.permissionDenied("未获得提醒事项权限，请在系统“设置 → 微光 → 提醒事项”中允许完全访问。")
    }
    let authStore = sharedEventStoreBox.store
    let granted: Bool
    do {
      granted = try await authStore.requestFullAccessToReminders()
    } catch {
      throw IosSystemToolError.permissionDenied("请求提醒事项权限失败：\(error.localizedDescription)")
    }
    guard granted else {
      throw IosSystemToolError.permissionDenied("未授予提醒事项完全访问权限，无法读取或修改提醒事项。")
    }
    await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
      eventKitQueue.async {
        sharedEventStoreBox.store.reset()
        continuation.resume()
      }
    }
  }

  private static func ensureEventsAccess() async throws {
    let status = EKEventStore.authorizationStatus(for: .event)
    if status == .fullAccess {
      return
    }
    if status == .denied || status == .restricted {
      throw IosSystemToolError.permissionDenied("未获得日历权限，请在系统“设置 → 微光 → 日历”中允许完全访问。")
    }
    let authStore = sharedEventStoreBox.store
    let granted: Bool
    do {
      granted = try await authStore.requestFullAccessToEvents()
    } catch {
      throw IosSystemToolError.permissionDenied("请求日历权限失败：\(error.localizedDescription)")
    }
    guard granted else {
      throw IosSystemToolError.permissionDenied("未授予日历完全访问权限，无法读取或创建日程。")
    }
    await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
      eventKitQueue.async {
        sharedEventStoreBox.store.reset()
        continuation.resume()
      }
    }
  }

  private static func ensureContactsAccess() async throws {
    let status = CNContactStore.authorizationStatus(for: .contacts)
    if status == .authorized || status == .limited {
      return
    }
    if status == .denied || status == .restricted {
      throw IosSystemToolError.permissionDenied("未获得通讯录权限，请在系统“设置 → 微光 → 通讯录”中允许访问。")
    }
    let authStore = CNContactStore()
    let granted: Bool
    do {
      granted = try await authStore.requestAccess(for: .contacts)
    } catch {
      throw IosSystemToolError.permissionDenied("请求通讯录权限失败：\(error.localizedDescription)")
    }
    guard granted else {
      throw IosSystemToolError.permissionDenied("未授予通讯录访问权限，无法查询联系人。")
    }
  }

  private static func fetchRemindersAsync(
    includeCompleted: Bool,
    listName: String?,
    limit: Int
  ) async throws -> IosReminderListResult {
    try await withCheckedThrowingContinuation { continuation in
      eventKitQueue.async {
        let store = sharedEventStoreBox.store
        let allCalendars = store.calendars(for: .reminder)
        let availableLists = allCalendars.map { $0.title }
        let targetCalendars: [EKCalendar]?
        if let listName {
          if let matched = findMatchingCalendar(in: allCalendars, named: listName) {
            targetCalendars = [matched]
          } else {
            continuation.resume(
              returning: IosReminderListResult(
                reminders: [],
                totalCount: 0,
                availableLists: availableLists
              )
            )
            return
          }
        } else {
          targetCalendars = nil
        }

        let predicate: NSPredicate
        if includeCompleted {
          predicate = store.predicateForReminders(in: targetCalendars)
        } else {
          predicate = store.predicateForIncompleteReminders(
            withDueDateStarting: nil,
            ending: nil,
            calendars: targetCalendars
          )
        }

        store.fetchReminders(matching: predicate) { ekReminders in
          let raw = ekReminders ?? []
          let sorted = raw.sorted { lhs, rhs in
            if lhs.isCompleted != rhs.isCompleted {
              return !lhs.isCompleted
            }
            let lhsDue = lhs.dueDateComponents.flatMap { Calendar.current.date(from: $0) }
            let rhsDue = rhs.dueDateComponents.flatMap { Calendar.current.date(from: $0) }
            switch (lhsDue, rhsDue) {
            case (let l?, let r?) where l != r:
              return l < r
            case (_?, nil):
              return true
            case (nil, _?):
              return false
            default:
              return (lhs.title ?? "") < (rhs.title ?? "")
            }
          }
          let items = sorted.prefix(limit).map { makeReminderItem(from: $0) }
          continuation.resume(
            returning: IosReminderListResult(
              reminders: Array(items),
              totalCount: raw.count,
              availableLists: availableLists
            )
          )
        }
      }
    }
  }

  private static func findReminderIdDirectly(_ identifier: String) async -> String? {
    await withCheckedContinuation { continuation in
      eventKitQueue.async {
        let store = sharedEventStoreBox.store
        if let reminder = store.calendarItem(withIdentifier: identifier) as? EKReminder {
          continuation.resume(returning: reminder.calendarItemIdentifier)
        } else {
          continuation.resume(returning: nil)
        }
      }
    }
  }

  private static func scanReminderId(reminderId: String?, title: String) async -> String? {
    await withCheckedContinuation { continuation in
      eventKitQueue.async {
        let store = sharedEventStoreBox.store
        let predicate = store.predicateForReminders(in: nil)
        store.fetchReminders(matching: predicate) { ekReminders in
          let list = ekReminders ?? []
          if let reminderId, !reminderId.isEmpty {
            if let match = list.first(where: {
              $0.calendarItemIdentifier == reminderId ||
                $0.calendarItemExternalIdentifier == reminderId
            }) {
              continuation.resume(returning: match.calendarItemIdentifier)
              return
            }
          }
          let needle = title.lowercased()
          if !needle.isEmpty {
            let incomplete = list.filter { !$0.isCompleted }
            if let exact = incomplete.first(where: { ($0.title ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == needle }) {
              continuation.resume(returning: exact.calendarItemIdentifier)
              return
            }
            if let partial = incomplete.first(where: { ($0.title ?? "").lowercased().contains(needle) }) {
              continuation.resume(returning: partial.calendarItemIdentifier)
              return
            }
          }
          continuation.resume(returning: nil)
        }
      }
    }
  }

  private static func findMatchingCalendar(in calendars: [EKCalendar], named name: String) -> EKCalendar? {
    let needle = name.lowercased()
    if let exact = calendars.first(where: { $0.title.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == needle }) {
      return exact
    }
    return calendars.first(where: { $0.title.lowercased().contains(needle) })
  }

  private static func makeReminderItem(from reminder: EKReminder) -> IosReminderItem {
    let dueIso = reminder.dueDateComponents
      .flatMap { Calendar.current.date(from: $0) }
      .map { formatIsoDate($0) }
    return IosReminderItem(
      id: reminder.calendarItemIdentifier,
      title: reminder.title ?? "",
      notes: reminder.notes,
      completed: reminder.isCompleted,
      priority: reminder.priority,
      dueIso: dueIso,
      listName: reminder.calendar?.title
    )
  }

  private static func makeCalendarEventItem(from event: EKEvent) -> IosCalendarEventItem {
    IosCalendarEventItem(
      id: event.eventIdentifier ?? "",
      title: event.title ?? "",
      startIso: formatIsoDate(event.startDate),
      endIso: formatIsoDate(event.endDate),
      isAllDay: event.isAllDay,
      location: event.location,
      notes: event.notes,
      calendarName: event.calendar?.title
    )
  }

  private static func parseIsoDate(_ raw: String) -> Date? {
    let withFractional = ISO8601DateFormatter()
    withFractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if let date = withFractional.date(from: raw) {
      return date
    }

    let standard = ISO8601DateFormatter()
    standard.formatOptions = [.withInternetDateTime]
    if let date = standard.date(from: raw) {
      return date
    }

    let fallbackFormats = [
      "yyyy-MM-dd'T'HH:mm:ss",
      "yyyy-MM-dd HH:mm:ss",
      "yyyy-MM-dd HH:mm",
      "yyyy-MM-dd"
    ]
    for pattern in fallbackFormats {
      let formatter = DateFormatter()
      formatter.locale = Locale(identifier: "en_US_POSIX")
      formatter.timeZone = TimeZone.current
      formatter.dateFormat = pattern
      if let date = formatter.date(from: raw) {
        return date
      }
    }
    return nil
  }

  private static func formatIsoDate(_ date: Date) -> String {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime]
    return formatter.string(from: date)
  }

  private static func normalizePhoneDigits(_ raw: String) -> String {
    String(raw.unicodeScalars.filter { CharacterSet.decimalDigits.contains($0) })
  }

  @MainActor
  private static func topMostViewController() -> UIViewController? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let activeScene = scenes.first(where: { $0.activationState == .foregroundActive }) ?? scenes.first
    let keyWindow = activeScene?.windows.first(where: { $0.isKeyWindow }) ?? activeScene?.windows.first
    var top = keyWindow?.rootViewController
    while let presented = top?.presentedViewController {
      if presented.isBeingDismissed {
        break
      }
      top = presented
    }
    while let current = top, current.isBeingDismissed, let parent = current.presentingViewController {
      top = parent
    }
    return top
  }

  @MainActor
  private static func waitForPresenterHostReady(maxWaitMs: Int = 1_000) async -> UIViewController? {
    let deadline = CFAbsoluteTimeGetCurrent() + Double(max(0, maxWaitMs)) / 1_000.0
    while true {
      let host = topMostViewController()
      let isTransitioning =
        host == nil ||
        host?.isBeingDismissed == true ||
        host?.isBeingPresented == true ||
        host?.transitionCoordinator != nil ||
        host?.presentedViewController?.isBeingDismissed == true
      if !isTransitioning {
        return host
      }
      if CFAbsoluteTimeGetCurrent() >= deadline {
        return host
      }
      try? await Task.sleep(nanoseconds: 50_000_000)
    }
  }

  private static func buildSmsSchemeUrl(recipients: [String], body: String) -> URL? {
    var components = URLComponents()
    components.scheme = "sms"
    if recipients.count == 1, let single = recipients.first {
      components.path = single
      if !body.isEmpty {
        components.queryItems = [URLQueryItem(name: "body", value: body)]
      }
    } else if recipients.count > 1 {
      components.path = "/open"
      var items = [URLQueryItem(name: "addresses", value: recipients.joined(separator: ","))]
      if !body.isEmpty {
        items.append(URLQueryItem(name: "body", value: body))
      }
      components.queryItems = items
    } else if !body.isEmpty {
      components.queryItems = [URLQueryItem(name: "body", value: body)]
    }
    return components.url
  }

  private static func stripDataUrlPrefix(_ raw: String) -> String {
    if raw.hasPrefix("data:"), let commaIndex = raw.firstIndex(of: ",") {
      return String(raw[raw.index(after: commaIndex)...])
    }
    return raw
  }

  private static func cgImagePropertyOrientation(
    from orientation: UIImage.Orientation
  ) -> CGImagePropertyOrientation {
    switch orientation {
    case .up: return .up
    case .down: return .down
    case .left: return .left
    case .right: return .right
    case .upMirrored: return .upMirrored
    case .downMirrored: return .downMirrored
    case .leftMirrored: return .leftMirrored
    case .rightMirrored: return .rightMirrored
    @unknown default: return .up
    }
  }

  private static func clamp(_ value: Double, min minVal: Double, max maxVal: Double) -> Double {
    Swift.max(minVal, Swift.min(maxVal, value))
  }

  private static func round1(_ value: Double) -> Double {
    (value * 10.0).rounded() / 10.0
  }

  private static func round2(_ value: Double) -> Double {
    (value * 100.0).rounded() / 100.0
  }

  private static func runOnWorkQueue<T: Sendable>(
    _ work: @escaping @Sendable () throws -> T
  ) async throws -> T {
    try await withCheckedThrowingContinuation { continuation in
      workQueue.async {
        do {
          continuation.resume(returning: try work())
        } catch {
          continuation.resume(throwing: error)
        }
      }
    }
  }
}
