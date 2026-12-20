import ExpoModulesCore
import UIKit

private final class WorkspaceTabBar: UITabBar {
  var onContentLayout: ((CGRect) -> Void)?

  override func layoutSubviews() {
    super.layoutSubviews()
    // iOS 26.6 doesn't copy item identifiers onto its tab buttons; the bar holds no other controls.
    let identified = tabButtons(in: self) { $0.accessibilityIdentifier?.hasPrefix("workspace-tab-") == true }
    let candidates = identified.isEmpty ? tabButtons(in: self) { _ in true } : identified
    // Pressing a tab adds a magnified copy of the row for the glass lens, without identifiers.
    // Sizing compose from it leaves compose enlarged until the bar lays out again.
    // The copy is many points larger; the tolerance only absorbs conversion rounding.
    let buttons = candidates.filter {
      let size = convert($0.bounds, from: $0).size
      return abs(size.width - $0.bounds.width) < 1 && abs(size.height - $0.bounds.height) < 1
    }
    let row = buttons.reduce(CGRect.null) { $0.union(convert($1.bounds, from: $1)) }
    if !row.isNull { onContentLayout?(row) }
  }

  override func safeAreaInsetsDidChange() {
    super.safeAreaInsetsDidChange()
    invalidateIntrinsicContentSize()
  }

  private func tabButtons(in view: UIView, matching match: (UIView) -> Bool) -> [UIView] {
    view.subviews.filter { !$0.isHidden }.flatMap { subview in
      if subview is UIControl, match(subview) { return [subview] }
      return tabButtons(in: subview, matching: match)
    }
  }
}

