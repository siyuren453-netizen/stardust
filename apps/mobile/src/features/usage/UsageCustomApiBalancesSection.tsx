import { useAtomValue } from "@effect/atom-react";
import {
  isPhoneLocalEnvironmentId,
  type EnvironmentId,
  type ServerProvider,
} from "@t3tools/contracts";
import {
  extractCustomApiProviderMetadata,
  groupCustomApiBalanceProviders,
  isCustomApiBalanceEligibleProvider,
  type CustomApiBalanceProviderGroup,
  type CustomApiBalanceProviderMetadata,
} from "@t3tools/shared/customApiBalance";
import * as Option from "effect/Option";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useMemo, useState, useSyncExternalStore } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { CustomApiBalancePanel } from "../../custom/CustomApiBalancePanel";
import {
  getCustomApiBalanceSnapshotVersion,
  getLatestGroupCachedCustomApiBalance,
  subscribeCustomApiBalanceStore,
  useRefreshCustomApiBalanceGroups,
} from "../../custom/customApiBalanceStore";
import {
  formatCustomApiBalanceAmount,
  resolveMobileCustomApiConnection,
} from "../../custom/customApiClient";
import {
  GLIMMER_TABULAR_NUM_STYLE,
  getGlimmerDepthTokens,
  type GlimmerDepthTokens,
} from "../../lib/glimmerDepthSurface";
import { environmentPresentations } from "../../state/presentation";
import { usePreparedConnection } from "../../state/session";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { isLocalUsageAddress } from "./usageSourceLabels";
import { QuotaChevron } from "./UsageV3LimitsCard";

interface UsageCustomApiBalanceMember extends CustomApiBalanceProviderMetadata {
  readonly environmentLabel: string;
  readonly provider: ServerProvider;
}

type UsageCustomApiBalanceSiteGroup = CustomApiBalanceProviderGroup<UsageCustomApiBalanceMember>;

