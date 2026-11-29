export type ThreadFailureCategory =
  | "model_capacity"
  | "network_proxy"
  | "permission_blocked"
  | "missing_dependency"
  | "build_or_test_failed"
  | "git_conflict"
  | "unknown";

export type ThreadFailureActionKind =
  | "switch_fallback_model"
  | "retry"
  | "restore_checkpoint"
  | "inspect_logs"
  | "adjust_permissions";

export type ThreadFailureSeverity = "warning" | "danger";

export interface ThreadFailureAction {
  readonly kind: ThreadFailureActionKind;
  readonly label: string;
  readonly primary: boolean;
}

export interface ThreadFailureDiagnosticInput {
  readonly errorMessage?: string | null | undefined;
  readonly errorClass?: string | null | undefined;
  readonly errorCode?: string | null | undefined;
  readonly hasFallbackModel?: boolean | undefined;
  readonly canRetry?: boolean | undefined;
  readonly canRestoreCheckpoint?: boolean | undefined;
  readonly hasLogs?: boolean | undefined;
  readonly canAdjustPermissions?: boolean | undefined;
}

export interface ThreadFailureDiagnosis {
  readonly category: ThreadFailureCategory;
  readonly title: string;
  readonly summary: string;
  readonly suggestion: string;
  readonly severity: ThreadFailureSeverity;
  readonly actions: readonly ThreadFailureAction[];
  readonly rawDetails: string;
}

export const FAILURE_ACTION_LABELS: Readonly<Record<ThreadFailureActionKind, string>> = {
  switch_fallback_model: "切备用模型重试",
  retry: "重新运行",
  restore_checkpoint: "恢复检查点",
  inspect_logs: "查看日志",
  adjust_permissions: "调整权限",
};

export const FAILURE_CATEGORY_LABELS: Readonly<Record<ThreadFailureCategory, string>> = {
  model_capacity: "模型容量",
  network_proxy: "网络代理",
  permission_blocked: "权限审批",
  missing_dependency: "环境依赖",
  build_or_test_failed: "构建测试",
  git_conflict: "Git 状态",
  unknown: "异常诊断",
};

export const FAILURE_DIAGNOSTIC_UI_COPY = {
  dismissLabel: "关闭诊断提示",
  showRawDetails: "查看原始报错",
  hideRawDetails: "收起原始报错",
  rawDetailsHeading: "原始报错（敏感信息已自动脱敏）",
  copyRawDetails: "复制报错",
  copiedRawDetails: "已复制",
  copyRawDetailsAria: "复制原始报错",
  copiedRawDetailsAria: "已复制原始报错",
} as const;

export function formatFallbackModelSuggestionHint(fallbackModelLabel: string): string {
  const trimmed = fallbackModelLabel.trim();
  return trimmed.length > 0 ? `（备用模型：${trimmed}）` : "";
}

interface CategoryProfile {
  readonly title: string;
  readonly summary: string;
  readonly suggestion: string;
  readonly severity: ThreadFailureSeverity;
  readonly actions: readonly ThreadFailureActionKind[];
}

const CATEGORY_PROFILES: Readonly<
  Record<Exclude<ThreadFailureCategory, "unknown">, CategoryProfile>
> = {
  model_capacity: {
    title: "当前模型繁忙或额度受限",
    summary: "当前所选模型暂时满载、触发频率限制，或可用额度已达上限，暂时无法继续响应。",
    suggestion: "建议先切换到备用模型重试；如果不急，也可以稍等片刻后重新运行。",
    severity: "warning",
    actions: ["switch_fallback_model", "retry"],
  },
  network_proxy: {
    title: "网络或代理连接不稳定",
    summary: "请求在连接服务端或外部接口时中断、超时，或受到当前网络代理与安全证书配置影响。",
    suggestion: "建议先确认网络与代理连接正常后重新运行；若持续失败，可查看日志排查具体地址。",
    severity: "warning",
    actions: ["retry", "inspect_logs"],
  },
  permission_blocked: {
    title: "权限不足或审批受阻",
    summary: "任务缺少所需的文件、命令或账号授权，或操作被当前的审批与沙箱权限策略拦截。",
    suggestion: "建议先调整权限或确认账号登录授权状态，查看日志核对受限操作后再重新运行。",
    severity: "danger",
    actions: ["adjust_permissions", "inspect_logs", "retry"],
  },
  missing_dependency: {
    title: "缺少依赖包或本机命令",
    summary: "执行过程中找不到需要的命令行工具、依赖模块或目标文件路径，本机环境尚未就绪。",
    suggestion: "建议先查看日志确认缺失的命令或依赖名称，完成安装配置后再重新运行。",
    severity: "danger",
    actions: ["inspect_logs", "retry"],
  },
  build_or_test_failed: {
    title: "构建或测试检查未通过",
    summary: "代码在编译、类型检查或自动化测试阶段出现错误，当前改动未能通过校验。",
    suggestion: "建议先查看日志定位具体报错并修复后再重新运行；若改动已偏离预期，可先恢复检查点。",
    severity: "danger",
    actions: ["retry", "restore_checkpoint", "inspect_logs"],
  },
  git_conflict: {
    title: "Git 工作区存在冲突或锁定",
    summary: "当前仓库存在合并冲突、未完成的变基状态或锁文件占用，导致改动无法安全写入。",
    suggestion: "建议先恢复到上一个稳定检查点，或查看日志确认冲突文件与锁状态后再继续。",
    severity: "danger",
    actions: ["restore_checkpoint", "inspect_logs"],
  },
};

