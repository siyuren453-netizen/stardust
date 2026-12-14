import type { EnvironmentId } from "@t3tools/contracts";
import { useLocale } from "gt-react-native";
import {
  accountDetails,
  accountTitle,
  guardText,
  guardWarmModel,
  createGuardView,
  guardImportConnectionAllowed,
  guardLogins,
  loginActions,
  guardDate,
  guardTabs,
  warmAvailable,
  warmLabel,
  warmResult,
  type GuardAccount,
  type GuardLogin,
  type GuardController,
  type GuardView,
} from "@t3tools/shared/custom/guard";
import * as Option from "effect/Option";
import * as Clipboard from "expo-clipboard";
import * as Network from "expo-network";
import { useState, useSyncExternalStore, useMemo } from "react";
import { Pressable, View, StyleSheet } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText as Text } from "../components/ui/AppText";
import { SegmentedControl } from "../components/ui/SegmentedControl";
import { SymbolView } from "../components/ui/AppSymbol";
import { ScreenScrollView } from "../components/ui/ScreenScrollView";
import { RefreshControl } from "../components/ui/RefreshControl";
import { GuardSheet } from "./GuardSheet";
import { GuardAccountIcon } from "./GuardAccountIcon";
import { GuardQuotaOverview } from "./GuardQuotaOverview";
import { useTabScreenActive } from "../lib/useTabScreenActive";
import { useGlimmerDepthTokens } from "../lib/useGlimmerDepthTokens";
import { ToolHost } from "../features/layout/workspace/ToolHost";
import { AppBar } from "../components/ui/AppBar";
import { Menu } from "../components/ui/Menu";
import { useWorkspaceTabs } from "../features/layout/workspace/WorkspaceTabsContext";
import { usePreparedConnection } from "../state/session";
import { resolveMobileCustomApiConnection } from "./customApiClient";
import { fetchCustomApi } from "./customHttp";
import { type Controls, row, space, Card, Link, DetailRows } from "./GuardLayout";
import { GuardStatus } from "./GuardStatus";

function subscribeGuardNetwork(networkChanged: (online: boolean, changed?: boolean) => void) {
  let received = false;
  let previous: Network.NetworkStateType | undefined;
  const update = (current: Network.NetworkState) => {
    if (current.isConnected === undefined) return;
    received = true;
    const type = current.isConnected ? current.type : undefined;
    networkChanged(
      current.isConnected,
      type !== undefined && previous !== undefined && type !== previous,
    );
    previous = type;
  };
  const listener = Network.addNetworkStateListener(update);
  void Network.getNetworkStateAsync()
    .then((initial) => {
      if (!received) update(initial);
    })
    .catch(() => undefined);
  return () => {
    received = true;
    listener.remove();
  };
}

