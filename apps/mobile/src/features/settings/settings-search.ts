import { foldSearchQuery, rankSearchItems, scoreSearchTerms } from "@t3tools/shared/paletteSearch";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";

import type { ConnectedFeatures } from "../layout/workspace/optional-features";
import {
  settingsEntryAvailable,
  type SettingsPageTarget,
} from "./components/settings-page-targets";

const PULL_REQUEST_SETTINGS_TERMS = [
  msg("pull requests", { $context: "settings search keyword" }),
  msg("co-authors", { $context: "settings search keyword" }),
  msg("agent credits", { $context: "settings search keyword" }),
];

/** What each page holds besides its row's label, so search finds a setting by its own name. */
const SETTINGS_SEARCH_TERMS = {
  account: [
    msg("sign in", { $context: "settings search keyword" }),
    msg("sign out", { $context: "settings search keyword" }),
    msg("login", { $context: "settings search keyword" }),
    "clerk",
    msg("connect", { $context: "settings search keyword" }),
  ],
  aiGuard: ["守卫", "guard"],
  pullRequests: [msg("Pull requests"), "PRs"],
  issues: [msg("Issues")],
  SettingsUsage: [
    msg("Limits", { $context: "usage view tab, subscription limits" }),
    msg("Cost", { $context: "usage view tab" }),
    msg("Text usage", { $context: "usage view tab, tokens" }),
    "tokens",
    "quota",
    "额度",
    "用量",
    "费用",
    "余额",
  ],
  SettingsEnvironments: [
    msg("Environments"),
    "电脑",
    msg("servers", { $context: "settings search keyword" }),
    msg("connections", { $context: "settings search keyword" }),
    msg("pair", { $context: "settings search keyword" }),
    msg("add environment", { $context: "settings search keyword" }),
    msg("remote", { $context: "settings search keyword" }),
    "tailscale",
  ],
  FileTransfer: ["文件互传", "互传", "传文件", "电脑文件", "下载", "transfer", "file", "clipboard"],
  Mail: ["邮箱", "邮件", "mail", "email"],
  SystemMetrics: [
    "电脑性能",
    "性能",
    "监控",
    "cpu",
    "gpu",
    "内存",
    "磁盘",
    "网速",
    "metrics",
    "monitor",
  ],
  SettingsNotifications: [
    msg("push", { $context: "settings search keyword" }),
    msg("alerts", { $context: "settings search keyword" }),
    msg("live activity", { $context: "settings search keyword" }),
    msg("agent activity", { $context: "settings search keyword" }),
    "bark",
    "推送",
  ],
  SettingsAppearance: [
    msg("theme", { $context: "settings search keyword" }),
    msg("dark mode", { $context: "settings search keyword" }),
    msg("light mode", { $context: "settings search keyword" }),
    msg("colors", { $context: "settings search keyword" }),
    msg("font size", { $context: "settings search keyword" }),
    msg("text size", { $context: "settings search keyword" }),
    msg("code", { $context: "settings search keyword" }),
    msg("diffs", { $context: "settings search keyword" }),
    msg("terminal", { $context: "settings search keyword" }),
    msg("word break", { $context: "settings search keyword" }),
    msg("math", { $context: "settings search keyword" }),
    msg("tool calls in chat", { $context: "settings search keyword" }),
    msg("hide tool calls", { $context: "settings search keyword" }),
    msg("commands edits searches", { $context: "settings search keyword" }),
    msg("work log", { $context: "settings search keyword" }),
    msg("zen", { $context: "settings search keyword" }),
    msg("final answers only", { $context: "settings search keyword" }),
  ],
  SettingsNavigation: [
    msg("tabs", { $context: "settings search keyword" }),
    msg("tab order", { $context: "settings search keyword" }),
    msg("reorder", { $context: "settings search keyword" }),
    msg("hide tabs", { $context: "settings search keyword" }),
  ],
  SettingsKeyboard: [
    msg("return key", { $context: "settings search keyword" }),
    msg("send message", { $context: "settings search keyword" }),
    msg("new line", { $context: "settings search keyword" }),
    msg("hardware keyboard", { $context: "settings search keyword" }),
  ],
  SettingsVoice: [
    msg("microphone", { $context: "settings search keyword" }),
    msg("dictation", { $context: "settings search keyword" }),
    msg("transcription", { $context: "settings search keyword" }),
    msg("transcribe on", { $context: "settings search keyword" }),
    msg("transcription model", { $context: "settings search keyword" }),
    msg("this device", { $context: "settings search keyword" }),
    msg("environment", { $context: "settings search keyword" }),
    msg("on-device", { $context: "settings search keyword" }),
    msg("audio input", { $context: "settings search keyword" }),
    msg("preferred microphone", { $context: "settings search keyword" }),
    msg("microphone order", { $context: "settings search keyword" }),
    msg("bluetooth", { $context: "settings search keyword" }),
  ],
  SettingsScheduledTasks: [
    msg("automations", { $context: "settings search keyword" }),
    msg("schedule", { $context: "settings search keyword" }),
    "cron",
    msg("recurring", { $context: "settings search keyword" }),
    msg("webhook", { $context: "settings search keyword" }),
  ],
  SettingsProjectOverview: [
    msg("project", { $context: "settings search keyword" }),
    msg("overview", { $context: "settings search keyword" }),
    msg("checkouts", { $context: "settings search keyword" }),
    msg("delete project", { $context: "settings search keyword" }),
  ],
  SettingsOrganization: [
    msg("language", { $context: "settings search keyword" }),
    msg("locale", { $context: "settings search keyword" }),
    msg("translation", { $context: "settings search keyword" }),
    msg("english", { $context: "settings search keyword" }),
    msg("project grouping", { $context: "settings search keyword" }),
    msg("group projects", { $context: "settings search keyword" }),
    msg("organization", { $context: "settings search keyword" }),
    msg("sidebar", { $context: "settings search keyword" }),
    msg("working section", { $context: "settings search keyword" }),
    msg("new threads", { $context: "settings search keyword" }),
    msg("last project", { $context: "settings search keyword" }),
  ],
  SettingsThreads: [
    msg("new threads", { $context: "settings search keyword" }),
    msg("default workspace", { $context: "settings search keyword" }),
    msg("default permissions", { $context: "settings search keyword" }),
    msg("access", { $context: "settings search keyword" }),
    msg("response streaming", { $context: "settings search keyword" }),
    msg("preview browser", { $context: "settings search keyword" }),
    msg("browser access", { $context: "settings search keyword" }),
    msg("auto-settle", { $context: "settings search keyword" }),
    msg("settle", { $context: "settings search keyword" }),
    msg("snooze", { $context: "settings search keyword" }),
    msg("usage limits", { $context: "settings search keyword" }),
    msg("auto-resume", { $context: "settings search keyword" }),
    msg("thread behavior", { $context: "settings search keyword" }),
  ],
  SettingsFollowUp: [
    msg("follow-ups", { $context: "settings search keyword" }),
    msg("queue", { $context: "settings search keyword" }),
    msg("steer", { $context: "settings search keyword" }),
    msg("while the agent is running", { $context: "settings search keyword" }),
  ],
  SettingsArchive: [
    msg("archive", { $context: "settings search keyword" }),
    msg("archived", { $context: "settings search keyword" }),
    msg("restore", { $context: "settings search keyword" }),
    msg("unarchive", { $context: "settings search keyword" }),
  ],
  SettingsProviderAccounts: [
    msg("provider accounts", { $context: "settings search keyword" }),
    "codex",
    "claude",
    "cursor",
    "opencode",
    "ollama",
    "custom api",
    "第三方",
    "中转",
    "接口",
    msg("sign in", { $context: "settings search keyword" }),
    msg("login", { $context: "settings search keyword" }),
    msg("auth", { $context: "settings search keyword" }),
  ],
  SettingsQuotaPool: [
    "codex",
    "智能额度池",
    "额度池",
    "自动切号",
    "切号阈值",
    "模型回退",
    "回退链",
    "满载",
    "fallback",
    "quota pool",
  ],
  SettingsPhoneLocalControl: [
    "本机运行",
    "手机本机",
    "操控手机",
    "本地模型",
    "离线",
    "无障碍",
    "快捷指令",
    "紧急停止",
    "安全护栏",
    "电脑远控",
    "wda",
    "ollama",
    "openai",
    "anthropic",
    "gemini",
    "phone control",
    "on-device",
    "local runtime",
  ],
  SettingsEnvironmentSourceControl: [
    "git",
    msg("default branch", { $context: "settings search keyword" }),
    msg("automatically pull", { $context: "settings search keyword" }),
    msg("clone into host folders", { $context: "settings search keyword" }),
    "ghq",
  ],
  SettingsWorktrees: [
    msg("worktree", { $context: "settings search keyword" }),
    msg("branch naming", { $context: "settings search keyword" }),
    msg("branch prefix", { $context: "settings search keyword" }),
    msg("submodules", { $context: "settings search keyword" }),
    msg("start from remote", { $context: "settings search keyword" }),
  ],
  SettingsLabs: [
    msg("beta", { $context: "settings search keyword" }),
    msg("linked environments", { $context: "settings search keyword" }),
    msg("link machine", { $context: "settings search keyword" }),
    msg("fast worktree checkout", { $context: "settings search keyword" }),
    msg("clone cache", { $context: "settings search keyword" }),
    msg("agent feedback", { $context: "settings search keyword" }),
  ],
  SettingsEnvironmentMaintenance: [
    msg("updates", { $context: "settings search keyword" }),
    msg("provider updates", { $context: "settings search keyword" }),
    msg("restart", { $context: "settings search keyword" }),
    msg("manage environments", { $context: "settings search keyword" }),
  ],
  SettingsClientStorage: [
    "会话",
    "数据管理",
    "清理",
    "缓存",
    "瘦身",
    "session data",
    "cache",
    "storage",
  ],
  SettingsAbout: [
    msg("version", { $context: "settings search keyword" }),
    msg("what's new", { $context: "settings search keyword" }),
    msg("release notes", { $context: "settings search keyword" }),
    msg("changelog", { $context: "settings search keyword" }),
    msg("diagnostics", { $context: "settings search keyword" }),
    msg("client storage", { $context: "settings search keyword" }),
    msg("cache", { $context: "settings search keyword" }),
    msg("legal", { $context: "settings search keyword" }),
    msg("privacy", { $context: "settings search keyword" }),
    msg("terms", { $context: "settings search keyword" }),
    msg("open source licenses", { $context: "settings search keyword" }),
  ],
} satisfies Partial<
  Record<
    | SettingsPageTarget
    | "pullRequests"
    | "issues"
    | "aiGuard"
    | "account"
    | "FileTransfer"
    | "Mail"
    | "SystemMetrics",
    readonly string[]
  >