const UNKNOWN_ACTIONS: readonly ThreadFailureActionKind[] = ["retry", "inspect_logs"];

const MODEL_CAPACITY_CLASSES = new Set([
  "usage_limit",
  "rate_limit",
  "quota_exceeded",
  "quota",
  "capacity",
  "overloaded",
]);

const PERMISSION_CLASSES = new Set([
  "permission_error",
  "auth",
  "auth_error",
  "authentication_error",
  "authorization_error",
  "permission",
]);

const NETWORK_CLASSES = new Set(["transport_error", "network", "network_error", "timeout"]);

const MODEL_CAPACITY_PATTERN =
  /usage[_ -]?limit|selected model is at capacity|\bat capacity\b|\boverloaded\b|rate[ _-]?limit|too many requests|\b429\b|\b529\b|\bquota\b|insufficient[_ ]quota|credit balance is too low|out of credits|spend(?:ing)? limit|plan limit|reached your .*limit|\bcooldown\b|cooling down|high demand|chatgpt_(?:workspace_)?usage_limit/i;

const GIT_CONFLICT_PATTERN =
  /merge conflict|CONFLICT\s*\(|unmerged paths|not a git repository|cannot lock ref|\brebase\b|index\.lock|\bdiverged\b|(?:dirty|unclean|not clean|uncommitted|overwritten|modified|changes?|conflict|checkout|stash|git).{0,40}\bworking tree\b|\bworking tree\b.{0,40}(?:dirty|unclean|not clean|has uncommitted|uncommitted|overwritten|modified|changes?|conflict|locked|clean)/i;

const PERMISSION_PATTERN =
  /\bEACCES\b|\bEPERM\b|permission denied|\bunauthorized\b|\bforbidden\b|\b401\b|\b403\b|scope required|approval (?:declined|denied|rejected)|\bsandbox\b|operation not permitted|not logged in|invalid[_ ]credential|invalid[_ ]api[_ ]key|authentication failed|auth(?:entication)? (?:failed|expired|required)|session expired|token.*expired|sign in again|requires oauth/i;

const MISSING_DEPENDENCY_PATTERN =
  /\bENOENT\b|command not found|is not recognized as|cannot find module|ModuleNotFoundError|no such file or directory|\bnot installed\b|spawn\s+.+\s+ENOENT|ERR_MODULE_NOT_FOUND|executable file not found|cannot find package/i;

const NETWORK_PROXY_PATTERN =
  /\b(?:ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|ERR_PROXY)\b|fetch failed|failed to fetch|socket hang up|network error|network request failed|connection (?:refused|reset|closed|lost|aborted|timed out)|\bproxy\b|\b(?:502|503|504)\b|bad gateway|service unavailable|gateway timeout|\b(?:TLS|SSL)\b|CERT_|UNABLE_TO_VERIFY_LEAF_SIGNATURE|SELF_SIGNED_CERT|timed out|deadline exceeded/i;

const BUILD_OR_TEST_CASE_INSENSITIVE_PATTERN =
  /error\s+TS\d+|\bAssertionError\b|\bSyntaxError\b|\bTypeError\b|\bReferenceError\b|build failed|compilation failed|compile failed|typecheck failed|tests? failed|exited with code|npm ERR!|pnpm ERR!|ERR_PNPM_/i;

const BUILD_OR_TEST_FAIL_LINE_PATTERN = /(?:^|[\s\r\n])FAIL\s+/;

const REDACTED = "[REDACTED]";

export function redactFailureDetails(raw: string): string {
  let result = raw;

  // Mask Authorization-style headers and scheme tokens (Bearer / DPoP / Basic).
  result = result.replace(/\b(Bearer|DPoP|Basic)\s+([A-Za-z0-9._~+/=-]{6,})/gi, `$1 ${REDACTED}`);

  // Mask JSON key-value credentials, e.g. "api_key": "secret" or "token":"secret".
  result = result.replace(
    /("(?:api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|auth[_-]?token|client[_-]?secret|secret[_-]?key|private[_-]?key|token|password|passwd|authorization)"\s*:\s*")([^"\r\n]+)(")/gi,
    `$1${REDACTED}$3`,
  );

  // Mask query-string, env, and header assignments, e.g. api_key=xxx, token: xxx, x-api-key: xxx.
  result = result.replace(
    /\b((?:x-)?api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|auth[_-]?token|client[_-]?secret|secret[_-]?key|private[_-]?key|token|password|passwd|authorization)(\s*[=:]\s*)(?:"([^"\r\n]*)"|'([^'\r\n]*)'|([^\s&,;)}\]'"]+))/gi,
    (
      match,
      key: string,
      sep: string,
      doubleQuoted?: string,
      singleQuoted?: string,
      unquoted?: string,
    ) => {
      if (doubleQuoted !== undefined) return `${key}${sep}"${REDACTED}"`;
      if (singleQuoted !== undefined) return `${key}${sep}'${REDACTED}'`;
      if (unquoted && /^(?:Bearer|DPoP|Basic|\[REDACTED\])$/i.test(unquoted)) {
        return match;
      }
      return `${key}${sep}${REDACTED}`;
    },
  );

  // Mask common provider secret prefixes even when not preceded by a key name.
  result = result.replace(
    /\b(?:sk-(?:ant-|proj-|live-|test-)?[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9_]{10,}|github_pat_[A-Za-z0-9_]{10,}|AIza[A-Za-z0-9_-]{12,}|xox[baprs]-[A-Za-z0-9-]{10,})\b/g,
    REDACTED,
  );

  return result;
}

