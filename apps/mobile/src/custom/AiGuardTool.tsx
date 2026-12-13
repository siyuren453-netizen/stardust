/* oxlint-disable t3code/no-untranslated-copy -- The local guard tools use the same Chinese terms as the Mac guard. */
import type { EnvironmentId } from "@t3tools/contracts";
import {
  accountDetails,
  accountTitle,
  createGuardView,
  formDescription,
  guardFormTitle,
  guardLogins,
  loginActions,
  guardBrands,
  guardDate,
  guardDefaults,
  guardFields,
  guardGroups,
  guardIssue,
  guardLogKinds,
  guardRemaining,
  guardSlotLabel,
  guardSummary,
  guardTabs,
  slotDetails,
  warmAvailable,
  warmLabel,
  warmResult,
  type GuardAccount,
  type GuardLogin,
  type GuardController,
  type GuardForm,
  type GuardOverview,
  type GuardView,
  type GuardWindow,
} from "@t3tools/shared/custom/guard";
import * as Option from "effect/Option";
import * as Clipboard from "expo-clipboard";
import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import { useEffect, useState, useSyncExternalStore, useMemo, type ReactNode } from "react";
import { Pressable, View, ScrollView, Switch, StyleSheet } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ProviderIcon } from "../components/ProviderIcon";
import { AppText as Text, AppTextInput } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { Sheet } from "../components/ui/Sheet";
import { SegmentedControl } from "../components/ui/SegmentedControl";
import { SymbolView } from "../components/ui/AppSymbol";
import { ScreenScrollView } from "../components/ui/ScreenScrollView";
import { RefreshControl } from "../components/ui/RefreshControl";
import { useDeadlinePassed } from "../lib/clock";
import { useTabScreenActive } from "../lib/useTabScreenActive";
import { useGlimmerDepthTokens } from "../lib/useGlimmerDepthTokens";
import { ToolHost } from "../features/layout/workspace/ToolHost";
import { WorkspacePageBar } from "../features/layout/workspace/WorkspacePageBar";
import { useWorkspaceTabs } from "../features/layout/workspace/WorkspaceTabsContext";
import { usePreparedConnection } from "../state/session";
import { resolveMobileCustomApiConnection } from "./customApiClient";
import { fetchCustomApi } from "./customHttp";