final class T3SidebarTabBarView: ExpoView, UITabBarDelegate {
  let onSelectionChange = EventDispatcher()
  let onCompose = EventDispatcher()
  private let tabBar = WorkspaceTabBar()
  private let composeButton = UIButton(type: .system)
  private lazy var tabBarTrailing = tabBar.trailingAnchor.constraint(equalTo: trailingAnchor)
  private var itemsByTab: [String: UITabBarItem] = [:]
  var badges: [String: Int] = [:] {
    didSet {
      for (tab, item) in itemsByTab {
        let count = badges[tab] ?? 0
        item.badgeValue = count > 0 ? String(count) : nil
      }
    }
  }
  var tabs = ["threads", "assistants", "aiGuard", "usage", "settings"] {
    didSet { if tabs != oldValue { updateItems() } }
  }
  var selectedTab = "threads" { didSet { updateSelection() } }
  var selectedColor: UIColor = .systemBlue { didSet { applyAppearance() } }
  var unselectedColor: UIColor? { didSet { applyAppearance() } }
  var selectionBackgroundColor: UIColor? { didSet { applyAppearance() } }
  var compact = false {
    didSet {
      tabBarTrailing.constant = showsCompose ? (compact ? -64 : -76) : 0
      tabBar.setNeedsLayout()
    }
  }
  var showsCompose = false {
    didSet {
      composeButton.isHidden = !showsCompose
      tabBarTrailing.constant = showsCompose ? (compact ? -64 : -76) : 0
      setNeedsLayout()
      // JS moves this view's edge by the same amount, so the bar keeps its frame and won't lay
      // itself out; compose is placed only from that layout.
      tabBar.setNeedsLayout()
    }
  }
  var appearance = "light" {
    didSet { applyAppearance() }
  }

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    tabBar.itemPositioning = .fill
    // iPad's regular bar uses a compressed inline row even with fill positioning.
    // This floating sidebar control needs the same full-size items as a phone bar.
    if #available(iOS 17.0, *) {
      tabBar.traitOverrides.horizontalSizeClass = .compact
    }
    tabBar.delegate = self
    tabBar.translatesAutoresizingMaskIntoConstraints = false
    addSubview(tabBar)
    NSLayoutConstraint.activate([
      tabBar.leadingAnchor.constraint(equalTo: leadingAnchor),
      tabBarTrailing,
      tabBar.bottomAnchor.constraint(equalTo: bottomAnchor),
    ])
    // UIKit's floating row changes with window geometry. Follow its laid-out items
    // instead of estimating their position from a second set of safe-area updates.
    tabBar.onContentLayout = { [weak self] frame in self?.layoutCompose(alongside: frame) }
    composeButton.accessibilityLabel = "New chat"
    composeButton.addAction(UIAction { [weak self] _ in self?.onCompose() }, for: .touchUpInside)
    composeButton.isHidden = true
    addSubview(composeButton)
    configureCompose()
    prepareItems()
    updateItems()
    applyAppearance()
  }

  private func configureCompose() {
    let isDark = appearance == "dark"
    var configuration = UIButton.Configuration.filled()
    configuration.cornerStyle = .capsule
    configuration.baseBackgroundColor =
      isDark
      ? UIColor(red: 59 / 255, green: 158 / 255, blue: 255 / 255, alpha: 1)
      : UIColor(red: 0 / 255, green: 113 / 255, blue: 227 / 255, alpha: 1)
    configuration.baseForegroundColor =
      isDark
      ? UIColor(red: 8 / 255, green: 17 / 255, blue: 31 / 255, alpha: 1)
      : .white
    configuration.image = tabIcon(UIImage(systemName: "plus"))
    composeButton.configuration = configuration
  }

  private func applyAppearance() {
    let isDark = appearance == "dark"
    overrideUserInterfaceStyle = isDark ? .dark : .light
    tabBar.tintColor = selectedColor
    if !isDark {
      tabBar.unselectedItemTintColor = unselectedColor
      let lightAppearance = UITabBarAppearance()
      lightAppearance.configureWithDefaultBackground()
      if let selectionBackgroundColor {
        lightAppearance.selectionIndicatorTintColor = selectionBackgroundColor
      }
      tabBar.standardAppearance = lightAppearance
      tabBar.scrollEdgeAppearance = lightAppearance
      configureCompose()
      return
    }

    let resolvedUnselected =
      unselectedColor ?? UIColor(red: 160 / 255, green: 167 / 255, blue: 180 / 255, alpha: 0.72)
    let resolvedSelectionBg =
      selectionBackgroundColor
      ?? UIColor(red: 59 / 255, green: 158 / 255, blue: 255 / 255, alpha: 0.18)
    tabBar.unselectedItemTintColor = resolvedUnselected

    let darkAppearance = UITabBarAppearance()
    darkAppearance.configureWithDefaultBackground()
    darkAppearance.backgroundColor = UIColor(
      red: 24 / 255,
      green: 26 / 255,
      blue: 33 / 255,
      alpha: 0.78
    )
    darkAppearance.selectionIndicatorTintColor = resolvedSelectionBg
    for itemAppearance in [
      darkAppearance.stackedLayoutAppearance,
      darkAppearance.inlineLayoutAppearance,
      darkAppearance.compactInlineLayoutAppearance,
    ] {
      itemAppearance.normal.iconColor = resolvedUnselected
      itemAppearance.selected.iconColor = selectedColor
    }
    tabBar.standardAppearance = darkAppearance
    tabBar.scrollEdgeAppearance = darkAppearance
    configureCompose()
  }

  private func prepareItems() {
    let iconBundle = Bundle(for: Self.self).url(forResource: "T3NativeControlIcons", withExtension: "bundle").flatMap(Bundle.init(url:))
    let pullRequestIcon = UIImage(named: "pull-request", in: iconBundle, compatibleWith: nil)?.withRenderingMode(.alwaysTemplate)
    let labels = [
      "threads": "Chats", "assistants": "助手", "aiGuard": "守卫", "fileTransfer": "Transfer", "mail": "邮箱", "pullRequests": "PRs",
      "issues": "Issues", "workflows": "Workflows", "usage": "Usage", "settings": "Settings",
    ]
    let issueIcon = UIImage(named: "issue", in: iconBundle, compatibleWith: nil)?.withRenderingMode(.alwaysTemplate)
    let symbols = [
      "threads": "text.bubble", "assistants": "sparkles", "aiGuard": "checkmark.shield", "fileTransfer": "arrow.left.arrow.right",
      "workflows": "point.3.connected.trianglepath.dotted", "usage": "chart.bar.xaxis", "mail": "envelope",
      "settings": "gearshape",
    ]
    for (tab, label) in labels {
      let icon = tab == "pullRequests" ? pullRequestIcon : tab == "issues" ? issueIcon : UIImage(systemName: symbols[tab] ?? "circle")
      let item = UITabBarItem(title: nil, image: tabIcon(icon), tag: 0)
      item.accessibilityLabel = label
      item.accessibilityIdentifier = "workspace-tab-\(tab)"
      if tab == "threads" { item.selectedImage = tabIcon(UIImage(systemName: "text.bubble.fill")) }
      if tab == "aiGuard" { item.selectedImage = tabIcon(UIImage(systemName: "checkmark.shield.fill")) }
      if tab == "fileTransfer" { item.selectedImage = tabIcon(UIImage(systemName: "arrow.left.arrow.right.circle.fill")) }
      if tab == "mail" { item.selectedImage = tabIcon(UIImage(systemName: "envelope.fill")) }
      if tab == "settings" { item.selectedImage = tabIcon(UIImage(systemName: "gearshape.fill")) }
      itemsByTab[tab] = item
    }
  }

  private func updateItems() {
    tabBar.items = tabs.enumerated().compactMap { index, tab in
      guard let item = itemsByTab[tab] else { return nil }
      item.tag = index
      return item
    }
    for (tab, item) in itemsByTab {
      let count = badges[tab] ?? 0
      item.badgeValue = count > 0 ? String(count) : nil
    }
    updateSelection()
  }

  private func layoutCompose(alongside frame: CGRect) {
    guard showsCompose, frame.height > 0 else { return }
    let row = convert(frame, from: tabBar)
    let size = row.height + 8
    composeButton.frame = CGRect(x: row.maxX + 16, y: row.midY - size / 2, width: size, height: size)
  }

  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    if showsCompose, let target = composeButton.hitTest(convert(point, to: composeButton), with: event) {
      return target
    }
    return tabBar.hitTest(convert(point, to: tabBar), with: event)
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    updateSelection()
  }

  // Give symbols and bitmap assets the same image box; UIKit otherwise scales symbols independently.
  private func tabIcon(_ image: UIImage?) -> UIImage? {
    guard let image else { return nil }
    let canvas = CGSize(width: 28, height: 28)
    let scale = min(24 / image.size.width, 24 / image.size.height)
    let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
    return UIGraphicsImageRenderer(size: canvas).image { _ in
      image.draw(in: CGRect(x: (canvas.width - size.width) / 2, y: (canvas.height - size.height) / 2, width: size.width, height: size.height))
    }.withRenderingMode(.alwaysTemplate)
  }

  private func updateSelection() {
    guard let item = itemsByTab[selectedTab], tabBar.items?.contains(item) == true else { return }
    guard tabBar.selectedItem !== item else { return }
    tabBar.selectedItem = item
  }

  func tabBar(_ tabBar: UITabBar, didSelect item: UITabBarItem) {
    guard tabs.indices.contains(item.tag) else { return }
    onSelectionChange(["tab": tabs[item.tag]])
  }
}
