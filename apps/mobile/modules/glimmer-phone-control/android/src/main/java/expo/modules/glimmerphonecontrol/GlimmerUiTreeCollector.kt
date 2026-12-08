package expo.modules.glimmerphonecontrol

import android.accessibilityservice.AccessibilityService
import android.graphics.Rect
import android.view.accessibility.AccessibilityNodeInfo

internal data class UiTreeOptions(
  val maxDepth: Int = GlimmerUiTreeCollector.DEFAULT_MAX_DEPTH,
  val maxNodes: Int = GlimmerUiTreeCollector.DEFAULT_MAX_NODES,
  val includeInvisible: Boolean = false
)

internal data class UiTreeSnapshot(
  val nodes: List<Map<String, Any?>>,
  val truncated: Boolean
)

internal object GlimmerUiTreeCollector {
  internal const val DEFAULT_MAX_DEPTH = 14
  internal const val DEFAULT_MAX_NODES = 220
  internal const val MAX_ALLOWED_DEPTH = 64
  internal const val MAX_ALLOWED_NODES = 2000
  private const val PASSWORD_REDACTED_TEXT = "[PASSWORD]"

  private class TraversalState(
    val options: UiTreeOptions,
    val nodes: MutableList<Map<String, Any?>> = mutableListOf(),
    var truncated: Boolean = false
  )

  fun collect(service: AccessibilityService, options: UiTreeOptions): UiTreeSnapshot {
    val sanitized = UiTreeOptions(
      maxDepth = options.maxDepth.coerceIn(1, MAX_ALLOWED_DEPTH),
      maxNodes = options.maxNodes.coerceIn(1, MAX_ALLOWED_NODES),
      includeInvisible = options.includeInvisible
    )
    val state = TraversalState(sanitized)
    val roots = collectRootNodes(service)
    roots.forEachIndexed { windowIndex, root ->
      if (state.nodes.size >= state.options.maxNodes) {
        state.truncated = true
      } else {
        visitNode(root, "w$windowIndex", null, 0, state)
      }
    }
    return UiTreeSnapshot(nodes = state.nodes, truncated = state.truncated)
  }

  fun findTargetEditableNode(
    service: AccessibilityService,
    nodeId: String?
  ): AccessibilityNodeInfo? {
    val targetById = nodeId?.trim()?.takeIf { it.isNotEmpty() }?.let { id ->
      findNodeByPath(service, id)?.let { resolved ->
        if (isEditableCandidate(resolved)) resolved else findEditableDescendant(resolved) ?: resolved
      }
    }
    return targetById
      ?: service.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
      ?: service.rootInActiveWindow?.let { root ->
        findFocusedEditable(root) ?: findEditableDescendant(root)
      }
  }

  private fun collectRootNodes(service: AccessibilityService): List<AccessibilityNodeInfo> {
    val roots = mutableListOf<AccessibilityNodeInfo>()
    val activeRoot = service.rootInActiveWindow
    if (activeRoot != null) {
      roots.add(activeRoot)
    }
    val interactiveWindows = service.windows.orEmpty()
    for (window in interactiveWindows) {
      val root = window.root
      if (root != null && roots.none { existing -> existing == root }) {
        roots.add(root)
      }
    }
    return roots
  }

  private fun visitNode(
    node: AccessibilityNodeInfo,
    nodeId: String,
    parentId: String?,
    depth: Int,
    state: TraversalState
  ) {
    if (state.nodes.size >= state.options.maxNodes) {
      state.truncated = true
      return
    }
    if (!state.options.includeInvisible && !node.isVisibleToUser) {
      return
    }
    state.nodes.add(serializeNode(node, nodeId, parentId, depth))
    if (depth < state.options.maxDepth) {
      visitChildren(node, nodeId, depth, state)
    } else if (node.childCount > 0) {
      state.truncated = true
    }
  }