function UsageCustomApiBalanceRow(props: {
  readonly site: UsageCustomApiBalanceSiteGroup;
  readonly showEnvironmentLabel: boolean;
  readonly active: boolean;
  readonly isFirst: boolean;
  readonly tokens: GlimmerDepthTokens;
}) {
  const { site } = props;
  const primary = site.primaryProvider;
  const preparedOption = usePreparedConnection(primary.environmentId);
  const connection = useMemo(
    () => resolveMobileCustomApiConnection(Option.getOrNull(preparedOption)),
    [preparedOption],
  );
  const memberInstanceIds = site.providers
    .filter((member) => member.environmentId === primary.environmentId)
    .map((member) => member.instanceId);
  const groups = useMemo(() => [site], [site]);
  useRefreshCustomApiBalanceGroups(groups, connection, props.active);

  const showHost =
    site.host !== null &&
    !isLocalUsageAddress(site.host) &&
    site.host.toLowerCase() !== site.siteName.trim().toLowerCase();
  const gt = useGT();
  const siteName = isLocalUsageAddress(site.siteName) ? gt("Service balance") : site.siteName;
  const serviceNames = [...new Set(site.providers.map((member) => member.displayName))].filter(
    (name) => !isLocalUsageAddress(name),
  );
  const subtitleParts = [
    serviceNames.length > 1
      ? gt("Used by {services}", { services: serviceNames.join(" · ") })
      : null,
    showHost ? site.host : null,
    props.showEnvironmentLabel ? primary.environmentLabel : null,
  ].filter((part): part is string => Boolean(part));

  const tokens = props.tokens;
  const [expanded, setExpanded] = useState(false);
  useSyncExternalStore(
    subscribeCustomApiBalanceStore,
    getCustomApiBalanceSnapshotVersion,
    getCustomApiBalanceSnapshotVersion,
  );
  const entry = getLatestGroupCachedCustomApiBalance(primary.environmentId, memberInstanceIds);
  const balance = entry?.data;
  const remaining =
    balance?.remaining ??
    (balance?.total !== undefined && balance.used !== undefined
      ? Math.max(0, balance.total - balance.used)
      : undefined);
  const value = balance?.unlimited
    ? gt("Unlimited")
    : remaining !== undefined && balance
      ? formatCustomApiBalanceAmount(remaining, balance.currency)
      : entry?.loading
        ? gt("Checking balance…")
        : entry?.error
          ? gt("Retry")
          : connection
            ? gt("Check balance")
            : "–";
  const label = subtitleParts.join(" · ") || balance?.planName || gt("Service balance");

  return (
    <View
      style={{
        borderTopWidth: props.isFirst ? 0 : StyleSheet.hairlineWidth,
        borderTopColor: tokens.line,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => {
          void Haptics.selectionAsync().catch(() => undefined);
          setExpanded((current) => !current);
        }}
        style={({ pressed }) => ({
          minHeight: 54,
          paddingHorizontal: 14,
          paddingVertical: 8,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          opacity: pressed ? 0.7 : 1,
        })}
      >
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text numberOfLines={1} style={{ fontSize: 15, fontWeight: "600", color: tokens.t1 }}>
            {siteName}
          </Text>
          <Text numberOfLines={1} style={{ fontSize: 12, color: tokens.t3 }}>
            {label}
          </Text>
        </View>
        <Text
          style={[
            GLIMMER_TABULAR_NUM_STYLE,
            {
              fontSize: 14,
              fontWeight: "600",
              color: balance?.unlimited || remaining !== undefined ? tokens.ok : tokens.t2,
            },
          ]}
        >
          {value}
        </Text>
        <View style={{ transform: [{ rotate: expanded ? "90deg" : "0deg" }] }}>
          <QuotaChevron color={tokens.t3} />
        </View>
      </Pressable>
      {expanded ? (
        <View style={{ paddingHorizontal: 14, paddingBottom: 12 }}>
          <CustomApiBalancePanel
            environmentId={primary.environmentId}
            connection={connection}
            queryInput={{ instanceId: primary.instanceId }}
            memberInstanceIds={memberInstanceIds}
            providerLabel={siteName}
            flatRainySurface
          />
        </View>
      ) : null}
    </View>
  );
}

export function UsageCustomApiBalancesSection(props: {
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
  readonly active: boolean;
}) {
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const gt = useGT();
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const tokens = getGlimmerDepthTokens(themeAppearance, themeVariables);

  const selected =
    props.selectedEnvironmentIds === null
      ? presentations
      : new Map([...presentations].filter(([id]) => props.selectedEnvironmentIds!.has(id)));

  const members: UsageCustomApiBalanceMember[] = [];
  for (const [environmentId, presentation] of selected) {
    if (isPhoneLocalEnvironmentId(environmentId)) continue;
    const serverConfig = presentation.serverConfig;
    if (!serverConfig) continue;
    const providerInstances = serverConfig.settings?.providerInstances;
    for (const provider of serverConfig.providers) {
      if (!isCustomApiBalanceEligibleProvider(provider, providerInstances)) continue;
      members.push({
        ...extractCustomApiProviderMetadata(provider, environmentId, providerInstances),
        environmentLabel: presentation.entry.target.label,
        provider,
      });
    }
  }

  const sites = groupCustomApiBalanceProviders(members);
  if (sites.length === 0) return null;

  // Hermes lacks Array#toSorted; copy before sorting.
  const ordered = [...sites].sort((left, right) => {
    const envDiff = left.primaryProvider.environmentLabel.localeCompare(
      right.primaryProvider.environmentLabel,
    );
    if (envDiff !== 0) return envDiff;
    return left.siteName.localeCompare(right.siteName);
  });
  const showEnvironmentLabel =
    [...presentations.entries()].filter(
      ([environmentId, presentation]) =>
        !isPhoneLocalEnvironmentId(environmentId) && presentation.connection.phase === "connected",
    ).length > 1;

  const rows = ordered.map((site, index) => (
    <UsageCustomApiBalanceRow
      key={site.key}
      site={site}
      showEnvironmentLabel={showEnvironmentLabel}
      active={props.active}
      isFirst={index === 0}
      tokens={tokens}
    />
  ));

  return (
    <View style={{ gap: 8 }}>
      <Text style={{ paddingHorizontal: 2, fontSize: 13, fontWeight: "600", color: tokens.t2 }}>
        {gt("Third-party balances")}
      </Text>
      <View
        style={{
          backgroundColor: tokens.surfaceCard,
          borderRadius: 18,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: tokens.line,
        }}
      >
        {rows}
      </View>
    </View>
  );
}
