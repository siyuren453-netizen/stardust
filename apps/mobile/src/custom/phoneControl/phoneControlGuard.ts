import type {
  PhoneControlActionPayload,
  PhoneControlGuardMode,
  PhoneControlUiNode,
} from "@t3tools/contracts";
import { msg } from "gt-react-native";
import { useSyncExternalStore } from "react";

import { m } from "../../i18n/messages";
import { phoneControlText } from "./phoneControlCopy";
import { getPhoneControlSettings, subscribePhoneControlSettings } from "./phoneControlSettings";

export type PhoneControlRiskLevel = "read" | "interactive" | "sensitive";

export type PhoneControlCommandSource = "local" | "remote";

export type PhoneControlTaskGrantSource = "local" | "remote" | "all";

export interface PhoneControlTaskGrant {
  readonly active: boolean;
  readonly grantedAt: number;
  readonly expiresAt: number;
  readonly remainingMs: number;
  readonly source: PhoneControlTaskGrantSource;
  readonly taskId: string | null;
}

export const PHONE_CONTROL_TASK_GRANT_MS = 30 * 60 * 1000;

function normalizeTaskId(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : null;
}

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
  readonly taskId?: string | undefined;
  readonly callerLabel: string;
  readonly payload: PhoneControlActionPayload;
  readonly risk: PhoneControlRiskLevel;
  readonly allowTaskGrant: boolean;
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
  "ocr_image",
  "diagnostics",
]);

const PRIVACY_SYSTEM_ACTIONS = new Set<PhoneControlActionPayload["action"]>([
  "reminders_list",
  "reminders_create",
  "reminders_complete",
  "calendar_list",
  "calendar_create",
  "contacts_search",
  "sms_draft",
]);

const SENSITIVE_TEXT_PATTERN =
  /(?:pay(?:ment|ing)?|transfer|alipay|wechat\s*pay|wechatpay|wallet|bank|checkout|purchase|delete|uninstall|erase|factory\s*reset|format|password|passcode|otp|verification\s*code|auth(?:enticat|oriz)?|biometric|keychain|system\s*settings|accessibility\s*settings|permission|支付|转账|付款|收款|提现|充值|打款|红包|银行|支付宝|微信支付|钱包|确认支付|下单|购买|删除|卸载|清空|恢复出厂|格式化|密码|验证码|校验码|授权|权限|系统设置|无障碍|面容|指纹|锁屏)/iu;

const SENSITIVE_APP_PACKAGE_PATTERN =
  /(?:com\.eg\.android\.alipaygphone|com\.android\.settings|com\.apple\.preferences|com\.unionpay|com\.icbc|com\.cmbchina|com\.ccb|com\.chinamworld|com\.bankcomm|com\.abchina|com\.tencent\.mm\.plugin\.wallet|settings:\/\/|app-prefs:|prefs:)/iu;
const SENSITIVE_APP_TARGET_PATTERN = /(?:^|[\s:/.])(?:settings|设置|偏好设置)(?:$|[\s:/.])/iu;

const OTP_OR_PIN_CODE_PATTERN = /^\s*\d{4,8}\s*$/u;
const OTP_OR_PIN_HINT_PATTERN =
  /(?:pin|otp|code|password|passcode|verify|验证码|密码|校验码|支付)/iu;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function firstNonEmptyString(...values: ReadonlyArray<unknown>): string | undefined {
  for (const value of values) {
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (trimmed.length > 0) return trimmed;
    }
  }
  return undefined;
}

function unverifiedScreen(
  foregroundPackage: string | undefined,
  verificationFailureReason: string,
): PhoneControlScreenVerification {
  return { verified: false, foregroundPackage, matchedTexts: [], verificationFailureReason };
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
    foregroundPackage = firstNonEmptyString(
      raw.packageName,
      raw.activePackage,
      raw.foregroundPackage,
    );
    rawNodes = Array.isArray(raw.nodes)
      ? raw.nodes
      : Array.isArray(raw.elements)
        ? raw.elements
        : [];
  }

  const nodes: PhoneControlUiNode[] = [];
  for (const item of rawNodes) {
    const parsed = parseUiNode(item);
    if (!parsed) continue;
    nodes.push(parsed);
    foregroundPackage ??= firstNonEmptyString(parsed.packageName);
  }
  return { foregroundPackage, nodes };
}