type Controls = { c: GuardController; data: GuardOverview; state: GuardView };
const row = { flexDirection: "row", alignItems: "center", gap: 10 } as const;
const space = { ...row, justifyContent: "space-between" } as const;
function Card({ children }: { children: ReactNode }) {
  const t = useGlimmerDepthTokens();
  return (
    <View
      style={{
        ...t.cardShadow,
        backgroundColor: t.surfaceCard,
        borderColor: t.hairline,
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: 18,
        paddingHorizontal: 16,
      }}
    >
      {children}
    </View>
  );
}
function Link({
  label,
  onPress,
  disabled,
  destructive,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  destructive?: boolean;
}) {
  const t = useGlimmerDepthTokens();
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        opacity: disabled ? 0.4 : pressed ? 0.65 : 1,
        minHeight: 38,
        justifyContent: "center",
      })}
    >
      <Text style={{ fontSize: 14, fontWeight: "500", color: destructive ? t.bad : t.accentText }}>
        {label}
      </Text>
    </Pressable>
  );
}
function DetailRows({ rows }: { rows: string[][] }) {
  const t = useGlimmerDepthTokens();
  return (
    <View style={{ gap: 9, paddingVertical: 10 }}>
      {rows.map(([name, value]) => (
        <View key={name} style={space}>
          <Text style={{ color: t.t2, fontSize: 13 }}>{name}</Text>
          <Text selectable style={{ flex: 1, textAlign: "right", fontSize: 13, color: t.t1 }}>
            {value || "–"}
          </Text>
        </View>
      ))}
    </View>
  );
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
  return (
    <View style={{ ...row, flexWrap: "wrap", columnGap: 22, rowGap: 0 }}>
      {loginActions(entry, copied).map(({ field, label }) => (
        <Link
          key={field}
          label={label}
          onPress={() => void c.copyLogin(entry, field, (value) => Clipboard.setStringAsync(value))}
        />
      ))}
    </View>
  );
}
function Meter({ title, value }: { title: string; value: GuardWindow }) {
  const t = useGlimmerDepthTokens();
  const resetAt = value.resetsAt ? Date.parse(value.resetsAt) : null;
  const passed = useDeadlinePassed(resetAt);
  const left = guardRemaining(value, passed);
  return (
    <View style={{ flex: 1, gap: 7 }}>
      <View style={space}>
        <Text style={{ color: t.t2, fontSize: 12 }}>{title}</Text>
        <Text
          className="tabular-nums"
          style={{
            fontSize: 13,
            fontWeight: "500",
            color: left === null ? t.t3 : left <= 10 ? t.bad : t.t1,
          }}
        >
          {left === null ? "待刷新" : `${left}%`}
        </Text>
      </View>
      <View style={{ height: 5, borderRadius: 4, backgroundColor: t.trackBg }}>
        {left !== null ? (
          <View
            style={{
              height: 5,
              width: `${left}%`,
              borderRadius: 4,
              backgroundColor: left <= 10 ? t.bad : t.quotaFill,
            }}
          />
        ) : null}
      </View>
    </View>
  );
}
function Account({ a, c, state, data, first }: { a: GuardAccount; first: boolean } & Controls) {
  const t = useGlimmerDepthTokens(),
    open = state.expanded === a.id,
    issue = guardIssue(a);
  const entry = data.codes.find((e) => e.account === a.ref);
  const subtitle =
    [a.plan, a.slot?.country?.split(" · ")[0], a.tickets != null ? a.tickets + " 张重置券" : null]
      .filter(Boolean)
      .join(" · ") || (issue ? "" : a.state);
  return (
    <View
      style={{
        borderTopColor: t.hairline,
        borderTopWidth: first ? 0 : StyleSheet.hairlineWidth,
        paddingVertical: 14,
        gap: 11,
      }}
    >
      <Pressable
        style={row}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => c.expand(a.id)}
      >
        <View style={{ flex: 1, gap: 4 }}>
          <Text
            numberOfLines={1}
            ellipsizeMode="middle"
            style={{ color: t.t1, fontSize: 15, fontWeight: "500" }}
          >
            {data.notes[a.id] || accountTitle(a)}
          </Text>
          {subtitle ? (
            <Text numberOfLines={1} style={{ color: t.t3, fontSize: 12 }}>
              {subtitle}
            </Text>
          ) : null}
        </View>
        {issue ? (
          <Text style={{ color: a.state === "冷号" ? t.t2 : t.paceOverText, fontSize: 12 }}>
            {issue}
          </Text>
        ) : null}
        <SymbolView
          name={open ? "chevron.up" : "chevron.down"}
          size={12}
          tintColorClassName="accent-icon-muted"
        />
      </Pressable>
      {a.five || a.week ? (
        <Pressable onPress={() => c.expand(a.id)} style={{ ...row, gap: 20 }}>
          {a.five ? <Meter title="5 小时" value={a.five} /> : null}
          {a.week ? <Meter title="7 天" value={a.week} /> : null}
        </Pressable>
      ) : null}
      {open ? (
        <>
          {entry ? <LoginActions entry={entry} c={c} copied={state.copied} /> : null}
          <DetailRows rows={accountDetails(a)} />
          <View style={{ ...row, flexWrap: "wrap", columnGap: 20, rowGap: 0 }}>
            <Link label="备注" onPress={() => c.form({ kind: "note", account: a })} />
            {entry ? (
              <Link label="编辑登录信息" onPress={() => void c.editLogin(entry)} />
            ) : (
              <Link
                label="保存登录信息"
                onPress={() => c.form({ kind: "saveLogin", account: a })}
              />
            )}
            {a.slot ? (
              <Link
                label="隔离浏览器"
                disabled={state.busy || !a.ready}
                onPress={() => {
                  if (a.slot) c.browser(a.slot);
                }}
              />
            ) : null}
            {a.provider === "codex" ? (
              <Link
                label="预热"
                disabled={state.busy || !warmAvailable(a)}
                onPress={() => c.warm("one", a.id)}
              />
            ) : null}
          </View>
        </>
      ) : null}
    </View>
  );
}
function Accounts(props: Controls) {
  const { c, data } = props,
    t = useGlimmerDepthTokens(),
    summary = guardSummary(data);
  return (
    <>
      <View style={space}>
        <Pressable onPress={() => c.tab("guards")} style={{ ...row, gap: 6, minHeight: 36 }}>
          <View
            style={{
              width: 7,
              height: 7,
              borderRadius: 4,
              backgroundColor: summary.ok ? t.ok : t.warn,
            }}
          />
          <Text style={{ fontSize: 13, color: t.t2 }}>{summary.text}</Text>
          <SymbolView name="chevron.right" size={10} tintColorClassName="accent-icon-muted" />
        </Pressable>
        <Text style={{ color: t.t3, fontSize: 12 }}>剩余额度</Text>
      </View>
      {guardGroups.map((provider) => {
        const accounts = data.accounts.filter((a) => a.provider === provider);
        if (!accounts.length) return null;
        return (
          <View key={provider} style={{ gap: 6 }}>
            <View style={{ ...space, minHeight: 36, paddingHorizontal: 2 }}>
              <View style={row}>
                <ProviderIcon
                  provider={provider === "claude" ? "claudeAgent" : provider}
                  size={21}
                />
                <Text style={{ fontSize: 17, fontWeight: "600", color: t.t1 }}>
                  {guardBrands[provider]}
                </Text>
                <Text style={{ color: t.t3, fontSize: 14 }}>{accounts.length}</Text>
              </View>
              {provider === "codex" ? (
                <Link
                  label={props.state.busy ? "处理中…" : "全部预热"}
                  disabled={props.state.busy || data.busy}
                  onPress={() => c.warm("all")}
                />
              ) : null}
            </View>
            <Card>
              {accounts.map((a, i) => (
                <Account key={a.id} {...props} a={a} first={i === 0} />
              ))}
            </Card>
          </View>
        );
      })}
      {!data.accounts.length ? <Text>暂无账号</Text> : null}
    </>
  );
}
function Guards({ c, state, data }: Controls) {
  const t = useGlimmerDepthTokens();
  const g = data.guards.find((x) => x.id === state.selected);
  const channels =
    state.selected === "codex"
      ? (["connections", "blocked", "events"] as const)
      : (["connections", "blocked", "checks", "incidents"] as const);
  return (
    <>
      <SegmentedControl
        size="compact"
        options={data.guards.map((x) => ({ value: x.id, label: x.name }))}
        selected={state.selected}
        onSelect={(id) => c.guard(id)}
      />
      <View style={space}>
        <Text style={{ color: t.t2 }}>
          网关{data.gateway ? "在线" : "离线"} · {g?.online ? "已阻断 " + g.blocked : "守卫离线"}
        </Text>
        <Link label="刷新探测" disabled={state.busy} onPress={c.probe} />
      </View>
      <Card>
        {g?.slots.map((s) => (
          <View
            key={s.id}
            style={{
              borderBottomWidth: StyleSheet.hairlineWidth,
              borderColor: t.hairline,
              paddingVertical: 12,
            }}
          >
            <Pressable style={space} onPress={() => c.expand(String(s.id))}>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={{ fontWeight: "500" }}>
                  {s.id}　{s.ip || "未核验"}　{s.country}
                </Text>
                <Text numberOfLines={1} style={{ color: t.t3, fontSize: 12 }}>
                  {s.node}
                </Text>
              </View>
              <Text
                style={{
                  color: s.standby ? t.t3 : s.ready ? t.ok : t.bad,
                  fontSize: 13,
                }}
              >
                {guardSlotLabel(s)}
              </Text>
              <SymbolView
                name={state.expanded === String(s.id) ? "chevron.up" : "chevron.down"}
                size={12}
                tintColorClassName="accent-icon-muted"
              />
            </Pressable>
            {state.expanded === String(s.id) ? (
              <>
                <DetailRows rows={slotDetails(s)} />
                <View style={space}>
                  <Link
                    label="隔离浏览器"
                    disabled={!s.ready || state.busy}
                    onPress={() => c.browser(s)}
                  />
                  <Link
                    label="采纳出口"
                    disabled={!s.ip}
                    onPress={() => c.form({ kind: "adopt", slot: s })}
                  />
                  <Link label="编辑策略" onPress={() => c.form({ kind: "edit", slot: s })} />
                </View>
              </>
            ) : null}
          </View>
        ))}
      </Card>
      <Text className="font-t3-semibold text-base">实时日志</Text>
      <SegmentedControl
        size="compact"
        options={channels.map((k) => ({ value: k, label: guardLogKinds[k] }))}
        selected={state.channel}
        onSelect={(v) => c.guard(state.selected, v)}
      />
      <Card>
        {state.logs.length ? (
          state.logs.map((l) => (
            <View
              key={[l.at, l.slot, l.target, l.result, l.ms, l.reason].join(":")}
              style={{
                paddingVertical: 10,
                borderBottomColor: t.hairline,
                borderBottomWidth: StyleSheet.hairlineWidth,
              }}
            >
              <Text>{[l.target, l.result, l.reason].filter(Boolean).join(" · ")}</Text>
              <Text style={{ color: t.t3, fontSize: 12 }}>
                {guardDate(l.at)} · 槽位 {l.slot ?? state.selected.slice(-1)}{" "}
                {l.ms != null ? l.ms + " ms" : ""}
              </Text>
            </View>
          ))
        ) : (
          <Text className="py-4 text-foreground-muted">暂无记录</Text>
        )}
      </Card>
    </>
  );
}
function Warm({ c, state, data }: Controls) {
  const t = useGlimmerDepthTokens(),
    busy = state.busy || data.busy;
  return (
    <>
      <Card>
        <View style={space}>
          <Text className="text-base font-t3-semibold">GPT-6.3 Astra</Text>
          <Link label="演练" disabled={busy} onPress={() => c.warm("all", undefined, true)} />
        </View>
        <View style={row}>
          <Link label="全部预热" disabled={busy} onPress={() => c.warm("all")} />
          <Link label="仅预热冷号" disabled={busy} onPress={() => c.warm("cold")} />
        </View>
        {data.accounts
          .filter((x) => x.provider === "codex")
          .map((a) => (
            <View
              key={a.id}
              style={{
                ...space,
                borderTopWidth: StyleSheet.hairlineWidth,
                borderTopColor: t.hairline,
              }}
            >
              <Text className="min-w-0 flex-1" numberOfLines={1} ellipsizeMode="middle">
                {accountTitle(a)}
              </Text>
              <Text style={{ fontSize: 12, color: t.t2 }}>{a.state}</Text>
              <Link
                label="预热"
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
          <Text>定时预热与提醒</Text>
          <Text style={{ color: t.t3 }}>
            {[
              data.config.daily ? data.config.time : null,
              data.config.reset ? "重置后" : null,
              data.config.notify ? "提醒" : null,
            ]
              .filter(Boolean)
              .join(" · ") || "未开启"}
            　›
          </Text>
        </Pressable>
      </Card>
      {data.error ? <Text style={{ color: t.bad }}>{data.error}</Text> : null}
      <Text className="font-t3-semibold text-base">预热记录</Text>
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
              <Text style={{ fontSize: 12, color: t.t2 }}>
                {warmResult(x)} {x.status || ""}
              </Text>
            </View>
          ))
        ) : (
          <Text className="py-4">暂无记录</Text>
        )}
      </Card>
    </>
  );
}
function LoginVault({ c, data, state }: Controls) {
  const t = useGlimmerDepthTokens();
  const { saved, available } = guardLogins(data);
  return (
    <>
      <View style={space}>
        <Link label="添加登录信息" onPress={() => c.form({ kind: "saveLogin" })} />
        <View style={{ ...row, gap: 16 }}>
          <Link label="加密备份" onPress={() => c.form({ kind: "export" })} />
          <Link label="还原" onPress={() => c.form({ kind: "import" })} />
        </View>
      </View>
      {saved.length ? (
        <Card>
          {saved.map(({ entry, account, title, hint }, index) => {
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
                  {account ? (
                    <ProviderIcon provider={account.provider} size={22} />
                  ) : (
                    <SymbolView
                      name="person.crop.circle"
                      size={20}
                      tintColorClassName="accent-icon-muted"
                    />
                  )}
                  <View style={{ flex: 1, gap: 3 }}>
                    <Text
                      numberOfLines={1}
                      style={{ color: t.t1, fontSize: 16, fontWeight: "600" }}
                    >
                      {title}
                    </Text>
                    {hint ? (
                      <Text numberOfLines={1} style={{ color: t.t2, fontSize: 13 }}>
                        {hint}
                      </Text>
                    ) : null}
                  </View>
                  <SymbolView
                    name={open ? "chevron.up" : "chevron.down"}
                    size={12}
                    tintColorClassName="accent-icon-muted"
                  />
                </Pressable>
                <LoginActions entry={entry} c={c} copied={state.copied} />
                {open ? (
                  <View style={space}>
                    <Link label="编辑登录信息" onPress={() => void c.editLogin(entry)} />
                    <Link
                      destructive
                      label="删除"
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
        <>
          <Text style={{ color: t.t2, fontSize: 13 }}>未保存登录信息</Text>
          <Card>
            {available.map(({ account, title }, index) => (
              <Pressable
                key={account.id}
                accessibilityRole="button"
                style={{
                  ...row,
                  minHeight: 54,
                  borderTopWidth: index ? StyleSheet.hairlineWidth : 0,
                  borderTopColor: t.hairline,
                }}
                onPress={() => c.form({ kind: "saveLogin", account })}
              >
                <ProviderIcon provider={account.provider} size={20} />
                <Text
                  style={{ flex: 1, color: t.t1, fontSize: 15 }}
                  numberOfLines={1}
                  ellipsizeMode="middle"
                >
                  {title}
                </Text>
                <Text style={{ color: t.accentText, fontSize: 14 }}>添加</Text>
              </Pressable>
            ))}
          </Card>
        </>
      ) : null}
      {!saved.length && !available.length ? (
        <Text className="text-foreground-muted py-5">
          可在这里保存登录账号、密码和两步验证密钥。
        </Text>
      ) : null}
    </>
  );
}
function GuardSheet({ form, c, state, data }: { form: GuardForm } & Controls) {
  const [fields, set] = useState(() => guardDefaults(form, data.notes));
  const [backup, saveBackup] = useState<unknown>();
  const update = (key: string, value: string) => set((prev) => ({ ...prev, [key]: value }));
  async function pick() {
    const result = await DocumentPicker.getDocumentAsync({
      type: "application/json",
      copyToCacheDirectory: true,
    });
    if (result.canceled) return;
    const asset = result.assets?.[0];
    if (!asset) return;
    saveBackup(undefined);
    const file = new File(asset.uri);
    if (file.size > 2000000) throw Error("文件过大");
    saveBackup(JSON.parse(await file.text()));
    update("file", asset.name);
  }
  return (
    <Sheet title={guardFormTitle(form)} onClose={() => c.form(null)} dismissDisabled={state.busy}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 20, gap: 16 }}
      >
        {formDescription(form) ? <Text selectable>{formDescription(form)}</Text> : null}
        {guardFields(form, fields).map((f) => (
          <View key={f.key} style={{ gap: 7 }}>
            {f.type === "toggle" ? (
              <View style={space}>
                <Text>{f.label}</Text>
                <Switch
                  value={fields[f.key] === "true"}
                  onValueChange={(v) => update(f.key, String(v))}
                />
              </View>
            ) : f.type === "file" ? (
              <Link
                label={fields.file || f.label}
                onPress={() => void pick().catch(() => c.fail(Error("请检查备份文件")))}
              />
            ) : (
              <>
                <Text className="text-sm text-foreground-muted">{f.label}</Text>
                {f.options ? (
                  <SegmentedControl
                    options={f.options.map((value) => ({ label: value, value }))}
                    selected={fields[f.key] ?? f.options[0] ?? ""}
                    onSelect={(v) => update(f.key, v)}
                  />
                ) : (
                  <AppTextInput
                    className="rounded-xl bg-subtle px-3 py-3 text-base"
                    secureTextEntry={f.type === "secret"}
                    autoCorrect={false}
                    autoCapitalize="none"
                    autoComplete="off"
                    value={fields[f.key] ?? ""}
                    placeholder={f.placeholder}
                    onChangeText={(v) => update(f.key, v)}
                  />
                )}
              </>
            )}
          </View>
        ))}
        {state.error ? <Text className="text-danger">{state.error}</Text> : null}
        <Button
          fullWidth
          label={form.kind === "remove" ? "确认删除" : form.kind === "saveLogin" ? "保存" : "确认"}
          loading={state.busy}
          tone={form.kind === "remove" ? "danger" : "primary"}
          onPress={() => c.submit(fields, backup)}
        />
      </ScrollView>
    </Sheet>
  );
}
export function AiGuardTool() {
  return (
    <ToolHost title="守卫">
      {(host) => (
        <>
          <WorkspacePageBar
            title="守卫"
            subtitle={host.label}
            menus={
              host.environments.length > 1
                ? [
                    {
                      title: host.label,
                      icon: "desktopcomputer",
                      items: host.environments.map((h) => ({
                        id: h.environmentId,
                        title: h.label,
                        disabled: !h.connected,
                        selected: h.environmentId === host.environmentId,
                        onPress: () => host.select(h.environmentId),
                      })),
                    },
                  ]
                : []
            }
          />
          <GuardClient key={host.environmentId} environmentId={host.environmentId} />
        </>
      )}
    </ToolHost>
  );
}
function GuardClient({ environmentId }: { environmentId: EnvironmentId }) {
  const active = useTabScreenActive();
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const c = useMemo(
    () =>
      createGuardView(async (op, body, signal) => {
        if (!prepared) throw Error("电脑未连接");
        const connection = resolveMobileCustomApiConnection(prepared);
        if (!connection) throw Error("电脑未连接");
        const response = await fetchCustomApi({
          connection,
          pathname: "/api/custom/ai-guard/" + op,
          method: "POST",
          includeJsonContentType: true,
          body: JSON.stringify(body),
          signal,
          timeoutMs: op === "warm" ? 300000 : op === "guard" ? 95000 : 18000,
        });
        if (!response.ok)
          throw Error(
            response.status === 403
              ? "当前连接没有管理权限"
              : response.status === 400
                ? op === "saveLogin"
                  ? "请检查登录信息、两步验证密钥和周期"
                  : "请检查输入、出口状态或备份口令"
                : "请检查所选电脑上的微光版本和守卫状态",
          );
        return response.json();
      }),
    [prepared],
  );
  const state = useSyncExternalStore(c.subscribe, c.snapshot);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Pause requests and timers without losing the current computer's account list.
  useEffect(() => (active ? c.start() : undefined), [active, c]);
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
          paddingHorizontal: 16,
          paddingTop: 4,
          paddingBottom: Math.max(bottom + 22, insets.bottom + 32),
          gap: 12,
        }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void c.refresh().finally(() => setRefreshing(false));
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
            <Link label="重试" onPress={() => void c.refresh()} />
          </View>
        ) : null}
        {state.message ? (
          <Text selectable style={{ color: t.t2 }}>
            {state.message}
          </Text>
        ) : null}
        {props ? (
          state.tab === "accounts" ? (
            <Accounts {...props} />
          ) : state.tab === "guards" ? (
            <Guards {...props} />
          ) : state.tab === "warm" ? (
            <Warm {...props} />
          ) : (
            <LoginVault {...props} />
          )
        ) : !state.error ? (
          <View
            accessibilityRole="progressbar"
            accessibilityLabel="加载守卫账号"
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
