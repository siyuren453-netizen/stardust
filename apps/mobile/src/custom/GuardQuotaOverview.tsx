import {
  guardBrands,
  guardGroups,
  guardSummary,
  guardText,
  type GuardAccount,
  type GuardOverview,
} from "@t3tools/shared/custom/guard";
import { useLocale } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../components/ui/AppText";
import { useGlimmerDepthTokens } from "../lib/useGlimmerDepthTokens";
import { GuardQuotaCard, useGuardQuotaTime } from "./GuardQuotaCard";

const row = { flexDirection: "row", alignItems: "center", gap: 6 } as const;

type Props = {
  data: GuardOverview;
  stale: boolean;
  refreshing: boolean;
  busy: boolean;
  onRefresh: () => void;
  expandedAccount: string | null;
  onToggleAccount: (id: string) => void;
  onGuards: () => void;
  renderDetails: (
    account: GuardAccount,
    visible: { title: string; plan: boolean; status?: string },
  ) => ReactNode;
  updatedAt?: number | undefined;
};

export function GuardQuotaOverview({
  data,
  stale,
  refreshing,
  busy,
  onRefresh,
  expandedAccount,
  onToggleAccount,
  onGuards,
  renderDetails,
  updatedAt,
}: Props) {
  const text = guardText(useLocale());
  const t = useGlimmerDepthTokens();
  const now = useGuardQuotaTime(data.accounts);
  const summary = guardSummary(data, stale);
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const matchingAccounts = query
    ? data.accounts.filter((a) =>
        [a.name, data.notes[a.id], guardBrands[a.provider], a.plan].some((value) =>
          value?.toLowerCase().includes(query),
        ),
      )
    : data.accounts;
  return (
    <>
      <View style={{ paddingHorizontal: 3 }}>
        <View style={{ ...row, justifyContent: "space-between", flexWrap: "wrap", rowGap: 0 }}>
          <Text accessibilityRole="header" style={{ color: t.t1, fontSize: 19, fontWeight: "600" }}>
            {text("Remaining quota")}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={text("Refresh quotas")}
            accessibilityState={{ busy: refreshing, disabled: busy || refreshing }}
            disabled={busy || refreshing}
            style={({ pressed }) => ({
              ...row,
              gap: 4,
              minHeight: 44,
              minWidth: 44,
              opacity: pressed || busy || refreshing ? 0.55 : 1,
            })}
            onPress={onRefresh}
          >
            <SymbolView name="arrow.clockwise" tintColor={t.accentText} size={15} />
            <Text style={{ color: t.accentText, fontSize: 14, fontWeight: "600" }}>
              {refreshing ? text("Refreshing…") : text("Refresh")}
            </Text>
          </Pressable>
        </View>
        <View style={{ ...row, justifyContent: "space-between", flexWrap: "wrap", rowGap: 0 }}>
          <Pressable
            accessibilityRole="button"
            hitSlop={{ top: 4, bottom: 4 }}
            onPress={onGuards}
            style={{ ...row, flexShrink: 1, minHeight: 36 }}
          >
            <View
              style={{
                width: 7,
                height: 7,
                borderRadius: 4,
                backgroundColor: summary.ok && data.guards.length ? t.ok : t.warn,
              }}
            />
            <Text
              style={{ flexShrink: 1, color: summary.ok ? t.t2 : t.statusWarnColor, fontSize: 13 }}
            >
              {stale || data.guards.length ? summary.text : text("No guards")}
            </Text>
            <SymbolView name="chevron.right" size={11} tintColor={t.accentText} />
          </Pressable>
          {updatedAt ? (
            <Text style={{ fontSize: 13, color: t.t2 }}>
              {text("Synced {time}", { time: new Date(updatedAt).toTimeString().slice(0, 5) })}
            </Text>
          ) : null}
        </View>
      </View>
      {data.accounts.length > 6 || search ? (
        <View
          style={{
            ...row,
            backgroundColor: t.surfaceCardSolid,
            borderRadius: 12,
            paddingHorizontal: 12,
            minHeight: 44,
          }}
        >
          <SymbolView name="magnifyingglass" size={16} tintColor={t.t2} />
          <AppTextInput
            className="min-h-11 rounded-none border-0 bg-transparent px-0 py-0"
            accessibilityLabel={text("Find an account")}
            placeholder={text("Find an account")}
            style={{ flex: 1, minHeight: 44, color: t.t1, fontSize: 15 }}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            returnKeyType="search"
            value={search}
            onChangeText={setSearch}
          />
          {search ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={text("Clear search")}
              hitSlop={8}
              onPress={() => setSearch("")}
              style={{
                minHeight: 44,
                minWidth: 32,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <SymbolView name="xmark.circle.fill" size={18} tintColor={t.t2} />
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {query && !matchingAccounts.length ? (
        <Text style={{ fontSize: 15, color: t.t2, textAlign: "center", paddingVertical: 24 }}>
          {text("No matching accounts")}
        </Text>
      ) : null}
      {guardGroups.map((provider) => {
        const accounts = data.accounts.filter((a) => a.provider === provider);
        const matches = query ? accounts.filter((a) => matchingAccounts.includes(a)) : accounts;
        return matches.length ? (
          <GuardQuotaCard
            key={provider + (query ? "-search" : "")}
            matches={matches}
            provider={provider}
            accounts={accounts}
            now={now}
            notes={data.notes}
            expandedAccount={expandedAccount}
            onToggleAccount={onToggleAccount}
            renderDetails={renderDetails}
          />
        ) : null;
      })}
      {!data.accounts.length ? <Text style={{ color: t.t2 }}>{text("No accounts")}</Text> : null}
    </>
  );
}