function nodeContainsPoint(node: PhoneControlUiNode, x: number, y: number): boolean {
  const { bounds } = node;
  return (
    bounds.width > 0 &&
    bounds.height > 0 &&
    x >= bounds.x &&
    x <= bounds.x + bounds.width &&
    y >= bounds.y &&
    y <= bounds.y + bounds.height
  );
}

function nodeArea(node: PhoneControlUiNode): number {
  return Math.max(0, node.bounds.width) * Math.max(0, node.bounds.height);
}

function findNodesAtPoint(
  nodes: ReadonlyArray<PhoneControlUiNode>,
  x: number,
  y: number,
): ReadonlyArray<PhoneControlUiNode> {
  return nodes
    .filter((node) => nodeContainsPoint(node, x, y))
    .sort((left, right) => nodeArea(left) - nodeArea(right) || right.depth - left.depth);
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
    for (const raw of [node.text, node.contentDescription, node.resourceId]) {
      const part = firstNonEmptyString(raw);
      if (part && !texts.includes(part)) texts.push(part);
    }
  }
  const primary = nodes[0];
  const labelCandidate = firstNonEmptyString(
    primary?.text,
    primary?.contentDescription,
    texts[0],
    primary?.resourceId,
    primary?.className,
  );
  return { summary: labelCandidate?.slice(0, 120), texts, hasPasswordField };
}

