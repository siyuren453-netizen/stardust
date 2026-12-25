import type { EnvironmentId } from "@t3tools/contracts";
import { useGT, useLocale } from "gt-react-native";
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
  type GuardTab,
  warmAvailable,
  warmLabel,
  warmResult,
  type GuardAccount,
  type GuardLogin,
} from "@t3tools/shared/custom/guard";
import * as Option from "effect/Option";
import * as Clipboard from "expo-clipboard";
import * as Network from "expo-network";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText as Text, AppTextInput } from "../components/ui/AppText";
import { SegmentedControl } from "../components/ui/SegmentedControl";
import { SymbolView } from "../components/ui/AppSymbol";
import { ScreenScrollView } from "../components/ui/ScreenScrollView";
import { RefreshControl } from "../components/ui/RefreshControl";
import { GuardSheet } from "./GuardSheet";
import { GuardAccountIcon } from "./GuardAccountIcon";
import { guardStateLabel, maskAccountEmail } from "./guardAccountStatus";
import { useContentBottomInset, useContentTopInset } from "../components/ui/useBarInset";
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

function LoginActions({ entry, c, state }: { entry: GuardLogin } & Pick<Controls, "c" | "state">) {
  const text = guardText(useLocale());
  const t = useGlimmerDepthTokens();
  const copied = state.error ? null : state.copied;
  const actions = loginActions(entry, copied);
  const password = actions.find(({ field }) => field === "password");
  return (
    <View style={{ ...row, gap: 6, flexWrap: "wrap", alignItems: "stretch" }}>
      {[
        password ?? { field: "password" as const, label: text("Add password") },
        ...actions.filter(({ field }) => field !== "password"),
      ].map(({ field, label }) => {
        const primary = field === "password";
        const done = copied?.id === entry.id && copied.field === field;
        const color = primary ? t.accentFg : done ? t.statusLiveColor : t.t1;
        return (
          <Pressable
            key={field}
            accessibilityRole="button"
            accessibilityLabel={[label, entry.label].filter(Boolean).join(" · ")}
            accessibilityLiveRegion="polite"
            accessibilityState={{ disabled: state.busy }}
            disabled={state.busy}
            style={({ pressed }) => ({
              ...row,
              gap: 3,
              flexBasis: primary ? 86 : field === "otp" ? 80 : 70,
              flexGrow: 1,
              paddingHorizontal: 4,
              paddingVertical: 5,
              justifyContent: "center",
              minHeight: 44,
              borderRadius: 11,
              backgroundColor: primary ? t.accent : t.surfaceSubtle,
              opacity: state.busy ? 0.45 : pressed ? 0.65 : 1,
            })}
            onPress={() => {
              if (primary && !entry.hasPassword) void c.editLogin(entry, "addPassword");
              else void c.copyLogin(entry, field, (value) => Clipboard.setStringAsync(value));
            }}
          >
            {done ? <SymbolView name="checkmark" size={14} tintColor={color} /> : null}
            <Text
              style={{
                flexShrink: 1,
                textAlign: "center",
                fontSize: 15,
                fontWeight: primary ? "600" : "500",
                color,
              }}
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
      {entry ? <LoginActions entry={entry} c={c} state={state} /> : null}
      <View style={{ ...row, flexWrap: "wrap", columnGap: 12, rowGap: 0 }}>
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
  const gt = useGT();
  const schedule = [
    data.config.daily ? data.config.time : null,
    data.config.reset ? text("After reset") : null,
    data.config.notify ? text("Reminders") : null,
  ]
    .filter(Boolean)
    .join(", ");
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
            label={gt("Warm up unused accounts only")}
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
              borderTopWidth: index ? 0.5 : 0,
              borderTopColor: t.hairline,
            }}
          >
            <GuardAccountIcon provider={a.provider} />
            <Text className="min-w-0 flex-1" numberOfLines={1} ellipsizeMode="middle">
              {data.notes[a.id]?.trim() || maskAccountEmail(accountTitle(a))}
            </Text>
            <Text style={{ fontSize: 13, color: t.t2 }}>{guardStateLabel(a.state, gt)}</Text>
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
                borderBottomWidth: 0.5,
              }}
            >
              <View className="min-w-0 flex-1">
                <Text numberOfLines={1} ellipsizeMode="middle">
                  {x.account}
                </Text>
                <Text style={{ color: t.t3, fontSize: 13 }}>
                  {guardDate(x.at)} ·{" "}
                  {!x.dry && x.mode === "cold" ? gt("Unused accounts") : warmLabel(x)}
                </Text>
              </View>
              <Text style={{ fontSize: 13, color: x.skip || x.dry ? t.t2 : x.ok ? t.ok : t.bad }}>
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
  const gt = useGT();
  const t = useGlimmerDepthTokens();
  const { saved, available } = guardLogins(data);
  const [expanded, setExpanded] = useState(true);
  const [hiddenActions, setHiddenActions] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredSaved = normalizedQuery
    ? saved.filter(({ entry, provider, title, hint }) =>
        [title, hint, entry.label, entry.account, provider]
          .filter(Boolean)
          .some((field) => String(field).toLowerCase().includes(normalizedQuery)),
      )
    : saved;
  const filteredAvailable = normalizedQuery
    ? available.filter(({ account, title }) =>
        [title, account.name, account.id, account.ref, account.provider]
          .filter(Boolean)
          .some((field) => String(field).toLowerCase().includes(normalizedQuery)),
      )
    : available;
  return (
    <>
      <View>
        <View style={{ ...space, flexWrap: "wrap", rowGap: 0 }}>
          <Text accessibilityRole="header" style={{ color: t.t1, fontSize: 17, fontWeight: "600" }}>
            {text("Saved logins")}　{saved.length}
          </Text>
          <Link label={text("Add login")} onPress={() => c.form({ kind: "saveLogin" })} />
        </View>
        <View style={{ ...space, flexWrap: "wrap", rowGap: 0 }}>
          <Link
            label={text("Import passwords")}
            onPress={() => c.form({ kind: "importLogins", computer })}
          />
          <Menu
            accessibilityLabel={text("Backup and restore")}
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
              <Text style={{ color: t.t2, fontSize: 15 }}>{text("Backup and restore")}</Text>
            </Pressable>
          </Menu>
        </View>
        {saved.length > 0 || available.length > 0 ? (
          <View
            style={{
              ...row,
              marginTop: 8,
              minHeight: 40,
              borderRadius: 12,
              paddingHorizontal: 12,
              backgroundColor: t.surfaceSubtle,
            }}
          >
            <SymbolView name="magnifyingglass" size={16} tintColor={t.t2} />
            <AppTextInput
              testID="guard-login-search"
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder={gt("Search saved logins…")}
              accessibilityLabel={gt("Search saved logins")}
              style={{ flex: 1, minHeight: 38, fontSize: 15, color: t.t1 }}
            />
            {searchQuery.length > 0 ? (
              <Pressable
                testID="guard-login-search-clear"
                accessibilityRole="button"
                accessibilityLabel={gt("Clear search")}
                onPress={() => setSearchQuery("")}
                style={{
                  minWidth: 32,
                  minHeight: 32,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <SymbolView name="xmark.circle.fill" size={16} tintColor={t.t2} />
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>
      {filteredSaved.length ? (
        <Card>
          {filteredSaved.map(({ entry, provider, title, hint }, index) => {
            const open = !hiddenActions.includes(entry.id);
            return (
              <View
                key={entry.id}
                style={{
                  paddingTop: 6,
                  paddingBottom: open ? 12 : 6,
                  gap: 6,
                  borderTopWidth: index ? 0.5 : 0,
                  borderTopColor: t.hairline,
                }}
              >
                <View style={row}>
                  <Pressable
                    style={{ ...row, minHeight: 44, flex: 1 }}
                    accessibilityRole="button"
                    accessibilityState={{ expanded: open }}
                    onPress={() =>
                      setHiddenActions((ids) =>
                        open ? [...ids, entry.id] : ids.filter((id) => id !== entry.id),
                      )
                    }
                  >
                    <GuardAccountIcon provider={provider} />
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text
                        numberOfLines={open ? undefined : 1}
                        ellipsizeMode="middle"
                        style={{ color: t.t1, fontSize: 17, fontWeight: "600" }}
                      >
                        {title}
                      </Text>
                      <View style={{ ...row, flexWrap: "wrap", rowGap: 0 }}>
                        {hint ? <Text style={{ color: t.t2, fontSize: 13 }}>{hint}</Text> : null}
                        {!entry.hasPassword ? (
                          <Text style={{ color: t.statusWarnColor, fontSize: 13 }}>
                            {text("No password saved")}
                          </Text>
                        ) : null}
                      </View>
                    </View>
                    <SymbolView
                      name={open ? "chevron.down" : "chevron.right"}
                      size={12}
                      tintColor={t.t2}
                    />
                  </Pressable>
                  <Menu
                    accessibilityLabel={[text("Edit login"), title].join(" · ")}
                    actions={[
                      {
                        id: "edit",
                        title: text("Edit login"),
                        attributes: { disabled: state.busy },
                      },
                      {
                        id: "delete",
                        title: text("Delete"),
                        attributes: { destructive: true, disabled: state.busy },
                      },
                    ]}
                    onPressAction={({ nativeEvent: { event } }) => {
                      if (event === "edit") void c.editLogin(entry);
                      if (event === "delete") c.form({ kind: "remove", entry });
                    }}
                  >
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={[text("Edit login"), title].join(" · ")}
                      style={{
                        minWidth: 44,
                        minHeight: 44,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <SymbolView name="ellipsis" size={18} tintColor={t.t2} />
                    </Pressable>
                  </Menu>
                </View>
                {open ? <LoginActions entry={entry} c={c} state={state} /> : null}
              </View>
            );
          })}
        </Card>
      ) : null}
      {filteredAvailable.length ? (
        <Card>
          <Pressable
            style={{ ...row, minHeight: 48 }}
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            onPress={() => setExpanded(!expanded)}
          >
            <Text style={{ flex: 1, color: t.t1, fontSize: 15 }}>
              {text("Accounts without saved logins")}
            </Text>
            <Text style={{ color: t.t2, fontSize: 13 }}>
              {filteredAvailable.length === 1
                ? text("1 account")
                : text("{count} accounts", { count: filteredAvailable.length })}
            </Text>
            <SymbolView
              name={expanded ? "chevron.down" : "chevron.right"}
              size={12}
              tintColorClassName="accent-icon-muted"
            />
          </Pressable>
          {expanded &&
            filteredAvailable.map(({ account, title }) => (
              <Pressable
                key={account.id}
                accessibilityRole="button"
                style={{
                  ...row,
                  minHeight: 48,
                  borderTopWidth: 0.5,
                  borderTopColor: t.hairline,
                }}
                onPress={() => c.form({ kind: "saveLogin", account })}
              >
                <GuardAccountIcon provider={account.provider} />
                <Text style={{ flex: 1, color: t.t1, fontSize: 15 }}>{title}</Text>
                <Text style={{ color: t.accentText, fontSize: 15 }}>{text("Add")}</Text>
              </Pressable>
            ))}
        </Card>
      ) : null}
      {normalizedQuery && !filteredSaved.length && !filteredAvailable.length ? (
        <Text className="text-foreground-muted py-5">{gt("No matching logins")}</Text>
      ) : !saved.length && !available.length ? (
        <Text className="text-foreground-muted py-5">
          {text("Save your username, password and two-step verification key here.")}
        </Text>
      ) : null}
    </>
  );
}
export function AiGuardTool({
  environmentId,
  initialTab,
  onBack,
}: {
  environmentId?: EnvironmentId | undefined;
  initialTab?: GuardTab | undefined;
  onBack?: (() => void) | undefined;
}) {
  const text = guardText(useLocale());
  const t = useGlimmerDepthTokens();
  const title = text("Guard");
  return (
    <ToolHost title={title} requested={environmentId} onBack={onBack}>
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
              style={{ color: t.t1, fontSize: 13, fontWeight: "500", flexShrink: 1 }}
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
                fontSize: 34,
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
              onBack={onBack}
              titleContent={header}
              iosTitleContent={header}
              optionsVersion={host.environments.map((h) => [h.environmentId, h.label, h.connected])}
            />
            <GuardClient
              key={host.environmentId}
              environmentId={host.environmentId}
              computer={host.label}
              initialTab={initialTab}
            />
          </>
        );
      }}
    </ToolHost>
  );
}
function guardSubscription(c: Controls["c"], initialTab: GuardTab | undefined) {
  if (!initialTab) return c.subscribe;
  let opened = false;
  return (notify: () => void) => {
    const stop = c.subscribe(notify);
    if (!opened) {
      opened = true;
      c.tab(initialTab);
    }
    return stop;
  };
}

type GuardPrepared = Option.Option.Value<ReturnType<typeof usePreparedConnection>> | null;
type GuardCopy = ReturnType<typeof guardText>;

function createMobileGuardStore(initialPrepared: GuardPrepared, initialText: GuardCopy) {
  let currentPrepared = initialPrepared;
  let currentText = initialText;
  const view = createGuardView(
    async (op, body, signal) => {
      const prepared = currentPrepared;
      const text = currentText;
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
        throw Error(text("Update and restart Glimmer on the selected computer to refresh quotas."));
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
    initialText,
    subscribeGuardNetwork,
  );
  return {
    view,
    sync(nextPrepared: GuardPrepared, nextText: GuardCopy) {
      currentPrepared = nextPrepared;
      currentText = nextText;
      view.setText(nextText);
    },
  };
}

function GuardClient({
  environmentId,
  computer,
  initialTab,
}: {
  initialTab?: GuardTab | undefined;
  environmentId: EnvironmentId;
  computer: string;
}) {
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const resolved = prepared ? resolveMobileCustomApiConnection(prepared) : null;
  const [stickyBaseUrl, setStickyBaseUrl] = useState<{
    readonly environmentId: EnvironmentId;
    readonly httpBaseUrl: string;
  } | null>(() => (resolved ? { environmentId, httpBaseUrl: resolved.httpBaseUrl } : null));
  if (
    resolved &&
    (stickyBaseUrl?.environmentId !== environmentId ||
      stickyBaseUrl.httpBaseUrl !== resolved.httpBaseUrl)
  ) {
    setStickyBaseUrl({ environmentId, httpBaseUrl: resolved.httpBaseUrl });
  }
  const stableBaseUrl =
    resolved?.httpBaseUrl ??
    (stickyBaseUrl?.environmentId === environmentId ? stickyBaseUrl.httpBaseUrl : "");
  const sessionKey = `${environmentId}\u0000${stableBaseUrl}`;
  return (
    <GuardClientSession
      key={sessionKey}
      prepared={prepared}
      computer={computer}
      initialTab={initialTab}
    />
  );
}

function GuardClientSession({
  prepared,
  computer,
  initialTab,
}: {
  initialTab?: GuardTab | undefined;
  prepared: GuardPrepared;
  computer: string;
}) {
  const locale = useLocale();
  const gt = useGT();
  const text = useMemo(() => guardText(locale), [locale]);
  const active = useTabScreenActive();
  const [store] = useState(() => createMobileGuardStore(prepared, text));
  const c = store.view;
  const previousPreparedRef = useRef<GuardPrepared>(prepared);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep requests on the latest committed connection without replacing the subscribed store.
  useLayoutEffect(() => {
    store.sync(prepared, text);
  }, [store, prepared, text]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Refresh in place once the connection returns after a temporary drop without clearing the last snapshot.
  useEffect(() => {
    const wasDisconnected = previousPreparedRef.current === null;
    previousPreparedRef.current = prepared;
    if (wasDisconnected && prepared !== null && active) {
      void c.refresh();
    }
  }, [active, c, prepared]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Only the visible guard should poll the host.
  useEffect(() => {
    c.setPollingPaused(!active);
  }, [c, active]);
  const subscribe = useMemo(() => guardSubscription(c, initialTab), [c, initialTab]);
  const guardTabs = [
    { value: "accounts", label: gt("Accounts") },
    { value: "guards", label: gt("Guard", { $context: "AI account guard navigation tab" }) },
    { value: "warm", label: gt("Warm-up") },
    { value: "codes", label: gt("Password vault") },
  ] as const;
  const state = useSyncExternalStore(subscribe, c.snapshot);
  const t = useGlimmerDepthTokens(),
    insets = useSafeAreaInsets(),
    bottom = useWorkspaceTabs()?.bottomClearance ?? 0;
  const [refreshing, setRefreshing] = useState(false);
  const { data } = state;
  const feedback = !state.form && (state.error || state.message);
  const top = useContentTopInset();
  const clearance = Math.max(bottom, insets.bottom, useContentBottomInset());
  const props = data ? { c, data, state } : null;
  return (
    <View
      style={{ flex: 1, backgroundColor: t.bgCanvas, paddingTop: top, paddingBottom: clearance }}
    >
      <ScreenScrollView
        key={state.tab}
        contentInsetAdjustmentBehavior="never"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 4,
          paddingBottom: 12,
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
        {props ? (
          state.tab === "accounts" ? (
            <GuardQuotaOverview
              data={props.data}
              stale={state.statusStale}
              displayTime={state.displayTime}
              refreshing={state.refreshingQuotas}
              busy={state.busy}
              onRefresh={c.manualRefresh}
              updatedAt={state.updatedAt}
              expandedAccount={state.expandedAccount}
              onToggleAccount={c.toggleAccount}
              onGuards={() => c.tab("guards")}
              renderDetails={(a, visible) => (
                <AccountDetails
                  {...props}
                  a={a}
                  rows={accountDetails(
                    a,
                    { ...visible, resets: true },
                    {
                      overload: gt("Failed due to service overload"),
                      limited: gt("Requests over the rate limit"),
                    },
                  )}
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
      {feedback ? (
        <View
          style={{
            ...space,
            paddingHorizontal: 16,
            paddingTop: 8,
            paddingBottom: 8,
            backgroundColor: t.surfaceCardSolid,
            borderTopWidth: 0.5,
            borderTopColor: t.hairline,
          }}
        >
          <Text
            selectable
            accessibilityRole={state.error ? "alert" : undefined}
            accessibilityLiveRegion="polite"
            style={{ flex: 1, fontSize: 15, color: state.error ? t.bad : t.t1 }}
          >
            {feedback}
          </Text>
          {state.error ? (
            <Link
              label={data ? text("Refresh") : text("Retry")}
              onPress={() => void c.manualRefresh()}
            />
          ) : null}
        </View>
      ) : null}
      {props && state.form ? <GuardSheet form={state.form} {...props} /> : null}
    </View>
  );
}