interface UnwrappedErrorPayload {
  readonly message: string;
  readonly code: string | null;
}

function unwrapStructuredErrorMessage(raw: string): UnwrappedErrorPayload {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{")) {
    return { message: trimmed, code: null };
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (typeof parsed !== "object" || parsed === null) {
      return { message: trimmed, code: null };
    }
    const record = parsed as Record<string, unknown>;
    const nested =
      typeof record.error === "object" && record.error !== null
        ? (record.error as Record<string, unknown>)
        : null;
    const candidateMessage =
      typeof nested?.message === "string" && nested.message.trim().length > 0
        ? nested.message.trim()
        : typeof record.message === "string" && record.message.trim().length > 0
          ? record.message.trim()
          : trimmed;
    const candidateCode =
      typeof nested?.code === "string" && nested.code.trim().length > 0
        ? nested.code.trim()
        : typeof record.code === "string" && record.code.trim().length > 0
          ? record.code.trim()
          : null;
    return { message: candidateMessage, code: candidateCode };
  } catch {
    return { message: trimmed, code: null };
  }
}

function normalizeToken(value: string | null | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

function stripNoisePrefixes(line: string): string {
  let cleaned = line.trim();
  const prefixPattern =
    /^(?:(?:uncaught\s+)?(?:fatal\s+)?(?:provider|runtime|agent|session|thread|turn|task|run|rpc|internal|unexpected)?\s*error|(?:task|run|turn|execution)\s+failed|failed\s+to\s+execute)\s*[:：-]\s*/i;
  for (let i = 0; i < 4; i += 1) {
    const next = cleaned.replace(prefixPattern, "").trim();
    if (next === cleaned || next.length === 0) break;
    cleaned = next;
  }
  return cleaned;
}

function cleanUnknownExcerpt(unwrappedMessage: string): string {
  const sanitized = redactFailureDetails(unwrappedMessage);
  const lines = sanitized
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .filter((line) => !/^at\s+\S+/u.test(line))
    .filter(
      (line) => !/^(?:stack(?:\s+trace)?|traceback\s*\(most recent call last\))\s*:?$/i.test(line),
    )
    .filter((line) => !/^file\s+"[^"]+",\s+line\s+\d+/i.test(line));

  const firstMeaningful = lines[0] ?? sanitized.trim();
  const singleLine = stripNoisePrefixes(firstMeaningful).replace(/\s+/g, " ").trim();
  if (singleLine.length === 0) return "";
  return singleLine.length > 140 ? `${singleLine.slice(0, 139).trimEnd()}…` : singleLine;
}

function isActionAvailable(
  kind: ThreadFailureActionKind,
  input: ThreadFailureDiagnosticInput,
): boolean {
  switch (kind) {
    case "switch_fallback_model":
      return input.hasFallbackModel !== false;
    case "retry":
      return input.canRetry !== false;
    case "restore_checkpoint":
      return input.canRestoreCheckpoint !== false;
    case "inspect_logs":
      return input.hasLogs !== false;
    case "adjust_permissions":
      return input.canAdjustPermissions !== false;
  }
}

function buildFilteredActions(
  candidates: readonly ThreadFailureActionKind[],
  input: ThreadFailureDiagnosticInput,
): readonly ThreadFailureAction[] {
  const available = candidates.filter((kind) => isActionAvailable(kind, input));
  return available.map((kind, index) => ({
    kind,
    label: FAILURE_ACTION_LABELS[kind],
    primary: index === 0,
  }));
}

function classifyFailureCategory(
  normalizedClass: string,
  combinedSignalText: string,
): ThreadFailureCategory {
  if (
    MODEL_CAPACITY_CLASSES.has(normalizedClass) ||
    MODEL_CAPACITY_PATTERN.test(combinedSignalText)
  ) {
    return "model_capacity";
  }

  if (GIT_CONFLICT_PATTERN.test(combinedSignalText)) {
    return "git_conflict";
  }

  if (PERMISSION_CLASSES.has(normalizedClass) || PERMISSION_PATTERN.test(combinedSignalText)) {
    return "permission_blocked";
  }

  if (MISSING_DEPENDENCY_PATTERN.test(combinedSignalText)) {
    return "missing_dependency";
  }

  if (NETWORK_CLASSES.has(normalizedClass) || NETWORK_PROXY_PATTERN.test(combinedSignalText)) {
    return "network_proxy";
  }

  if (
    BUILD_OR_TEST_CASE_INSENSITIVE_PATTERN.test(combinedSignalText) ||
    BUILD_OR_TEST_FAIL_LINE_PATTERN.test(combinedSignalText)
  ) {
    return "build_or_test_failed";
  }

  return "unknown";
}

export function diagnoseThreadFailure(
  input: ThreadFailureDiagnosticInput,
): ThreadFailureDiagnosis | null {
  const rawMessage = normalizeToken(input.errorMessage);
  const rawClass = normalizeToken(input.errorClass);
  const rawCode = normalizeToken(input.errorCode);

  if (rawMessage.length === 0 && rawClass.length === 0 && rawCode.length === 0) {
    return null;
  }

  const unwrapped = unwrapStructuredErrorMessage(rawMessage);
  const effectiveCode = rawCode || unwrapped.code || "";
  const normalizedClass = rawClass.toLowerCase();
  const signalParts = [unwrapped.message, rawMessage, rawClass, effectiveCode].filter(
    (part) => part.length > 0,
  );
  const combinedSignalText = signalParts.join("\n");

  const fallbackRawDetails = [
    rawClass ? `errorClass=${rawClass}` : "",
    effectiveCode ? `errorCode=${effectiveCode}` : "",
  ]
    .filter((part) => part.length > 0)
    .join(" ");

  const rawDetails = redactFailureDetails(rawMessage || fallbackRawDetails);
  const category = classifyFailureCategory(normalizedClass, combinedSignalText);

  if (category !== "unknown") {
    const profile = CATEGORY_PROFILES[category];
    return {
      category,
      title: profile.title,
      summary: profile.summary,
      suggestion: profile.suggestion,
      severity: profile.severity,
      actions: buildFilteredActions(profile.actions, input),
      rawDetails,
    };
  }

  const excerpt = cleanUnknownExcerpt(unwrapped.message || rawMessage);
  const summary =
    excerpt.length > 0
      ? `执行被意外中断：${excerpt}。`
      : effectiveCode.length > 0
        ? `服务端返回异常状态（${effectiveCode}），当前步骤未能完成。`
        : "执行过程中出现未分类异常，当前步骤未能顺利完成。";

  return {
    category: "unknown",
    title: "执行过程遇到意外中断",
    summary,
    suggestion: "建议先查看原始报错或日志定位具体原因，再重新运行当前任务。",
    severity: "danger",
    actions: buildFilteredActions(UNKNOWN_ACTIONS, input),
    rawDetails,
  };
}
