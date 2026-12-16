import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { accountTitle, type GuardOverview } from "@t3tools/shared/custom/guard";
import { collectHttpQuotaSources, magpieQuotaSummary } from "@t3tools/shared/usageLimits";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { StyleSheet, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { resolveMobileCustomApiConnection } from "../../custom/customApiClient";
import { fetchCustomApi } from "../../custom/customHttp";
import {
  compareAccounts,
  describeAccount,
  type WindowReading,
} from "../../custom/guardAccountStatus";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { useNowMinuteMs } from "../../lib/clock";
import { useGlimmerDepthTokens } from "../../lib/useGlimmerDepthTokens";
import { useTabScreenActive } from "../../lib/useTabScreenActive";
import { environmentPresentations } from "../../state/presentation";
import { useEnvironmentQuery } from "../../state/query";
import { environmentSession } from "../../state/session";
import { useWorkspaceScrollInsets } from "../layout/workspace/useWorkspaceScrollInsets";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { UsageStatusCard } from "./UsageStatusCard";

const magpieAccountsAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    const prepared = Option.getOrNull(
      get(environmentSession.preparedConnectionValueAtom(environmentId)),
    );
    const connection = prepared && resolveMobileCustomApiConnection(prepared);
    return Effect.tryPromise({
      try: async (signal) => {
        if (!connection) return null;
        const response = await fetchCustomApi({
          connection,
          pathname: "/api/custom/ai-guard/status",
          method: "POST",
          includeJsonContentType: true,
          body: "{}",
          signal,
          timeoutMs: 18_000,
        });
        if (!response.ok) return null;
        const data = (await response.json()) as Partial<GuardOverview>;
        return Array.isArray(data?.accounts) ? data.accounts : null;
      },
      catch: () => null,
    });
  }).pipe(Atom.withLabel("magpie-account-details")),
);

function QuotaReading({
  title,
  reading,
}: {
  readonly title: string;
  readonly reading: WindowReading | undefined;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const tokens = useGlimmerDepthTokens();
  const left = reading?.left;
  const value =
    left == null
      ? reading?.reset
        ? gt("Reset, no data")
        : gt("Awaiting data")
      : gt("{percent}% left", { percent: left > 0 && left < 1 ? "<1" : Math.round(left) });
  const reset =
    reading && !reading.reset && Number.isFinite(reading.at)
      ? new Date(reading.at).toLocaleString(locale, {
          month: "numeric",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        })
      : null;
  return (
    <Text
      numberOfLines={1}
      adjustsFontSizeToFit
      minimumFontScale={0.75}
      accessibilityLabel={`${title} · ${value}${reset ? ` · ${gt("Resets at {time}", { time: reset })}` : ""}`}
      className="flex-1 text-xs tabular-nums"
      style={{ color: left === 0 ? tokens.bad : tokens.t2 }}
    >
      {title} {value}
      {reset ? ` · ${reset}` : ""}
    </Text>
  );
}

export function MagpieQuotaDetailScreen({ sourceKey }: { readonly sourceKey: string }) {
  const gt = useGT();
  const tokens = useGlimmerDepthTokens();
  const scrollInsets = useWorkspaceScrollInsets();
  const active = useTabScreenActive();
  const now = useNowMinuteMs(active);
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const source = collectHttpQuotaSources(presentations).find(({ key }) => key === sourceKey);
  const summary = source && magpieQuotaSummary(source);
  const accountQuery = useEnvironmentQuery(
    active && source && summary ? magpieAccountsAtom(source.environmentId) : null,
  );
  const accounts = (accountQuery.data ?? [])
    .filter(({ provider }) => provider === "codex")
    .map((account) => describeAccount(account, now, gt))
    .sort(compareAccounts);

  return (
    <SettingsScreen title={summary?.name ?? gt("Account", { $context: "screen title" })}>
      <ScreenScrollView
        className="flex-1"
        style={scrollInsets}
        contentInsetAdjustmentBehavior="never"
        contentContainerClassName="gap-3 px-4 pb-8 pt-2"
      >
        {source && summary ? (
          <View className="gap-2 rounded-2xl bg-grouped-card p-3.5">
            <Text className="text-sm font-t3-medium">{summary.summary}</Text>
            <View className="flex-row gap-2">
              {source.quotaAccounts?.[0]?.windows.map((window) => (
                <Text key={window.id} className="flex-1 text-sm tabular-nums text-foreground-muted">
                  {window.kind === "session" ? gt("5 hours") : gt("This week")}{" "}
                  {gt("{percent}% left", { percent: Math.round(100 - window.usedPercent) })}
                </Text>
              ))}
            </View>
          </View>
        ) : null}
        {accounts.length > 0 ? (
          <View className="rounded-2xl bg-grouped-card px-3.5">
            {accounts.map(({ a, group, label, five, week }, index) => (
              <View
                key={a.id}
                className="gap-1 border-border-subtle py-2"
                style={{ borderTopWidth: index ? StyleSheet.hairlineWidth : 0 }}
              >
                <View className="flex-row items-center gap-2">
                  <Text
                    className="flex-1 text-sm font-t3-medium"
                    numberOfLines={1}
                    ellipsizeMode="middle"
                  >
                    {accountTitle(a)}
                  </Text>
                  {label || group === "pending" ? (
                    <Text
                      className="max-w-[55%] text-xs"
                      numberOfLines={1}
                      style={{ color: group === "available" ? tokens.t3 : tokens.bad }}
                    >
                      {label || gt("Awaiting data")}
                    </Text>
                  ) : null}
                </View>
                <View className="flex-row gap-2">
                  <QuotaReading title={gt("5h")} reading={five} />
                  <QuotaReading title={gt("This week")} reading={week} />
                </View>
              </View>
            ))}
          </View>
        ) : (
          <UsageStatusCard
            tokens={tokens}
            busy={accountQuery.isPending}
            messages={[
              accountQuery.isPending
                ? gt("Refreshing limits…")
                : accountQuery.data
                  ? gt("{source}: No accounts reported.", { source: "Magpie" })
                  : gt("Could not read Magpie account details."),
            ]}
            action={
              summary && !accountQuery.isPending
                ? { label: gt("Retry"), onPress: accountQuery.refresh }
                : undefined
            }
          />
        )}
      </ScreenScrollView>
    </SettingsScreen>
  );
}
