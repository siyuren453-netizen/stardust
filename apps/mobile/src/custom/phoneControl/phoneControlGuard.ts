import type {
  PhoneControlActionPayload,
  PhoneControlGuardMode,
  PhoneControlUiNode,
} from "@t3tools/contracts";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import { phoneControlText } from "./phoneControlCopy";
import { getPhoneControlSettings, subscribePhoneControlSettings } from "./phoneControlSettings";

export type PhoneControlRiskLevel = "read" | "interactive" | "sensitive";

export type PhoneControlCommandSource = "local" | "remote";

export interface PhoneControlScreenVerification {
  readonly verified: boolean;
  readonly foregroundPackage?: string | undefined;
  readonly matchedNodeSummary?: string | undefined;
  readonly matchedTexts: ReadonlyArray<string>;
  readonly hasPasswordField?: boolean | undefined;
  readonly verificationFailureReason?: string | undefined;
}

export interface PhoneControlRiskContext {
  readonly callerLabel?: string | undefined;
  readonly reason?: string | undefined;
  readonly screen?: PhoneControlScreenVerification | undefined;
}

export interface PendingPhoneControlApproval {
  readonly id: string;
  readonly source: PhoneControlCommandSource;
  readonly callerLabel: string;
  readonly payload: PhoneControlActionPayload;
  readonly risk: PhoneControlRiskLevel;
  readonly summary: string;
  readonly detail: string;
  readonly reason?: string | undefined;
  readonly foregroundApp?: string | undefined;
  readonly verifiedTarget?: string | undefined;
  readonly verificationWarning?: string | undefined;
  readonly requestedAt: number;
}

export type PhoneControlApprovalDecision =
  | "approved"
  | "denied"
  | "cancelled"
  | "timeout"
  | "remote_disabled"
  | "emergency_stopped";

const READ_ONLY_ACTIONS = new Set<PhoneControlActionPayload["action"]>([
  "ui_tree",
  "screenshot",
  "list_apps",
  "diagnostics",
]);

const SENSITIVE_TEXT_PATTERN =
  /(?:pay(?:ment|ing)?|transfer|alipay|wechat\s*pay|wechatpay|wallet|bank|checkout|purchase|delete|uninstall|erase|factory\s*reset|format|password|passcode|otp|verification\s*code|auth(?:enticat|oriz)?|biometric|keychain|system\s*settings|accessibility\s*settings|permission|支付|转账|付款|收款|提现|充值|打款|红包|银行|支付宝|微信支付|钱包|确认支付|下单|购买|删除|卸载|清空|恢复出厂|格式化|密码|验证码|校验码|授权|权限|系统设置|无障碍|面容|指纹|锁屏)/iu;

const SENSITIVE_APP_PACKAGE_PATTERN =
  /(?:com\.eg\.android\.alipaygphone|com\.android\.settings|com\.apple\.preferences|com\.unionpay|com\.icbc|com\.cmbchina|com\.ccb|com\.chinamworld|com\.bankcomm|com\.abchina|com\.tencent\.mm\.plugin\.wallet|settings:\/\/|app-prefs:|prefs:)/iu;