function LoginActions({
  entry,
  c,
  copied,
}: {
  entry: GuardLogin;
  c: GuardController;
  copied: GuardView["copied"];
}) {
  const text = guardText(useLocale());
  const t = useGlimmerDepthTokens();
  const actions = loginActions(entry, copied).map(({ field, label }) => ({
    field,
    label,
    onPress: () => void c.copyLogin(entry, field, (value) => Clipboard.setStringAsync(value)),
  }));
  if (!entry.hasPassword)
    actions.splice(entry.loginHint ? 1 : 0, 0, {
      field: "password",
      label: text("Add password"),
      onPress: () => void c.editLogin(entry, "addPassword"),
    });
  return (
    <View style={{ ...row, gap: 7, paddingBottom: 6 }}>
      {actions.map(({ field, label, onPress }) => {
        const missing = field === "password" && !entry.hasPassword;
        return (
          <Pressable
            key={field}
            accessibilityRole="button"
            style={({ pressed }) => ({
              flex: 1,
              alignItems: "center",
              justifyContent: "center",
              minHeight: 42,
              borderRadius: 11,
              backgroundColor: missing ? t.accentSoft : t.surfaceSubtle,
              opacity: pressed ? 0.65 : 1,
            })}
            onPress={onPress}
          >
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              style={{ fontSize: 13, fontWeight: "500", color: missing ? t.accentText : t.t1 }}
            >
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
function AccountDetails({
  a,
  c,
  state,
  data,
  rows,
}: { a: GuardAccount; rows: string[][] } & Controls) {
  const text = guardText(useLocale());
  const entry = data.codes.find((e) => e.account === a.ref);
  return (
    <>
      <DetailRows rows={rows} />
      {entry ? <LoginActions entry={entry} c={c} copied={state.copied} /> : null}
      <View style={{ ...row, flexWrap: "wrap", columnGap: 20, rowGap: 0 }}>
        <Link label={text("Note")} onPress={() => c.form({ kind: "note", account: a })} />
        {entry ? (
          <Link label={text("Edit login")} onPress={() => void c.editLogin(entry)} />
        ) : (
          <Link
            label={text("Save login")}
            onPress={() => c.form({ kind: "saveLogin", account: a })}
          />
        )}
        {a.slot ? (
          <Link
            label={text("Isolated browser")}
            disabled={state.busy || state.statusStale || !a.ready}
            onPress={() => {
              if (a.slot) c.browser(a.slot);
            }}
          />
        ) : null}
        {a.provider === "codex" ? (
          <Link
            label={text("Warm up")}
            disabled={state.busy || state.statusStale || !warmAvailable(a)}
            onPress={() => c.warm("one", a.id)}
          />
        ) : null}
      </View>
    </>
  );
}
function Warm({ c, state, data }: Controls) {
  const text = guardText(useLocale());
  const schedule = [
    data.config.daily ? data.config.time : null,
    data.config.reset ? text("After reset") : null,
    data.config.notify ? text("Reminders") : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const t = useGlimmerDepthTokens(),
    busy = state.busy || data.busy || state.statusStale;
  const accounts = data.accounts.filter((a) => a.provider === "codex");
  return (
    <>
      <Card>
        <View style={{ ...space, paddingTop: 12 }}>
          <View style={row}>
            <GuardAccountIcon provider="codex" />
            <Text className="text-lg font-t3-semibold">{guardWarmModel}</Text>
          </View>
          <Link
            label={text("Dry run")}
            disabled={busy}
            onPress={() => c.warm("all", undefined, true)}
          />
        </View>
        <Text style={{ color: t.t2, fontSize: 13 }}>
          {text("Ready to warm up")}　
          {state.statusStale ? "–" : accounts.filter(warmAvailable).length} / {accounts.length}
        </Text>
        <View style={{ ...row, columnGap: 20, paddingVertical: 7, flexWrap: "wrap" }}>
          <Link label={text("Warm up all")} disabled={busy} onPress={() => c.warm("all")} />
          <Link
            label={text("Warm up cold accounts only")}
            disabled={busy}
            onPress={() => c.warm("cold")}
          />
        </View>
      </Card>
      <Card>
        {accounts.length === 0 && (
          <Text style={{ paddingVertical: 16, color: t.t2 }}>{text("No accounts")}</Text>
        )}
        {accounts.map((a, index) => (
          <View
            key={a.id}
            style={{
              ...space,
              minHeight: 52,
              borderTopWidth: index ? StyleSheet.hairlineWidth : 0,
              borderTopColor: t.hairline,
            }}
          >
            <GuardAccountIcon provider={a.provider} />
            <Text className="min-w-0 flex-1" numberOfLines={1} ellipsizeMode="middle">
              {accountTitle(a)}
            </Text>
            <Text style={{ fontSize: 12, color: t.t2 }}>{a.state}</Text>
            <Link
              label={text("Warm up")}
              disabled={!warmAvailable(a) || busy}
              onPress={() => c.warm("one", a.id)}
            />
          </View>
        ))}
      </Card>
      <Card>
        <Pressable
          style={{ ...space, minHeight: 52 }}
          onPress={() => c.form({ kind: "config", settings: data.config })}
        >
          <Text>{text("Warm-up schedule and reminders")}</Text>
          <Text style={{ color: t.t3 }}>{schedule || text("Off")}　›</Text>
        </Pressable>
      </Card>
      {data.error ? <Text style={{ color: t.bad }}>{data.error}</Text> : null}
      <Text className="font-t3-semibold text-base">{text("Warm-up history")}</Text>
      <Card>
        {data.history.length ? (
          data.history.map((x) => (
            <View
              key={[x.at, x.account, x.mode, x.status].join(":")}
              style={{
                ...space,
                paddingVertical: 11,
                borderBottomColor: t.hairline,
                borderBottomWidth: StyleSheet.hairlineWidth,
              }}
            >
              <View className="min-w-0 flex-1">
                <Text numberOfLines={1} ellipsizeMode="middle">
                  {x.account}
                </Text>
                <Text style={{ color: t.t3, fontSize: 12 }}>
                  {guardDate(x.at)} · {warmLabel(x)}
                </Text>
              </View>
              <Text style={{ fontSize: 12, color: x.skip || x.dry ? t.t2 : x.ok ? t.ok : t.bad }}>
                {warmResult(x)} {x.status || ""}
              </Text>
            </View>
          ))
        ) : (
          <Text className="py-4">{text("No records")}</Text>
        )}
      </Card>
    </>
  );
}
function LoginVault({ c, data, state, computer }: Controls & { computer: string }) {
  const text = guardText(useLocale());
  const t = useGlimmerDepthTokens();
  const { saved, available } = guardLogins(data);
  const [showAvailable, setShowAvailable] = useState(false);
  const expanded = !saved.length || showAvailable;
  return (
    <>
      <View style={{ ...space, flexWrap: "wrap", rowGap: 0 }}>
        <Text accessibilityRole="header" style={{ color: t.t1, fontSize: 18, fontWeight: "600" }}>
          {text("Saved logins")}　{saved.length}
        </Text>
        <Link label={text("Add login")} onPress={() => c.form({ kind: "saveLogin" })} />
      </View>
      <View style={{ ...space, marginTop: -10 }}>
        <View style={{ ...space, flex: 1 }}>
          <Link
            label={text("Import passwords")}
            onPress={() => c.form({ kind: "importLogins", computer })}
          />
          <Menu
            actions={[
              { id: "export", title: text("Encrypted backup") },
              { id: "import", title: text("Restore backup") },
            ]}
            onPressAction={({ nativeEvent: { event } }) => {
              if (event === "export" || event === "import") c.form({ kind: event });
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={text("Backup and restore")}
              style={{ minHeight: 44, alignItems: "center", justifyContent: "center" }}
            >
              <Text style={{ color: t.accentText, fontSize: 14 }}>
                {text("Backup and restore")}
              </Text>
            </Pressable>
          </Menu>
        </View>
      </View>
      {saved.length ? (
        <Card>
          {saved.map(({ entry, provider, title, hint }, index) => {
            const open = state.expanded === entry.id;
            return (
              <View
                key={entry.id}
                style={{
                  paddingVertical: 10,
                  borderTopWidth: index ? StyleSheet.hairlineWidth : 0,
                  borderTopColor: t.hairline,
                }}
              >
                <Pressable
                  style={{ ...row, minHeight: 44 }}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: open }}
                  onPress={() => c.expand(entry.id)}
                >
                  <GuardAccountIcon provider={provider} />
                  <View style={{ flex: 1, gap: 3 }}>
                    <Text
                      numberOfLines={1}
                      ellipsizeMode="middle"
                      style={{ color: t.t1, fontSize: 16, fontWeight: "600" }}
                    >
                      {title}
                    </Text>
                    {hint ? (
                      <Text
                        numberOfLines={1}
                        ellipsizeMode="middle"
                        style={{ color: t.t2, fontSize: 13 }}
                      >
                        {hint}
                      </Text>
                    ) : null}
                  </View>
                  {!entry.hasPassword ? (
                    <Text style={{ color: t.warn, fontSize: 12 }}>{text("No password saved")}</Text>
                  ) : null}
                  <SymbolView
                    name={open ? "chevron.up" : "chevron.down"}
                    size={12}
                    tintColorClassName="accent-icon-muted"
                  />
                </Pressable>
                <LoginActions entry={entry} c={c} copied={state.copied} />
                {open ? (
                  <View style={space}>
                    <Link label={text("Edit login")} onPress={() => void c.editLogin(entry)} />
                    <Link
                      destructive
                      label={text("Delete")}
                      onPress={() => c.form({ kind: "remove", entry })}
                    />
                  </View>
                ) : null}
              </View>
            );
          })}
        </Card>
      ) : null}
      {available.length ? (
        <Card>
          {saved.length ? (
            <Pressable
              style={{ ...row, minHeight: 52 }}
              accessibilityRole="button"
              accessibilityState={{ expanded }}
              onPress={() => setShowAvailable(!showAvailable)}
            >
              <Text style={{ flex: 1, color: t.t1, fontSize: 15 }}>
                {text("Accounts without saved logins")}
              </Text>
              <Text style={{ color: t.t2, fontSize: 13 }}>
                {available.length === 1
                  ? text("1 account")
                  : text("{count} accounts", { count: available.length })}
              </Text>
              <SymbolView
                name={expanded ? "chevron.down" : "chevron.right"}
                size={12}
                tintColorClassName="accent-icon-muted"
              />
            </Pressable>
          ) : (
            <Text style={{ color: t.t2, paddingTop: 14, paddingBottom: 4, fontSize: 13 }}>
              {text("Accounts without saved logins")}
            </Text>
          )}
          {expanded &&
            available.map(({ account, title }, index) => (
              <Pressable
                key={account.id}
                accessibilityRole="button"
                style={{
                  ...row,
                  minHeight: 54,
                  borderTopWidth: index || saved.length ? StyleSheet.hairlineWidth : 0,
                  borderTopColor: t.hairline,
                }}
                onPress={() => c.form({ kind: "saveLogin", account })}
              >
                <GuardAccountIcon provider={account.provider} />
                <Text
                  style={{ flex: 1, color: t.t1, fontSize: 15 }}
                  numberOfLines={1}
                  ellipsizeMode="middle"
                >
                  {title}
                </Text>
                <Text style={{ color: t.accentText, fontSize: 14 }}>{text("Add")}</Text>
              </Pressable>
            ))}
        </Card>
      ) : null}
      {!saved.length && !available.length ? (
        <Text className="text-foreground-muted py-5">
          {text("Save your username, password and two-step verification key here.")}
        </Text>
      ) : null}
    </>
  );
}
export function AiGuardTool() {
  const text = guardText(useLocale());
  const t = useGlimmerDepthTokens();
  const title = text("Guard");
  return (
    <ToolHost title={title}>
      {(host) => {
        const canSelect = host.environments.length > 1;
        const badge = (
          <View
            style={{
              ...row,
              gap: 6,
              paddingHorizontal: 12,
              minHeight: 37,
              borderRadius: 20,
              backgroundColor: t.surfaceCardSolid,
            }}
          >
            <SymbolView name="laptopcomputer" size={17} tintColor={t.t1} />
            <Text
              style={{ color: t.t1, fontSize: 13.5, fontWeight: "500", flexShrink: 1 }}
              numberOfLines={1}
            >
              {host.label}
            </Text>
            {canSelect ? <SymbolView name="chevron.down" size={10} tintColor={t.t1} /> : null}
          </View>
        );
        const header = (
          <View style={space}>
            <Text
              accessibilityRole="header"
              numberOfLines={1}
              adjustsFontSizeToFit
              style={{
                color: t.t1,
                fontSize: 32,
                fontWeight: "700",
                flexShrink: 1,
                letterSpacing: -0.5,
              }}
            >
              {title}
            </Text>
            <View style={{ maxWidth: "59%" }}>
              {canSelect ? (
                <Menu
                  actions={host.environments.map((h) => ({
                    id: h.environmentId,
                    title: h.label,
                    attributes: { disabled: !h.connected },
                    state: h.environmentId === host.environmentId ? "on" : "off",
                  }))}
                  onPressAction={({ nativeEvent }) => {
                    const choice = host.environments.find(
                      (h) => h.environmentId === nativeEvent.event,
                    );
                    if (choice?.connected) host.select(choice.environmentId);
                  }}
                >
                  <Pressable accessibilityRole="button" accessibilityLabel={host.label} hitSlop={4}>
                    {badge}
                  </Pressable>
                </Menu>
              ) : (
                badge
              )}
            </View>
          </View>
        );
        return (
          <>
            <AppBar
              title={title}
              titleContent={header}
              iosTitleContent={header}
              optionsVersion={host.environments.map((h) => [h.environmentId, h.label, h.connected])}
            />
            <GuardClient
              key={host.environmentId}
              environmentId={host.environmentId}
              computer={host.label}
            />
          </>
        );
      }}
    </ToolHost>
  );
}
const pauseGuard = () => () => {};
function GuardClient({
  environmentId,
  computer,
}: {
  environmentId: EnvironmentId;
  computer: string;
}) {
  const locale = useLocale();
  const text = useMemo(() => guardText(locale), [locale]);
  const active = useTabScreenActive();
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const c = useMemo(
    () =>
      createGuardView(
        async (op, body, signal) => {
          if (!prepared) throw Error(text("Computer disconnected"));
          const connection = resolveMobileCustomApiConnection(prepared);
          if (!connection) throw Error(text("Computer disconnected"));
          if (op === "importLogins" && !guardImportConnectionAllowed(connection.httpBaseUrl))
            throw Error(text("Import on the host computer or use an encrypted connection."));
          const response = await fetchCustomApi({
            connection,
            pathname: "/api/custom/ai-guard/" + op,
            method: "POST",
            includeJsonContentType: true,
            body: JSON.stringify(body),
            signal,
            timeoutMs:
              op === "warm" ? 300000 : op === "guard" || op === "refreshQuotas" ? 95000 : 18000,
          });
          if (op === "importLogins" && response.status === 404)
            throw Error(text("Update and restart Glimmer on this computer to import passwords."));
          if (op === "importLogins" && response.status === 400)
            throw Error(
              text("Could not import passwords. Check the accounts and select the file again."),
            );
          if (op === "refreshQuotas" && response.status === 404)
            throw Error(
              text("Update and restart Glimmer on the selected computer to refresh quotas."),
            );
          if (!response.ok)
            throw Error(
              response.status === 403
                ? text("This connection does not have administrator access.")
                : response.status === 400
                  ? op === "saveLogin"
                    ? text("Check the login, two-step verification key and interval.")
                    : text("Check the input, exit status or backup passphrase.")
                  : text("Check the Glimmer version and guard status on the selected computer."),
            );
          return response.json();
        },
        text,
        subscribeGuardNetwork,
      ),
    [prepared, text],
  );
  const state = useSyncExternalStore(active ? c.subscribe : pauseGuard, c.snapshot);
  const t = useGlimmerDepthTokens(),
    insets = useSafeAreaInsets(),
    bottom = useWorkspaceTabs()?.bottomClearance ?? 0;
  const [refreshing, setRefreshing] = useState(false);
  const { data } = state;
  const props = data ? { c, data, state } : null;
  return (
    <View style={{ flex: 1, backgroundColor: t.bgCanvas }}>
      <ScreenScrollView
        key={state.tab}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerStyle={{
          paddingHorizontal: 17,
          paddingTop: 4,
          paddingBottom: Math.max(bottom + 22, insets.bottom + 32),
          gap: 12,
        }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              if (refreshing || state.refreshingQuotas || state.busy) return;
              setRefreshing(true);
              void c.manualRefresh().finally(() => setRefreshing(false));
            }}
          />
        }
      >
        <SegmentedControl options={guardTabs} selected={state.tab} onSelect={c.tab} role="tab" />
        {state.error && !state.form ? (
          <View style={space}>
            <Text className="flex-1" style={{ color: t.bad }}>
              {state.error}
            </Text>
            <Link label={text("Retry")} onPress={() => void c.manualRefresh()} />
          </View>
        ) : null}
        {state.message ? (
          <Text selectable style={{ color: t.t2 }}>
            {state.message}
          </Text>
        ) : null}
        {props ? (
          state.tab === "accounts" ? (
            <GuardQuotaOverview
              data={props.data}
              stale={state.statusStale}
              refreshing={state.refreshingQuotas}
              busy={state.busy}
              onRefresh={c.manualRefresh}
              updatedAt={state.updatedAt}
              collapsedAccounts={state.collapsedAccounts}
              onToggleAccount={c.toggleAccount}
              onGuards={() => c.tab("guards")}
              renderDetails={(a, visible) => (
                <AccountDetails
                  {...props}
                  a={a}
                  rows={accountDetails(a, { ...visible, resets: true })}
                />
              )}
            />
          ) : state.tab === "guards" ? (
            <GuardStatus {...props} />
          ) : state.tab === "warm" ? (
            <Warm {...props} />
          ) : (
            <LoginVault {...props} computer={computer} />
          )
        ) : !state.error ? (
          <View
            accessibilityRole="progressbar"
            accessibilityLabel={text("Loading guard accounts")}
            style={{ gap: 16, paddingTop: 12 }}
          >
            <View style={{ height: 12, width: 102, borderRadius: 6, backgroundColor: t.trackBg }} />
            <Card>
              {[0, 1, 2].map((id) => (
                <View key={id} style={{ gap: 14, paddingVertical: 18 }}>
                  <View
                    style={{
                      width: "55%",
                      height: 14,
                      borderRadius: 7,
                      backgroundColor: t.trackBg,
                    }}
                  />
                  <View style={{ ...row, gap: 20 }}>
                    <View
                      style={{ flex: 1, height: 5, borderRadius: 4, backgroundColor: t.trackBg }}
                    />
                    <View
                      style={{ flex: 1, height: 5, borderRadius: 4, backgroundColor: t.trackBg }}
                    />
                  </View>
                </View>
              ))}
            </Card>
          </View>
        ) : null}
      </ScreenScrollView>
      {props && state.form ? <GuardSheet form={state.form} {...props} /> : null}
    </View>
  );
}