>;
const termsById: ReadonlyMap<string, readonly string[]> = new Map(
  Object.entries(SETTINGS_SEARCH_TERMS),
);

export interface SettingsSearchRow {
  readonly id: string;
  readonly label: string;
}

export interface SettingsSearchSection<Row extends SettingsSearchRow> {
  readonly title?: string;
  readonly showQuotaSummary?: boolean;
  readonly rows: readonly Row[];
}

/**
 * Keeps the rows whose label, section, or page contents match `query`, in list order, and drops
 * sections left empty. Matching is the command palette's, so both searches agree.
 */
export function filterSettingsSections<
  Row extends SettingsSearchRow,
  Section extends SettingsSearchSection<Row>,
>(
  sections: readonly Section[],
  query: string,
  features: ConnectedFeatures,
  resolve: MessageResolver = m,
): Section[] {
  const normalizedQuery = foldSearchQuery(query);
  const available = sections.map((section) => ({
    ...section,
    rows: section.rows.filter((row) => settingsEntryAvailable(row.id, features)),
  }));
  const rows = available.flatMap((section) =>
    section.rows.map((row) => ({ row, section: section.title })),
  );
  const matched = normalizedQuery
    ? new Set(
        rankSearchItems(rows, ({ row, section }, options) =>
          scoreSearchTerms(
            normalizedQuery,
            [
              row.label,
              ...(section ? [section] : []),
              ...(termsById.get(row.id) ?? []).map((term) => resolve(term)),
              ...(row.id === "SettingsEnvironmentSourceControl" && features.pullRequestsEnabled
                ? PULL_REQUEST_SETTINGS_TERMS.map((term) => resolve(term))
                : []),
            ],
            options,
          ),
        ).map(({ item }) => item.row),
      )
    : null;
  return available.flatMap((section) => {
    const kept = matched ? section.rows.filter((row) => matched.has(row)) : section.rows;
    return kept.length || (!normalizedQuery && section.showQuotaSummary)
      ? [{ ...section, rows: kept }]
      : [];
  });
}