const OTP_OR_PIN_CODE_PATTERN = /^\s*\d{4,8}\s*$/u;
const OTP_OR_PIN_HINT_PATTERN =
  /(?:pin|otp|code|password|passcode|verify|验证码|密码|校验码|支付)/iu;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseUiNode(raw: unknown): PhoneControlUiNode | null {
  if (!isRecord(raw) || typeof raw.id !== "string" || !isRecord(raw.bounds)) return null;
  const { x, y, width, height } = raw.bounds;
  if (
    typeof x !== "number" ||
    typeof y !== "number" ||
    typeof width !== "number" ||
    typeof height !== "number"
  ) {
    return null;
  }
  return {
    id: raw.id,
    parentId: typeof raw.parentId === "string" ? raw.parentId : null,
    depth: typeof raw.depth === "number" ? raw.depth : 0,
    ...(typeof raw.packageName === "string" ? { packageName: raw.packageName } : {}),
    ...(typeof raw.className === "string" ? { className: raw.className } : {}),
    ...(typeof raw.text === "string" ? { text: raw.text } : {}),
    ...(typeof raw.contentDescription === "string"
      ? { contentDescription: raw.contentDescription }
      : {}),
    ...(typeof raw.resourceId === "string" ? { resourceId: raw.resourceId } : {}),
    bounds: { x, y, width, height },
    clickable: Boolean(raw.clickable),
    editable: Boolean(raw.editable),
    scrollable: Boolean(raw.scrollable),
    focused: Boolean(raw.focused),
    ...(typeof raw.passwordMasked === "boolean" ? { passwordMasked: raw.passwordMasked } : {}),
  };
}

function extractUiTreeNodes(raw: unknown): {
  readonly foregroundPackage?: string | undefined;
  readonly nodes: ReadonlyArray<PhoneControlUiNode>;
} {
  let rawNodes: unknown[] = [];
  let foregroundPackage: string | undefined;

  if (Array.isArray(raw)) {
    rawNodes = raw;
  } else if (isRecord(raw)) {
    if (typeof raw.packageName === "string" && raw.packageName.trim().length > 0) {
      foregroundPackage = raw.packageName.trim();
    } else if (typeof raw.activePackage === "string" && raw.activePackage.trim().length > 0) {
      foregroundPackage = raw.activePackage.trim();
    } else if (
      typeof raw.foregroundPackage === "string" &&
      raw.foregroundPackage.trim().length > 0
    ) {
      foregroundPackage = raw.foregroundPackage.trim();
    }
    if (Array.isArray(raw.nodes)) {
      rawNodes = raw.nodes;
    } else if (Array.isArray(raw.elements)) {
      rawNodes = raw.elements;
    }
  }

  const nodes: PhoneControlUiNode[] = [];
  for (const item of rawNodes) {
    const parsed = parseUiNode(item);
    if (parsed) {
      nodes.push(parsed);
      if (!foregroundPackage && parsed.packageName && parsed.packageName.trim().length > 0) {
        foregroundPackage = parsed.packageName.trim();
      }
    }
  }
  return { foregroundPackage, nodes };
}

function nodeContainsPoint(node: PhoneControlUiNode, x: number, y: number): boolean {
  const { bounds } = node;
  if (bounds.width <= 0 || bounds.height <= 0) return false;
  return (
    x >= bounds.x && x <= bounds.x + bounds.width && y >= bounds.y && y <= bounds.y + bounds.height
  );
}

function nodeArea(node: PhoneControlUiNode): number {
  return Math.max(0, node.bounds.width) * Math.max(0, node.bounds.height);
}

function collectNodeDescriptors(node: PhoneControlUiNode): ReadonlyArray<string> {
  const parts: string[] = [];
  if (node.text && node.text.trim().length > 0) parts.push(node.text.trim());
  if (node.contentDescription && node.contentDescription.trim().length > 0) {
    parts.push(node.contentDescription.trim());
  }
  if (node.resourceId && node.resourceId.trim().length > 0) parts.push(node.resourceId.trim());
  return parts;
}

function findNodesAtPoint(
  nodes: ReadonlyArray<PhoneControlUiNode>,
  x: number,
  y: number,
): ReadonlyArray<PhoneControlUiNode> {
  return nodes
    .filter((node) => nodeContainsPoint(node, x, y))
    .sort((left, right) => {
      const areaDiff = nodeArea(left) - nodeArea(right);
      if (areaDiff !== 0) return areaDiff;
      return right.depth - left.depth;
    });
}

