import { formatProviderPlanName, formatUsageErrorForClient } from "@t3tools/shared/usageFormatCopy";
import { providerClients } from "@t3tools/client-runtime/provider-clients";
import {
  isCodexQuotaPoolEligibleProvider,
  type EnvironmentId,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerSettings,
  type UsageLimitsReport,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { ProviderIcon } from "../../components/ProviderIcon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import {
  buildCodexQuotaPoolSummary,
  formatCodexResetDuration,
  quotaRemainingTone,
  useCodexQuotaPoolText,
  type CodexPoolAccountStatus,
  type CodexQuotaPoolSummary,
  type QuotaRemainingTone,
} from "../../custom/codexQuotaPool";
import { cn } from "../../lib/cn";
import { AccountLimits, ResetCredits } from "../usage/UsageLimitsSection";

const TONE_BAR_CLASS: Record<QuotaRemainingTone, string> = {
  healthy: "bg-emerald-500",
  warning: "bg-amber-500",
  critical: "bg-red-500",
  unavailable: "bg-foreground-muted/35",
};

const TONE_DOT_CLASS: Record<QuotaRemainingTone, string> = {
  healthy: "bg-emerald-500",
  warning: "bg-amber-500",
  critical: "bg-red-500",
  unavailable: "bg-foreground-muted/40",
};

function PooledWindowBar(props: {
  readonly label: string;
  readonly percent: number | null;
  readonly resetsInMs: number | null;
}) {
  const t = useCodexQuotaPoolText();
  const tone = quotaRemainingTone(props.percent);
  const clamped = props.percent === null ? 0 : Math.max(0, Math.min(100, props.percent));
  return (
    <View className="gap-1">
      <View className="flex-row items-center justify-between gap-2">
        <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
          <Text className="text-xs font-t3-medium text-foreground">{props.label}</Text>
          {props.resetsInMs !== null ? (
            <Text numberOfLines={1} className="shrink text-2xs tabular-nums text-foreground-muted">
              ·{" "}
              {t("Resets in {duration}", {
                duration: formatCodexResetDuration(props.resetsInMs, t),
              })}
            </Text>
          ) : null}
        </View>
        <Text className="text-xs font-t3-semibold tabular-nums text-foreground">
          {props.percent === null ? "–" : `${props.percent}%`}
        </Text>
      </View>
      <View className="h-1.5 flex-row overflow-hidden rounded-full bg-subtle">
        <View
          className={cn("h-full rounded-full", TONE_BAR_CLASS[tone])}
          style={{ flex: clamped }}
        />
        <View style={{ flex: 100 - clamped }} />
      </View>
    </View>
  );
}

function PooledCodexAccountCompactRow(props: {
  readonly account: CodexPoolAccountStatus;
  readonly reportAccount: UsageLimitsReport["accounts"][number] | undefined;
  readonly environmentId: EnvironmentId;
  readonly now: number;
  readonly isFirst: boolean;
}) {
  const t = useCodexQuotaPoolText();
  const { account, reportAccount } = props;
  const unusable = !account.usable;
  const dotTone = unusable ? "unavailable" : quotaRemainingTone(account.bottleneckRemainingPercent);
  const statusLabel = account.authIssue
    ? t(account.authIssue)
    : account.blocked
      ? t(account.blocked)
      : !account.available
        ? t("Unavailable")
        : account.exhausted
          ? t("Exhausted")
          : account.usingCredits
            ? t("Using workspace credits")
            : null;
  const resetCreditInput =
    reportAccount?.resetCreditInput ??
    (account.provider.usageLimits?.resetCredits ? { instanceId: account.instanceId } : undefined);
  const credits = reportAccount?.limits.resetCredits ?? account.provider.usageLimits?.resetCredits;

  return (
    <View
      className={cn(
        "gap-1.5 py-2",
        !props.isFirst && "border-t border-border-subtle",
        unusable && "opacity-60",
      )}
    >
      <View className="flex-row items-center gap-1.5">
        <View className={cn("size-2 shrink-0 rounded-full", TONE_DOT_CLASS[dotTone])} />
        <Text numberOfLines={1} className="min-w-0 flex-1 text-xs font-t3-medium text-foreground">
          {account.identity.name}
        </Text>
        {account.identity.plan ? (
          <View className="rounded bg-subtle px-1.5 py-0.5">
            <Text className="text-3xs font-t3-medium text-foreground-muted">
              {formatProviderPlanName(account.identity.plan)}
            </Text>
          </View>
        ) : null}
        {account.active ? (
          <View className="rounded bg-subtle-strong px-1.5 py-0.5">
            <Text className="text-3xs font-t3-semibold text-foreground">
              {t("Primary account")}
            </Text>
          </View>
        ) : null}
        {statusLabel ? (
          <Text
            numberOfLines={1}
            className={cn(
              "text-2xs font-t3-medium",
              account.authIssue || account.blocked || account.exhausted
                ? "text-danger-foreground"
                : "text-foreground-muted",
            )}
          >
            {statusLabel}
          </Text>
        ) : null}
      </View>
      {!unusable ? (
        <View className="flex-row flex-wrap items-center gap-x-3 gap-y-0.5 pl-3.5">
          {account.sessionWindow ? (
            <Text className="text-2xs tabular-nums text-foreground-muted">
              {t("5h {percent}%", { percent: account.sessionWindow.remainingPercent })}
              {account.sessionWindow.resetsInMs !== null
                ? ` · ${formatCodexResetDuration(account.sessionWindow.resetsInMs, t)}`
                : ""}
            </Text>
          ) : null}
          {account.weeklyWindow ? (
            <Text className="text-2xs tabular-nums text-foreground-muted">
              {t("Wk {percent}%", { percent: account.weeklyWindow.remainingPercent })}
              {account.weeklyWindow.resetsInMs !== null
                ? ` · ${formatCodexResetDuration(account.weeklyWindow.resetsInMs, t)}`
                : ""}
            </Text>
          ) : null}
          {!account.sessionWindow && !account.weeklyWindow ? (
            <Text className="text-2xs text-foreground-muted">
              {account.needsRefresh ? t("Refresh due") : t("No quota data")}
            </Text>
          ) : null}
        </View>
      ) : null}
      {resetCreditInput && credits && credits.availableCount > 0 ? (
        <View className="pl-3.5 pt-0.5">
          <ResetCredits
            dense
            environmentId={props.environmentId}
            input={resetCreditInput}
            credits={credits}
            now={props.now}
          />
        </View>
      ) : null}
    </View>
  );
}