  private fun visitChildren(
    node: AccessibilityNodeInfo,
    parentId: String,
    parentDepth: Int,
    state: TraversalState
  ) {
    val count = node.childCount
    var index = 0
    while (index < count && !state.truncated) {
      if (state.nodes.size >= state.options.maxNodes) {
        state.truncated = true
      } else {
        val child = node.getChild(index)
        if (child != null) {
          visitNode(child, "$parentId.$index", parentId, parentDepth + 1, state)
        }
      }
      index += 1
    }
  }

  private fun serializeNode(
    node: AccessibilityNodeInfo,
    nodeId: String,
    parentId: String?,
    depth: Int
  ): Map<String, Any?> {
    val rect = Rect()
    node.getBoundsInScreen(rect)
    val result = LinkedHashMap<String, Any?>()
    result["id"] = nodeId
    result["parentId"] = parentId
    result["depth"] = depth
    node.packageName?.toString()?.takeIf { it.isNotEmpty() }?.let { result["packageName"] = it }
    node.className?.toString()?.takeIf { it.isNotEmpty() }?.let { result["className"] = it }
    appendTextAndDescription(node, result)
    node.viewIdResourceName?.takeIf { it.isNotEmpty() }?.let { result["resourceId"] = it }
    result["bounds"] = mapOf(
      "x" to rect.left,
      "y" to rect.top,
      "width" to rect.width().coerceAtLeast(0),
      "height" to rect.height().coerceAtLeast(0)
    )
    result["clickable"] = node.isClickable
    result["editable"] = node.isEditable
    result["scrollable"] = node.isScrollable
    result["focused"] = node.isFocused
    return result
  }

  private fun appendTextAndDescription(
    node: AccessibilityNodeInfo,
    result: MutableMap<String, Any?>
  ) {
    if (node.isPassword) {
      result["text"] = PASSWORD_REDACTED_TEXT
      result["passwordMasked"] = true
    } else {
      node.text?.toString()?.takeIf { it.isNotEmpty() }?.let { result["text"] = it }
      node.contentDescription?.toString()?.takeIf { it.isNotEmpty() }?.let {
        result["contentDescription"] = it
      }
    }
  }

  private fun findNodeByPath(
    service: AccessibilityService,
    path: String
  ): AccessibilityNodeInfo? {
    val segments = path.split('.')
    val first = segments.firstOrNull().orEmpty()
    val windowIndex = first.removePrefix("w").toIntOrNull()
    val root = if (first.startsWith("w") && windowIndex != null) {
      collectRootNodes(service).getOrNull(windowIndex)
    } else {
      null
    }
    var current = root
    var index = 1
    while (current != null && index < segments.size) {
      val childIndex = segments[index].toIntOrNull()
      current = if (childIndex != null && childIndex >= 0 && childIndex < current.childCount) {
        current.getChild(childIndex)
      } else {
        null
      }
      index += 1
    }
    return current
  }

  private fun isEditableCandidate(node: AccessibilityNodeInfo): Boolean {
    return node.isEditable ||
      node.actionList.any { action -> action.id == AccessibilityNodeInfo.ACTION_SET_TEXT }
  }

  private fun findFocusedEditable(node: AccessibilityNodeInfo): AccessibilityNodeInfo? {
    if (node.isFocused && isEditableCandidate(node)) {
      return node
    }
    var found: AccessibilityNodeInfo? = null
    var index = 0
    while (found == null && index < node.childCount) {
      val child = node.getChild(index)
      if (child != null) {
        found = findFocusedEditable(child)
      }
      index += 1
    }
    return found
  }

  private fun findEditableDescendant(node: AccessibilityNodeInfo): AccessibilityNodeInfo? {
    if (node.isVisibleToUser && isEditableCandidate(node)) {
      return node
    }
    var found: AccessibilityNodeInfo? = null
    var index = 0
    while (found == null && index < node.childCount) {
      val child = node.getChild(index)
      if (child != null) {
        found = findEditableDescendant(child)
      }
      index += 1
    }
    return found
  }
}