function summarizeNodes(nodes: ReadonlyArray<PhoneControlUiNode>): {
  readonly summary?: string | undefined;
  readonly texts: ReadonlyArray<string>;
  readonly hasPasswordField: boolean;
} {
  const texts: string[] = [];
  let hasPasswordField = false;
  for (const node of nodes) {
    if (node.passwordMasked === true) hasPasswordField = true;
    for (const part of collectNodeDescriptors(node)) {
      if (!texts.includes(part)) {
        texts.push(part);
      }
    }
  }
  const primary = nodes[0];
  const labelCandidate =
    primary?.text?.trim() ||
    primary?.contentDescription?.trim() ||
    texts[0] ||
    primary?.resourceId?.trim() ||
    primary?.className?.trim();
  return {
    summary: labelCandidate ? labelCandidate.slice(0, 120) : undefined,
    texts,
    hasPasswordField,
  };
}

export function inspectUiTreeForAction(
  payload: PhoneControlActionPayload,
  uiTreeData: unknown,
): PhoneControlScreenVerification {
  const { foregroundPackage, nodes } = extractUiTreeNodes(uiTreeData);
  if (nodes.length === 0) {
    return {
      verified: false,
      foregroundPackage,
      matchedTexts: [],
      verificationFailureReason: m(
        msg("Could not read foreground screen elements to verify this action."),
      ),
    };
  }

  switch (payload.action) {
    case "tap": {
      const hitNodes = findNodesAtPoint(nodes, payload.x, payload.y);
      if (hitNodes.length === 0) {
        return {
          verified: false,
          foregroundPackage,
          matchedTexts: [],
          verificationFailureReason: m(
            msg("Tap coordinates did not match any verified UI element on screen."),
          ),
        };
      }
      const primary = hitNodes[0]!;
      const info = summarizeNodes(hitNodes.slice(0, 4));
      const hasIdentifiableTarget =
        info.texts.length > 0 ||
        Boolean(primary.resourceId?.trim()) ||
        Boolean(primary.text?.trim()) ||
        Boolean(primary.contentDescription?.trim());
      return {
        verified: hasIdentifiableTarget,
        foregroundPackage: primary.packageName ?? foregroundPackage,
        matchedNodeSummary: info.summary,
        matchedTexts: info.texts,
        hasPasswordField: info.hasPasswordField,
        ...(!hasIdentifiableTarget
          ? {
              verificationFailureReason: m(
                msg("Target element has no readable text or label on screen."),
              ),
            }
          : {}),
      };
    }

    case "swipe": {
      const startHits = findNodesAtPoint(nodes, payload.x1, payload.y1).slice(0, 3);
      const endHits = findNodesAtPoint(nodes, payload.x2, payload.y2).slice(0, 3);
      const combined = [...startHits, ...endHits];
      if (combined.length === 0) {
        return {
          verified: false,
          foregroundPackage,
          matchedTexts: [],
          verificationFailureReason: m(
            msg("Swipe start and end points did not match any verified UI element."),
          ),
        };
      }
      const info = summarizeNodes(combined);
      const hasScrollableOrNamed =
        info.texts.length > 0 || combined.some((node) => node.scrollable);
      return {
        verified: hasScrollableOrNamed,
        foregroundPackage: combined[0]?.packageName ?? foregroundPackage,
        matchedNodeSummary: info.summary,
        matchedTexts: info.texts,
        hasPasswordField: info.hasPasswordField,
        ...(!hasScrollableOrNamed
          ? {
              verificationFailureReason: m(
                msg("Swipe target has no identifiable element on screen."),
              ),
            }
          : {}),
      };
    }

    case "type": {
      const explicitNodeId = payload.nodeId?.trim();
      let targetNodes: PhoneControlUiNode[] = [];
      if (explicitNodeId) {
        const byId = nodes.find((node) => node.id === explicitNodeId);
        if (!byId) {
          return {
            verified: false,
            foregroundPackage,
            matchedTexts: [],
            verificationFailureReason: phoneControlText(
              "The target input field is no longer on screen. Read the screen again.",
            ),
          };
        }
        targetNodes = [byId];
      } else {
        const focused = nodes.filter((node) => node.focused);
        if (focused.length > 0) {
          targetNodes = focused;
        }
        if (targetNodes.length === 0) {
          const editable = nodes.filter((node) => node.editable);
          if (editable.length === 1) {
            targetNodes = editable;
          }
        }
      }
      if (targetNodes.length === 0) {
        return {
          verified: false,
          foregroundPackage,
          matchedTexts: [],
          verificationFailureReason: m(
            msg("Could not verify which input field will receive the typed text."),
          ),
        };
      }
      const info = summarizeNodes(targetNodes);
      return {
        verified: true,
        foregroundPackage: targetNodes[0]?.packageName ?? foregroundPackage,
        matchedNodeSummary: info.summary,
        matchedTexts: info.texts,
        hasPasswordField: info.hasPasswordField,
      };
    }

    default:
      return {
        verified: true,
        foregroundPackage,
        matchedTexts: [],
      };
  }
}