export function inspectUiTreeForAction(
  payload: PhoneControlActionPayload,
  uiTreeData: unknown,
): PhoneControlScreenVerification {
  const { foregroundPackage, nodes } = extractUiTreeNodes(uiTreeData);
  if (nodes.length === 0) {
    return unverifiedScreen(
      foregroundPackage,
      m(msg("Could not read foreground screen elements to verify this action.")),
    );
  }

  switch (payload.action) {
    case "tap": {
      const hitNodes = findNodesAtPoint(nodes, payload.x, payload.y);
      if (hitNodes.length === 0) {
        return unverifiedScreen(
          foregroundPackage,
          m(msg("Tap coordinates did not match any verified UI element on screen.")),
        );
      }
      const primary = hitNodes[0]!;
      const info = summarizeNodes(hitNodes.slice(0, 4));
      const hasIdentifiableTarget =
        info.texts.length > 0 ||
        Boolean(firstNonEmptyString(primary.resourceId, primary.text, primary.contentDescription));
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
      const combined = [
        ...findNodesAtPoint(nodes, payload.x1, payload.y1).slice(0, 3),
        ...findNodesAtPoint(nodes, payload.x2, payload.y2).slice(0, 3),
      ];
      if (combined.length === 0) {
        return unverifiedScreen(
          foregroundPackage,
          m(msg("Swipe start and end points did not match any verified UI element.")),
        );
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
          return unverifiedScreen(
            foregroundPackage,
            phoneControlText(
              "The target input field is no longer on screen. Read the screen again.",
            ),
          );
        }
        targetNodes = [byId];
      } else {
        targetNodes = nodes.filter((node) => node.focused);
        if (targetNodes.length === 0) {
          const editable = nodes.filter((node) => node.editable);
          if (editable.length === 1) targetNodes = editable;
        }
      }
      if (targetNodes.length === 0) {
        return unverifiedScreen(
          foregroundPackage,
          m(msg("Could not verify which input field will receive the typed text.")),
        );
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
      return { verified: true, foregroundPackage, matchedTexts: [] };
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
    case "open_navigation":
      parts.push(payload.destination);
      break;
    case "reminders_list":
      if (payload.listName) parts.push(payload.listName);
      break;
    case "reminders_create":
      parts.push(payload.title);
      if (payload.notes) parts.push(payload.notes);
      if (payload.listName) parts.push(payload.listName);
      break;
    case "reminders_complete":
      if (payload.title) parts.push(payload.title);
      break;
    case "calendar_create":
      parts.push(payload.title);
      if (payload.location) parts.push(payload.location);
      if (payload.notes) parts.push(payload.notes);
      break;
    case "contacts_search":
      parts.push(payload.query);
      break;
    case "sms_draft":
      parts.push(...payload.recipients, payload.body);
      break;
    case "ios_shortcut":
      parts.push(payload.name);
      if (payload.inputText) parts.push(payload.inputText);
      break;
    case "keyevent":
      parts.push(payload.key);
      break;
    case "calendar_list":
    case "ocr_image":
    case "ui_tree":
    case "list_apps":
    case "screenshot":
    case "diagnostics":
      break;
  }
  return parts;
}

function hasHighRiskSignals(
  payload: PhoneControlActionPayload,
  context?: PhoneControlRiskContext,
): boolean {
  if (context?.screen?.hasPasswordField === true || (context?.screen && !context.screen.verified)) {
    return true;
  }
  if (payload.action === "open_app" && SENSITIVE_APP_TARGET_PATTERN.test(payload.target.trim())) {
    return true;
  }
  const parts = extractInspectableStrings(payload, context);
  if (parts.some((p) => SENSITIVE_TEXT_PATTERN.test(p) || SENSITIVE_APP_PACKAGE_PATTERN.test(p))) {
    return true;
  }
  if (payload.action === "type" && OTP_OR_PIN_CODE_PATTERN.test(payload.text)) {
    const hint = [
      payload.nodeId ?? "",
      context?.reason ?? "",
      context?.screen?.matchedNodeSummary ?? "",
      ...(context?.screen?.matchedTexts ?? []),
    ].join(" ");
    if (OTP_OR_PIN_HINT_PATTERN.test(hint)) return true;
  }
  return false;
}

export function classifyPhoneControlRisk(
  payload: PhoneControlActionPayload,
  context?: PhoneControlRiskContext,
): PhoneControlRiskLevel {
  if (READ_ONLY_ACTIONS.has(payload.action)) return "read";
  if (PRIVACY_SYSTEM_ACTIONS.has(payload.action)) return "sensitive";
  // Submitting forms (enter), locking, launching apps, or running shortcuts require review under sensitive mode.
  if (payload.action === "keyevent" && (payload.key === "lock" || payload.key === "enter")) {
    return "sensitive";
  }
  if (payload.action === "open_app" || payload.action === "ios_shortcut") return "sensitive";
  return hasHighRiskSignals(payload, context) ? "sensitive" : "interactive";
}

export function isActionEligibleForTaskGrant(
  payload: PhoneControlActionPayload,
  risk: PhoneControlRiskLevel,
  context?: PhoneControlRiskContext,
): boolean {
  if (PRIVACY_SYSTEM_ACTIONS.has(payload.action) || payload.action === "ios_shortcut") return false;
  if (payload.action === "keyevent" && (payload.key === "lock" || payload.key === "enter")) {
    return false;
  }
  if (hasHighRiskSignals(payload, context)) return false;
  if (payload.action === "open_app" || payload.action === "open_navigation") return true;
  return risk !== "sensitive";
}

export function needsUserApproval(
  risk: PhoneControlRiskLevel,
  guardMode: PhoneControlGuardMode,
): boolean {
  if (risk === "read") return false;
  if (guardMode === "always") return risk === "interactive" || risk === "sensitive";
  if (guardMode === "sensitive") return risk === "sensitive";
  return false;
}

interface StoredTaskGrant {
  readonly grantedAt: number;
  readonly expiresAt: number;
  readonly source: PhoneControlTaskGrantSource;
  readonly taskId: string | null;
}

const TASK_GRANT_TICK_MS = 15_000;
const MAX_TIMEOUT_MS = 2_147_483_647;

let activeTaskGrant: StoredTaskGrant | null = null;
let taskGrantStoreSnapshot: PhoneControlTaskGrant | null = null;
let taskGrantExpiryTimer: ReturnType<typeof setTimeout> | null = null;
let taskGrantTickTimer: ReturnType<typeof setInterval> | null = null;
const taskGrantListeners = new Set<() => void>();

function clearTaskGrantTimers(): void {
  if (taskGrantExpiryTimer !== null) {
    clearTimeout(taskGrantExpiryTimer);
    taskGrantExpiryTimer = null;
  }
  if (taskGrantTickTimer !== null) {
    clearInterval(taskGrantTickTimer);
    taskGrantTickTimer = null;
  }
}

function buildTaskGrantSnapshot(nowMs: number): PhoneControlTaskGrant | null {
  if (!activeTaskGrant || getPhoneControlSettings().emergencyStopped) return null;
  const remainingMs = activeTaskGrant.expiresAt - nowMs;
  if (remainingMs <= 0) return null;
  return Object.freeze({
    active: true,
    grantedAt: activeTaskGrant.grantedAt,
    expiresAt: activeTaskGrant.expiresAt,
    remainingMs,
    source: activeTaskGrant.source,
    taskId: activeTaskGrant.taskId,
  });
}

function emitTaskGrantChanged(): void {
  taskGrantStoreSnapshot = buildTaskGrantSnapshot(Date.now());
  for (const listener of taskGrantListeners) listener();
}

function ensureTaskGrantTickRunning(): void {
  if (taskGrantTickTimer !== null || taskGrantListeners.size === 0 || activeTaskGrant === null) {
    return;
  }
  taskGrantTickTimer = setInterval(() => {
    if (!activeTaskGrant || Date.now() >= activeTaskGrant.expiresAt) {
      revokePhoneControlTaskSession();
      return;
    }
    emitTaskGrantChanged();
  }, TASK_GRANT_TICK_MS);
}

export function grantPhoneControlTaskSession(
  durationMs = PHONE_CONTROL_TASK_GRANT_MS,
  source: PhoneControlTaskGrantSource = "local",
  taskId?: string | null | undefined,
): void {
  if (getPhoneControlSettings().emergencyStopped || durationMs <= 0) {
    revokePhoneControlTaskSession();
    return;
  }
  const normalizedTaskId = normalizeTaskId(taskId);
  if (!normalizedTaskId) {
    revokePhoneControlTaskSession();
    return;
  }
  clearTaskGrantTimers();
  const grantedAt = Date.now();
  activeTaskGrant = {
    grantedAt,
    expiresAt: grantedAt + durationMs,
    source,
    taskId: normalizedTaskId,
  };
  taskGrantExpiryTimer = setTimeout(
    () => revokePhoneControlTaskSession(),
    Math.min(durationMs, MAX_TIMEOUT_MS),
  );
  ensureTaskGrantTickRunning();
  emitTaskGrantChanged();
}

export function revokePhoneControlTaskSession(): void {
  const hadGrant = activeTaskGrant !== null || taskGrantStoreSnapshot !== null;
  clearTaskGrantTimers();
  activeTaskGrant = null;
  if (!hadGrant) return;
  emitTaskGrantChanged();
}

export function getPhoneControlTaskGrant(nowMs?: number): PhoneControlTaskGrant | null {
  return buildTaskGrantSnapshot(nowMs ?? Date.now());
}

export function subscribePhoneControlTaskGrant(listener: () => void): () => void {
  taskGrantListeners.add(listener);
  if (taskGrantListeners.size === 1 && activeTaskGrant !== null) ensureTaskGrantTickRunning();
  return () => {
    taskGrantListeners.delete(listener);
    if (taskGrantListeners.size === 0 && taskGrantTickTimer !== null) {
      clearInterval(taskGrantTickTimer);
      taskGrantTickTimer = null;
    }
  };
}

export function usePhoneControlTaskGrant(): PhoneControlTaskGrant | null {
  return useSyncExternalStore(
    subscribePhoneControlTaskGrant,
    () => taskGrantStoreSnapshot,
    () => taskGrantStoreSnapshot,
  );
}

export function isTaskGrantActiveFor(
  source: PhoneControlCommandSource,
  risk: PhoneControlRiskLevel,
  payload?: PhoneControlActionPayload,
  context?: PhoneControlRiskContext,
  nowMs?: number,
  taskId?: string | null | undefined,
): boolean {
  const grant = getPhoneControlTaskGrant(nowMs);
  if (!grant?.active || !grant.taskId) return false;
  if (grant.source !== "all" && grant.source !== source) return false;
  const normalizedTaskId = normalizeTaskId(taskId);
  if (!normalizedTaskId || normalizedTaskId !== grant.taskId) return false;
  return payload ? isActionEligibleForTaskGrant(payload, risk, context) : risk !== "sensitive";
}

export interface PhoneControlPolicyDecision {
  readonly risk: PhoneControlRiskLevel;
  readonly requiresApproval: boolean;
  readonly allowTaskGrant: boolean;
  readonly bypassedByTaskGrant: boolean;
}

export function evaluatePhoneControlPolicy(input: {
  readonly source: PhoneControlCommandSource;
  readonly taskId?: string | null | undefined;
  readonly payload: PhoneControlActionPayload;
  readonly guardMode: PhoneControlGuardMode;
  readonly context?: PhoneControlRiskContext | undefined;
  readonly nowMs?: number | undefined;
}): PhoneControlPolicyDecision {
  const risk = classifyPhoneControlRisk(input.payload, input.context);
  const normalizedTaskId = normalizeTaskId(input.taskId);
  const allowTaskGrant =
    normalizedTaskId !== null && isActionEligibleForTaskGrant(input.payload, risk, input.context);
  const baseNeedsApproval = needsUserApproval(risk, input.guardMode);
  const bypassedByTaskGrant =
    baseNeedsApproval &&
    allowTaskGrant &&
    isTaskGrantActiveFor(
      input.source,
      risk,
      input.payload,
      input.context,
      input.nowMs,
      normalizedTaskId,
    );
  return {
    risk,
    requiresApproval: baseNeedsApproval && !bypassedByTaskGrant,
    allowTaskGrant,
    bypassedByTaskGrant,
  };
}

const NAVIGATION_MODE_COPY = {
  driving: "Driving",
  walking: "Walking",
  transit: "Transit",
} as const;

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
      return { summary: m(msg("Type text")), detail: preview || m(msg("(empty text)")) };
    }
    case "keyevent":
      return { summary: m(msg("System key")), detail: payload.key };
    case "open_app":
      return { summary: m(msg("Open app")), detail: payload.target };
    case "reminders_list":
      return {
        summary: phoneControlText("Read reminders"),
        detail: payload.listName?.trim()
          ? phoneControlText("List: {name}", { name: payload.listName.trim() })
          : phoneControlText("All reminder lists"),
      };
    case "reminders_create":
      return {
        summary: phoneControlText("Create reminder"),
        detail: [
          payload.title.trim().slice(0, 80),
          payload.dueIso?.trim(),
          payload.listName?.trim(),
        ]
          .filter(Boolean)
          .join(" · "),
      };
    case "reminders_complete":
      return {
        summary: phoneControlText("Complete reminder"),
        detail:
          firstNonEmptyString(payload.title, payload.reminderId) ??
          phoneControlText("Reminder item"),
      };
    case "calendar_list":
      return {
        summary: phoneControlText("Read calendar events"),
        detail:
          [payload.startIso?.trim(), payload.endIso?.trim()].filter(Boolean).join(" → ") ||
          phoneControlText("Upcoming events"),
      };
    case "calendar_create":
      return {
        summary: phoneControlText("Create calendar event"),
        detail: [
          payload.title.trim().slice(0, 80),
          payload.startIso.trim(),
          payload.location?.trim().slice(0, 40),
        ]
          .filter(Boolean)
          .join(" · "),
      };
    case "contacts_search":
      return {
        summary: phoneControlText("Search contacts"),
        detail: phoneControlText("Query: {query}", { query: payload.query.trim().slice(0, 60) }),
      };
    case "sms_draft": {
      const recipients = payload.recipients.map((item) => item.trim()).filter(Boolean);
      const recipientText =
        recipients.length > 0
          ? `${recipients.slice(0, 3).join(", ")}${recipients.length > 3 ? ` (+${recipients.length - 3})` : ""}`
          : phoneControlText("No recipient specified");
      const trimmedBody = payload.body.trim();
      const bodyPreview = trimmedBody.length > 60 ? `${trimmedBody.slice(0, 60)}…` : trimmedBody;
      return {
        summary: phoneControlText("Draft SMS message"),
        detail: bodyPreview
          ? phoneControlText("To {recipients}: {body}", {
              recipients: recipientText,
              body: bodyPreview,
            })
          : phoneControlText("To {recipients}", { recipients: recipientText }),
      };
    }
    case "open_navigation": {
      const modeText = payload.mode ? phoneControlText(NAVIGATION_MODE_COPY[payload.mode]) : null;
      const dest = payload.destination.trim().slice(0, 80);
      return {
        summary: phoneControlText("Start map navigation"),
        detail: modeText ? `${dest} · ${modeText}` : dest,
      };
    }
    case "ocr_image":
      return {
        summary: phoneControlText("Recognize text in image"),
        detail: payload.filePath?.trim().slice(0, 80) || phoneControlText("On-device image OCR"),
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
      return { summary: m(msg("Check phone control readiness")), detail: m(msg("Diagnostics")) };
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
  readonly taskId?: string | null | undefined;
  readonly callerLabel: string;
  readonly payload: PhoneControlActionPayload;
  readonly risk: PhoneControlRiskLevel;
  readonly allowTaskGrant?: boolean | undefined;
  readonly reason?: string | undefined;
  readonly screen?: PhoneControlScreenVerification | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly deadlineMs?: number | undefined;
  readonly timeoutMs?: number | undefined;
}): Promise<PhoneControlApprovalDecision> {
  const source: PhoneControlCommandSource = input.source ?? "local";
  const normalizedTaskId = normalizeTaskId(input.taskId);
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
  const allowTaskGrant =
    normalizedTaskId !== null &&
    (input.allowTaskGrant ??
      isActionEligibleForTaskGrant(input.payload, input.risk, {
        callerLabel: input.callerLabel,
        reason: input.reason,
        screen: input.screen,
      }));
  const approval: PendingPhoneControlApproval = Object.freeze({
    id,
    source,
    ...(normalizedTaskId ? { taskId: normalizedTaskId } : {}),
    callerLabel: input.callerLabel,
    payload: input.payload,
    risk: input.risk,
    allowTaskGrant,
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
  options?: { readonly grantTask30m?: boolean | undefined },
): boolean {
  const index = approvalQueue.findIndex((entry) => entry.approval.id === id);
  if (index < 0) return false;
  const [removed] = approvalQueue.splice(index, 1);
  removed?.cleanup();
  if (
    decision === "approved" &&
    options?.grantTask30m === true &&
    removed?.approval.allowTaskGrant === true &&
    removed.approval.taskId
  ) {
    grantPhoneControlTaskSession(
      PHONE_CONTROL_TASK_GRANT_MS,
      removed.approval.source,
      removed.approval.taskId,
    );
  }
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

// Immediately revoke pending approvals and active task grants on emergency stop or remote disable.
subscribePhoneControlSettings(() => {
  const settings = getPhoneControlSettings();
  if (settings.emergencyStopped) {
    revokePhoneControlTaskSession();
    denyAllPendingPhoneControlApprovals("emergency_stopped");
    return;
  }
  if (!settings.remoteControlEnabled) {
    if (activeTaskGrant?.source === "remote") {
      revokePhoneControlTaskSession();
    }
    denyPendingPhoneControlApprovals((approval) => approval.source === "remote", "remote_disabled");
  }
});

export function __resetPhoneControlGuardForTests(): void {
  revokePhoneControlTaskSession();
  denyAllPendingPhoneControlApprovals("cancelled");
  approvalCounter = 0;
}
