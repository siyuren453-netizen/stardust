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

const MAGPIE_NAME = "Magpie";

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
        return Array.isArray(data?.accounts)
          ? data.accounts.filter(({ provider }) => provider === "codex")
          : null;
      },
      catch: () => null,
    });
  }).pipe(Atom.withLabel("magpie-account-details")),
);

export function MagpieQuotaDetailScreen({ sourceKey }: { readonly sourceKey: string }) {
  const gt = useGT();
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
  const accounts = accountQuery.data ?? [];
  const now = useGuardQuotaTime(accounts);

  return (
    <SettingsScreen title={MAGPIE_NAME}>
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
                  ? gt("{source}: No accounts reported.", { source: MAGPIE_NAME })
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