function extractInspectableStrings(
  payload: PhoneControlActionPayload,
  context?: PhoneControlRiskContext,
): ReadonlyArray<string> {
  const parts: string[] = [];
  if (context?.reason) parts.push(context.reason);
  if (context?.screen?.foregroundPackage) parts.push(context.screen.foregroundPackage);
  if (context?.screen?.matchedNodeSummary) parts.push(context.screen.matchedNodeSummary);
  if (context?.screen?.matchedTexts) {
    parts.push(...context.screen.matchedTexts);
  }
  switch (payload.action) {
    case "tap":
    case "swipe":
      if (payload.label) parts.push(payload.label);
      break;
    case "type":
      parts.push(payload.text);
      if (payload.nodeId) parts.push(payload.nodeId);
      break;
    case "open_app":
      parts.push(payload.target);
      break;
    case "ios_shortcut":
      parts.push(payload.name);
      if (payload.inputText) parts.push(payload.inputText);
      break;
    case "keyevent":
      parts.push(payload.key);
      break;
    case "ui_tree":
    case "list_apps":
    case "screenshot":
    case "diagnostics":
      break;
  }
  return parts;
}

export function classifyPhoneControlRisk(
  payload: PhoneControlActionPayload,
  context?: PhoneControlRiskContext,
): PhoneControlRiskLevel {
  if (READ_ONLY_ACTIONS.has(payload.action)) {
    return "read";
  }

  // Submitting forms (enter), locking the phone, launching arbitrary apps, or running arbitrary
  // shortcuts cannot be statically proven safe on-device and always require review under sensitive mode.
  if (payload.action === "keyevent" && (payload.key === "lock" || payload.key === "enter")) {
    return "sensitive";
  }
  if (payload.action === "open_app" || payload.action === "ios_shortcut") {
    return "sensitive";
  }

  if (context?.screen?.hasPasswordField === true) {
    return "sensitive";
  }
  if (context?.screen && !context.screen.verified) {
    return "sensitive";
  }

  const parts = extractInspectableStrings(payload, context);
  for (const part of parts) {
    if (SENSITIVE_TEXT_PATTERN.test(part) || SENSITIVE_APP_PACKAGE_PATTERN.test(part)) {
      return "sensitive";
    }
  }

  if (payload.action === "type" && OTP_OR_PIN_CODE_PATTERN.test(payload.text)) {
    const hint = [
      payload.nodeId ?? "",
      context?.reason ?? "",
      context?.screen?.matchedNodeSummary ?? "",
      ...(context?.screen?.matchedTexts ?? []),
    ].join(" ");
    if (OTP_OR_PIN_HINT_PATTERN.test(hint)) {
      return "sensitive";
    }
  }

  return "interactive";
}

