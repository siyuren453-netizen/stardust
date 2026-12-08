import AppIntents
import Foundation

enum GlimmerAssistantHandoff {
  static let promptDefaultsKey = "glimmer.phoneControl.pendingAssistantPrompt"
  static let updatedAtDefaultsKey = "glimmer.phoneControl.pendingAssistantUpdatedAt"

  static func storePrompt(_ rawPrompt: String?) {
    let trimmed = rawPrompt?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let defaults = UserDefaults.standard
    if trimmed.isEmpty {
      defaults.removeObject(forKey: promptDefaultsKey)
    } else {
      defaults.set(trimmed, forKey: promptDefaultsKey)
    }
    defaults.set(Date().timeIntervalSince1970, forKey: updatedAtDefaultsKey)
  }

  static func consumePrompt() -> String? {
    let defaults = UserDefaults.standard
    let value = defaults.string(forKey: promptDefaultsKey)
    defaults.removeObject(forKey: promptDefaultsKey)
    return value
  }
}

public struct OpenGlimmerLocalAssistantIntent: AppIntent {
  public static let title: LocalizedStringResource = "打开微光本地助手"
  public static let description = IntentDescription("启动微光，并把可选指令交给本机助手继续处理。")
  public static let openAppWhenRun: Bool = true

  @Parameter(title: "指令内容")
  public var prompt: String?

  public static var parameterSummary: some ParameterSummary {
    Summary("让微光本地助手处理 \(\.$prompt)")
  }

  public init() {}

  public init(prompt: String?) {
    self.prompt = prompt
  }

  public func perform() async throws -> some IntentResult & ProvidesDialog {
    GlimmerAssistantHandoff.storePrompt(prompt)
    return .result(dialog: IntentDialog("已打开微光本地助手"))
  }
}

public struct GlimmerPhoneControlAppIntentsPackage: AppIntentsPackage {}

public struct GlimmerAppShortcutsProvider: AppShortcutsProvider {
  public static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: OpenGlimmerLocalAssistantIntent(),
      phrases: [
        "打开\(.applicationName)本地助手",
        "用\(.applicationName)处理手机任务",
        "Open \(.applicationName) assistant"
      ],
      shortTitle: "微光本地助手",
      systemImageName: "sparkles"
    )
  }
}
