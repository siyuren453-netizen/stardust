import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import type { GuardOverview } from "@t3tools/shared/custom/guard";
import { collectHttpQuotaSources, magpieQuotaSummary } from "@t3tools/shared/usageLimits";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useState } from "react";

import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { resolveMobileCustomApiConnection } from "../../custom/customApiClient";
import { fetchCustomApi } from "../../custom/customHttp";
import { GuardQuotaCard, useGuardQuotaTime } from "../../custom/GuardQuotaCard";
import { useGlimmerDepthTokens } from "../../lib/useGlimmerDepthTokens";
import { useTabScreenActive } from "../../lib/useTabScreenActive";
import { environmentPresentations } from "../../state/presentation";
import { useEnvironmentQuery } from "../../state/query";
import { environmentSession } from "../../state/session";
import { useWorkspaceScrollInsets } from "../layout/workspace/useWorkspaceScrollInsets";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { UsageStatusCard } from "./UsageStatusCard";

import { useNavigation } from "@react-navigation/native";
import { pushSettings } from "../settings/push-settings";
import { limitsLatestRefreshedAtAtom } from "./usageLimitsRefresh";

export const magpieAccountsAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    get(limitsLatestRefreshedAtAtom(environmentId));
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
        return Array.isArray(data?.accounts)
          ? {
              accounts: data.accounts.filter(({ provider }) => provider === "codex"),
              notes: data.notes ?? {},
            }
          : null;
      },
      catch: () => null,
    });
  }).pipe(Atom.withLabel("magpie-account-details")),
);

export function MagpieQuotaDetailScreen({ sourceKey }: { readonly sourceKey: string }) {
  const gt = useGT();
  const navigation = useNavigation();
  const title = gt("Codex account pool");
  const tokens = useGlimmerDepthTokens();
  const { marginTop, marginBottom } = useWorkspaceScrollInsets();
  const active = useTabScreenActive();
  const [expandedAccount, setExpandedAccount] = useState<string | null>(null);
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const source = collectHttpQuotaSources(presentations).find(({ key }) => key === sourceKey);
  const summary = source && magpieQuotaSummary(source);
  const accountQuery = useEnvironmentQuery(
    active && source && summary ? magpieAccountsAtom(source.environmentId) : null,
  );
  const accounts = accountQuery.data?.accounts ?? [];
  const now = useGuardQuotaTime(accounts);

  return (
    <SettingsScreen
      title={title}
      menus={
        source && summary
          ? [
              {
                icon: "ellipsis",
                title: gt("More"),
                items: [
                  ...(
                    [
                      { id: "warm", title: gt("Warm-up") },
                      {
                        id: "guards",
                        title: gt("Guard", { $context: "AI account guard navigation tab" }),
                      },
                      { id: "codes", title: gt("Password vault") },
                    ] as const
                  ).map((item) => ({
                    ...item,
                    onPress: () =>
                      pushSettings(navigation, "SettingsGuard", {
                        environmentId: source.environmentId,
                        tab: item.id,
                      }),
                  })),
                  {
                    id: "refresh",
                    title: gt("Refresh"),
                    icon: "arrow.clockwise",
                    disabled: accountQuery.isPending,
                    onPress: accountQuery.refresh,
                  },
                ],
              },
            ]
          : undefined
      }
    >
      <ScreenScrollView
        className="flex-1"
        style={{ marginTop }}
        contentInsetAdjustmentBehavior="never"
        contentContainerClassName="gap-3 px-4 pt-2"
        contentContainerStyle={{ paddingBottom: marginBottom + 32 }}
      >
        {accounts.length > 0 ? (
          <GuardQuotaCard
            provider="codex"
            accounts={accounts}
            notes={accountQuery.data?.notes ?? {}}
            now={now}
            expandedAccount={expandedAccount}
            onToggleAccount={(id) => setExpandedAccount((current) => (current === id ? null : id))}
            exhaustedResetsOnly
          />
        ) : (
          <UsageStatusCard
            tokens={tokens}
            busy={accountQuery.isPending}
            messages={[
              accountQuery.isPending
                ? gt("Refreshing limits…")
                : accountQuery.data
                  ? gt("{source}: No accounts reported.", { source: title })
                  : gt("Could not load Codex accounts."),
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