export function needsUserApproval(
  risk: PhoneControlRiskLevel,
  guardMode: PhoneControlGuardMode,
): boolean {
  if (risk === "read") return false;
  switch (guardMode) {
    case "always":
      return risk === "interactive" || risk === "sensitive";
    case "sensitive":
      return risk === "sensitive";
    case "trusted":
      return false;
  }
}

export function describePhoneControlAction(payload: PhoneControlActionPayload): {
  readonly summary: string;
  readonly detail: string;
} {
  switch (payload.action) {
    case "tap":
      return {
        summary: payload.label
          ? m(msg("Tap “{label}”", { label: payload.label }))
          : m(msg("Tap screen")),
        detail: m(
          msg("Position ({x}, {y})", { x: Math.round(payload.x), y: Math.round(payload.y) }),
        ),
      };
    case "swipe":
      return {
        summary: payload.label
          ? m(msg("Swipe “{label}”", { label: payload.label }))
          : m(msg("Swipe screen")),
        detail: `(${Math.round(payload.x1)}, ${Math.round(payload.y1)}) → (${Math.round(payload.x2)}, ${Math.round(payload.y2)})`,
      };
    case "type": {
      const preview = payload.text.length > 60 ? `${payload.text.slice(0, 60)}…` : payload.text;
      return {
        summary: m(msg("Type text")),
        detail: preview || m(msg("(empty text)")),
      };
    }
    case "keyevent":
      return {
        summary: m(msg("System key")),
        detail: payload.key,
      };
    case "open_app":
      return {
        summary: m(msg("Open app")),
        detail: payload.target,
      };
    case "ios_shortcut":
      return {
        summary: m(msg("Run shortcut “{name}”", { name: payload.name })),
        detail: payload.inputText
          ? m(msg("Input: {input}", { input: payload.inputText.slice(0, 60) }))
          : payload.name,
      };
    case "ui_tree":
      return { summary: m(msg("Inspect screen hierarchy")), detail: m(msg("Read-only check")) };
    case "screenshot":
      return { summary: m(msg("Capture current screen")), detail: m(msg("Read-only capture")) };
    case "list_apps":
      return {
        summary: m(msg("List installed apps")),
        detail: payload.query ?? m(msg("All apps")),
      };
    case "diagnostics":
      return {
        summary: m(msg("Check phone control readiness")),
        detail: m(msg("Diagnostics")),
      };
  }
}

interface PendingApprovalEntry {
  readonly approval: PendingPhoneControlApproval;
  readonly resolve: (decision: PhoneControlApprovalDecision) => void;
  readonly cleanup: () => void;
}

const approvalQueue: PendingApprovalEntry[] = [];
let queueSnapshot: ReadonlyArray<PendingPhoneControlApproval> = Object.freeze([]);
const queueListeners = new Set<() => void>();
let approvalCounter = 0;

function emitQueueChanged(): void {
  queueSnapshot = Object.freeze(approvalQueue.map((entry) => entry.approval));
  for (const listener of queueListeners) {
    listener();
  }
}

export function getPendingPhoneControlApprovals(): ReadonlyArray<PendingPhoneControlApproval> {
  return queueSnapshot;
}

export function subscribePhoneControlApprovals(listener: () => void): () => void {
  queueListeners.add(listener);
  return () => {
    queueListeners.delete(listener);
  };
}