function PooledCodexComposerLimits(props: {
  readonly summary: CodexQuotaPoolSummary;
  readonly report: UsageLimitsReport;
  readonly environmentId: EnvironmentId;
  readonly now: number;
  readonly close: ReactNode;
}) {
  const t = useCodexQuotaPoolText();
  const [expanded, setExpanded] = useState(props.summary.accounts.length <= 3);
  const { summary } = props;
  const reportByInstanceId = new Map(
    props.report.accounts.flatMap((account) =>
      account.instanceId ? ([[account.instanceId, account]] as const) : [],
    ),
  );
  const badgeLabel = summary.enabled
    ? summary.threshold === 100
      ? t("Auto-switch · When empty")
      : t("Auto-switch · {threshold}%", { threshold: summary.threshold })
    : t("Auto-switch off");

  return (
    <View className="gap-3 px-4 py-3">
      <View className="flex-row items-center gap-2">
        <ProviderIcon provider="codex" size={16} />
        <View className="min-w-0 flex-1 gap-0.5">
          <View className="flex-row flex-wrap items-center gap-1.5">
            <Text className="text-sm font-t3-semibold text-foreground">
              {t("Codex Smart Quota Pool")}
            </Text>
            <View className="rounded-full bg-subtle px-2 py-0.5">
              <Text className="text-3xs font-t3-medium text-foreground-muted">{badgeLabel}</Text>
            </View>
          </View>
          <Text className="text-2xs tabular-nums text-foreground-muted">
            {t("{usable}/{total} ready", {
              usable: summary.usableCount,
              total: summary.totalCount,
            })}
          </Text>
        </View>
        {props.close}
      </View>

      {summary.poolAuthIssue ? (
        <Text className="text-xs font-t3-medium text-danger-foreground">
          {t(summary.poolAuthIssue)}
        </Text>
      ) : summary.sessionRemainingPercent !== null || summary.weeklyRemainingPercent !== null ? (
        <View className="gap-2.5 rounded-xl bg-subtle/60 px-3 py-2.5">
          {summary.sessionRemainingPercent !== null ? (
            <PooledWindowBar
              label={t("5h")}
              percent={summary.sessionRemainingPercent}
              resetsInMs={summary.sessionResetsInMs}
            />
          ) : null}
          {summary.weeklyRemainingPercent !== null ? (
            <PooledWindowBar
              label={t("Weekly")}
              percent={summary.weeklyRemainingPercent}
              resetsInMs={summary.weeklyResetsInMs}
            />
          ) : null}
        </View>
      ) : (
        <Text className="text-xs text-foreground-muted">{t("No quota data")}</Text>
      )}

      {summary.accounts.length > 3 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => setExpanded((value) => !value)}
          className="flex-row items-center gap-1.5 py-0.5 active:opacity-70"
        >
          <SymbolView
            name={expanded ? "chevron.up" : "chevron.down"}
            size={11}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
          <Text className="text-xs font-t3-medium text-foreground-muted">
            {expanded
              ? t("Hide accounts")
              : t("Inspect accounts ({count})", { count: summary.accounts.length })}
          </Text>
        </Pressable>
      ) : null}

      {expanded ? (
        <View className="border-t border-border-subtle">
          {summary.accounts.map((account, index) => (
            <PooledCodexAccountCompactRow
              key={account.instanceId}
              account={account}
              reportAccount={reportByInstanceId.get(account.instanceId)}
              environmentId={props.environmentId}
              now={props.now}
              isFirst={index === 0}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

export function ComposerUsageLimits({
  report,
  environmentId,
  providers,
  settings,
  activeInstanceId,
  maxHeight,
  onClose,
}: {
  readonly report: UsageLimitsReport;
  readonly environmentId: EnvironmentId;
  readonly providers?: ReadonlyArray<ServerProvider> | undefined;
  readonly settings?:
    | Pick<ServerSettings, "codexQuotaPoolEnabled" | "codexQuotaPoolThreshold">
    | undefined;
  readonly activeInstanceId?: ProviderInstanceId | undefined;
  readonly maxHeight: number;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const now = Date.parse(report.createdAt);
  const close = (
    <Pressable
      accessibilityLabel={gt("Dismiss usage limits")}
      accessibilityRole="button"
      hitSlop={12}
      onPress={onClose}
      className="-me-1 p-1 active:opacity-60"
    >
      <SymbolView name="xmark" size={14} tintColorClassName="accent-icon-muted" type="monochrome" />
    </Pressable>
  );
  const providerById = new Map(
    (providers ?? []).map((provider) => [provider.instanceId, provider] as const),
  );
  const activeProvider = activeInstanceId ? providerById.get(activeInstanceId) : undefined;
  const isCodexContext =
    (activeProvider !== undefined && isCodexQuotaPoolEligibleProvider(activeProvider)) ||
    (activeProvider === undefined &&
      report.accounts.length > 0 &&
      report.accounts.every((account) => {
        const matched = account.instanceId ? providerById.get(account.instanceId) : undefined;
        return matched !== undefined
          ? isCodexQuotaPoolEligibleProvider(matched)
          : account.driver === "codex";
      }));
  const codexPoolSummary =
    isCodexContext && providers
      ? buildCodexQuotaPoolSummary({
          providers,
          settings,
          activeInstanceId,
          now,
        })
      : null;
  const showPooledCodex = codexPoolSummary !== null && codexPoolSummary.isPooled;
  const pooledCodexIds = showPooledCodex
    ? new Set(codexPoolSummary.accounts.map((account) => account.instanceId))
    : null;
  const nonCodexAccounts = showPooledCodex
    ? report.accounts.filter((account) =>
        account.instanceId ? !pooledCodexIds!.has(account.instanceId) : account.driver !== "codex",
      )
    : report.accounts;

  return (
    <View className="overflow-hidden rounded-[20px] border-continuous bg-card">
      <ScrollView bounces={false} showsVerticalScrollIndicator={false} style={{ maxHeight }}>
        {showPooledCodex ? (
          <PooledCodexComposerLimits
            summary={codexPoolSummary}
            report={report}
            environmentId={environmentId}
            now={now}
            close={close}
          />
        ) : null}
        {nonCodexAccounts.map((account, index) => {
          const resetCreditInput =
            account.resetCreditInput ??
            (account.instanceId ? { instanceId: account.instanceId } : undefined);
          const driverLabel = providerClients.get(account.driver)?.label ?? account.driver;
          return (
            <AccountLimits
              key={account.id}
              dense
              first={!showPooledCodex && index === 0}
              driver={account.driver}
              accentColor={account.accentColor}
              label={driverLabel}
              instanceLabel={
                account.instanceId
                  ? account.displayName?.trim() ||
                    (String(account.instanceId) !== String(account.driver)
                      ? account.instanceId
                      : driverLabel)
                  : account.label
              }
              detail={formatProviderPlanName(account.plan) ?? undefined}
              limits={account.limits}
              now={now}
              trailing={!showPooledCodex && index === 0 ? close : undefined}
              footer={
                resetCreditInput && account.limits.resetCredits ? (
                  <ResetCredits
                    dense
                    environmentId={environmentId}
                    input={resetCreditInput}
                    credits={account.limits.resetCredits}
                    now={now}
                  />
                ) : undefined
              }
            />
          );
        })}
        {!showPooledCodex && nonCodexAccounts.length === 0 ? (
          <View className="flex-row items-center gap-3 px-4 pt-3">
            <Text className="min-w-0 flex-1 text-base text-foreground">
              <T>Usage limits</T>
            </Text>
            {close}
          </View>
        ) : null}
        {report.notices.map((notice) => (
          <Text
            key={notice}
            className={
              !showPooledCodex && nonCodexAccounts.length === 0
                ? "px-4 py-3 text-xs text-foreground-muted"
                : "border-t border-border-subtle px-4 py-3 text-xs text-foreground-muted"
            }
          >
            {formatUsageErrorForClient(notice, resolve)}
          </Text>
        ))}
      </ScrollView>
    </View>
  );
}