export function requestPhoneControlApproval(input: {
  readonly source?: PhoneControlCommandSource | undefined;
  readonly callerLabel: string;
  readonly payload: PhoneControlActionPayload;
  readonly risk: PhoneControlRiskLevel;
  readonly reason?: string | undefined;
  readonly screen?: PhoneControlScreenVerification | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly deadlineMs?: number | undefined;
  readonly timeoutMs?: number | undefined;
}): Promise<PhoneControlApprovalDecision> {
  const source: PhoneControlCommandSource = input.source ?? "local";
  const settings = getPhoneControlSettings();

  if (settings.emergencyStopped) {
    return Promise.resolve("emergency_stopped");
  }
  if (source === "remote" && !settings.remoteControlEnabled) {
    return Promise.resolve("remote_disabled");
  }
  if (input.signal?.aborted) {
    return Promise.resolve("cancelled");
  }
  const effectiveWaitMs =
    input.deadlineMs !== undefined
      ? input.deadlineMs - Date.now()
      : typeof input.timeoutMs === "number" && input.timeoutMs > 0
        ? input.timeoutMs
        : null;
  if (effectiveWaitMs !== null && effectiveWaitMs <= 0) {
    return Promise.resolve("timeout");
  }

  approvalCounter += 1;
  const id = `pc_approval_${Date.now().toString(36)}_${approvalCounter}`;
  const { summary, detail } = describePhoneControlAction(input.payload);
  const approval: PendingPhoneControlApproval = Object.freeze({
    id,
    source,
    callerLabel: input.callerLabel,
    payload: input.payload,
    risk: input.risk,
    summary,
    detail,
    ...(input.reason ? { reason: input.reason } : {}),
    ...(input.screen?.foregroundPackage ? { foregroundApp: input.screen.foregroundPackage } : {}),
    ...(input.screen?.matchedNodeSummary
      ? { verifiedTarget: input.screen.matchedNodeSummary }
      : {}),
    ...(input.screen?.verificationFailureReason
      ? { verificationWarning: input.screen.verificationFailureReason }
      : {}),
    requestedAt: Date.now(),
  });

  return new Promise<PhoneControlApprovalDecision>((resolve) => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onAbort = () => {
      resolvePhoneControlApproval(id, "cancelled");
    };
    const cleanup = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      input.signal?.removeEventListener("abort", onAbort);
    };

    if (effectiveWaitMs !== null) {
      timer = setTimeout(() => {
        resolvePhoneControlApproval(id, "timeout");
      }, effectiveWaitMs);
    }
    input.signal?.addEventListener("abort", onAbort, { once: true });

    approvalQueue.push({ approval, resolve, cleanup });
    emitQueueChanged();
  });
}

export function resolvePhoneControlApproval(
  id: string,
  decision: PhoneControlApprovalDecision,
): boolean {
  const index = approvalQueue.findIndex((entry) => entry.approval.id === id);
  if (index < 0) return false;
  const [removed] = approvalQueue.splice(index, 1);
  removed?.cleanup();
  emitQueueChanged();
  removed?.resolve(decision);
  return true;
}

export function denyPendingPhoneControlApprovals(
  predicate?: (approval: PendingPhoneControlApproval) => boolean,
  decision: PhoneControlApprovalDecision = "denied",
): void {
  const removed: PendingApprovalEntry[] = [];
  for (let i = approvalQueue.length - 1; i >= 0; i -= 1) {
    const entry = approvalQueue[i]!;
    if (!predicate || predicate(entry.approval)) {
      approvalQueue.splice(i, 1);
      entry.cleanup();
      removed.push(entry);
    }
  }
  if (removed.length === 0) return;
  emitQueueChanged();
  for (const entry of removed.reverse()) {
    entry.resolve(decision);
  }
}

export function denyAllPendingPhoneControlApprovals(
  decision: PhoneControlApprovalDecision = "denied",
): void {
  denyPendingPhoneControlApprovals(undefined, decision);
}

// Immediately revoke pending approvals when emergency stop activates or remote control is turned off.
subscribePhoneControlSettings(() => {
  const settings = getPhoneControlSettings();
  if (settings.emergencyStopped) {
    denyAllPendingPhoneControlApprovals("emergency_stopped");
    return;
  }
  if (!settings.remoteControlEnabled) {
    denyPendingPhoneControlApprovals((approval) => approval.source === "remote", "remote_disabled");
  }
});

export function __resetPhoneControlGuardForTests(): void {
  denyAllPendingPhoneControlApprovals("cancelled");
  approvalCounter = 0;
}
