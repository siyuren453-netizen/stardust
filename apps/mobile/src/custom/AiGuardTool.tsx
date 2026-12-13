import { useLocale } from "gt-react-native";
import type { EnvironmentId } from "@t3tools/contracts";
import {
  accountDetails,
  accountTitle,
  guardText,
  guardSummary,
  guardWarmModel,
  createGuardView,
  formDescription,
  guardFormTitle,
  guardLogins,
  loginActions,
  guardDate,
  guardDefaults,
  guardFields,
  guardLogKinds,
  guardSlotLabel,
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
} from "@t3tools/shared/custom/guard";
import * as Option from "effect/Option";
import * as Clipboard from "expo-clipboard";
import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import { useState, useSyncExternalStore, useMemo, type ReactNode } from "react";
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

type Controls = { c: GuardController; data: GuardOverview; state: GuardView };
const row = { flexDirection: "row", alignItems: "center", gap: 10 } as const;
const space = { ...row, justifyContent: "space-between" } as const;
function Card({ children }: { children: ReactNode }) {
  const t = useGlimmerDepthTokens();
  return (
    <View
      style={{
        backgroundColor: t.surfaceCardSolid,
        borderRadius: 22,
        borderCurve: "continuous",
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
function AccountDetails({ a, c, state, data }: { a: GuardAccount } & Controls) {
  const text = guardText(useLocale());
  const entry = data.codes.find((e) => e.account === a.ref);
  return (
    <>
      {entry ? <LoginActions entry={entry} c={c} copied={state.copied} /> : null}
      <DetailRows rows={accountDetails(a)} />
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
            disabled={state.busy || !a.ready}
            onPress={() => {
              if (a.slot) c.browser(a.slot);
            }}
          />
        ) : null}
        {a.provider === "codex" ? (
          <Link
            label={text("Warm up")}
            disabled={state.busy || !warmAvailable(a)}
            onPress={() => c.warm("one", a.id)}
          />
        ) : null}
      </View>
    </>
  );
}
function Guards({ c, state, data }: Controls) {
  const text = guardText(useLocale());
  const t = useGlimmerDepthTokens();
  const g = data.guards.find((x) => x.id === state.selected);
  const channels =
    state.selected === "codex"
      ? (["connections", "blocked", "events"] as const)
      : (["connections", "blocked", "checks", "incidents"] as const);
  const healthy = data.guards.length > 0 && guardSummary(data).ok;
  const online = data.guards.filter((guard) => guard.online).length;
  const subtitle = [
    data.gateway ? text("Gateway online") : text("Gateway offline"),
    online === 1 ? text("1 guard online") : text("{count} guards online", { count: online }),
  ].join(" · ");
  const heading = { color: t.t1, fontSize: 19, fontWeight: "700" } as const;
  const divider = { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.hairlineStrong };
  return (
    <>
      <Card>
        <View style={{ ...row, minHeight: 73, gap: 12 }}>
          <SymbolView
            name={healthy ? "checkmark.shield" : "exclamationmark.shield"}
            size={32}
            tintColor={healthy ? t.ok : t.warn}
          />
          <View style={{ flex: 1, gap: 3 }}>
            <Text accessibilityRole="header" style={heading}>
              {healthy ? text("Running normally") : text("Needs attention")}
            </Text>
            <Text style={{ color: t.t2, fontSize: 14 }}>{subtitle}</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={text("Refresh")}
            disabled={state.busy}
            style={({ pressed }) => ({
              minHeight: 44,
              minWidth: 44,
              alignItems: "center",
              justifyContent: "center",
              opacity: pressed || state.busy ? 0.5 : 1,
            })}
            onPress={() => void c.refresh()}
          >
            <SymbolView name="arrow.clockwise" tintColor={t.accentText} size={21} />
          </Pressable>
        </View>
        <View style={{ ...space, ...divider, minHeight: 48 }}>
          {data.guards.length ? (
            <Menu
              actions={data.guards.map(({ id, name }) => ({
                id,
                title: name,
                state: id === state.selected ? "on" : "off",
              }))}
              onPressAction={({ nativeEvent }) => {
                const selected = data.guards.find((x) => x.id === nativeEvent.event);
                if (selected && selected.id !== state.selected) c.guard(selected.id);
              }}
            >
              <Pressable
                style={{ ...row, minHeight: 44 }}
                accessibilityRole="button"
                accessibilityLabel={g?.name ?? text("Guard")}
              >
                {g ? (
                  <ProviderIcon provider={g.id === "codex" ? "codex" : "claudeAgent"} size={23} />
                ) : null}
                <Text style={{ fontSize: 16, fontWeight: "600", color: t.t1 }}>
                  {g?.name ?? text("Guard")}
                </Text>
                <SymbolView name="chevron.down" size={11} tintColorClassName="accent-icon-muted" />
              </Pressable>
            </Menu>
          ) : (
            <Text style={{ color: t.t2 }}>{text("No guards")}</Text>
          )}
          <Text style={{ fontSize: 14, color: t.t2, flexShrink: 1, textAlign: "right" }}>
            {!g?.online
              ? text("Guard offline")
              : g.blocked == null
                ? text("Blocked count unknown")
                : text("Blocked {count}", { count: g.blocked })}
          </Text>
        </View>
      </Card>
      <View style={{ ...space, paddingHorizontal: 3 }}>
        <Text accessibilityRole="header" style={heading}>
          {text("Slot status")}
        </Text>
        {g ? <Link label={text("Refresh checks")} disabled={state.busy} onPress={c.probe} /> : null}
      </View>
      <Card>
        {g?.slots.length ? (
          g.slots.map((s, index) => {
            const open = state.expanded === String(s.id);
            const statusColor = s.standby ? t.t3 : s.ready ? t.ok : t.bad;
            return (
              <View key={s.id} style={index ? divider : undefined}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: open }}
                  style={{ ...row, gap: 12, minHeight: 54 }}
                  onPress={() => c.expand(String(s.id))}
                >
                  <View
                    style={{
                      minWidth: 30,
                      minHeight: 30,
                      borderRadius: 9,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: s.standby ? t.surfaceSubtle : t.accentSoft,
                    }}
                  >
                    <Text
                      className="tabular-nums"
                      style={{
                        color: s.standby ? t.t2 : t.accentText,
                        fontSize: 14,
                        fontWeight: "600",
                      }}
                    >
                      {String(s.id).padStart(2, "0")}
                    </Text>
                  </View>
                  <Text
                    numberOfLines={1}
                    ellipsizeMode="middle"
                    style={{ flex: 1, color: t.t1, fontSize: 16 }}
                  >
                    {s.node || text("Slot {id}", { id: s.id })}
                  </Text>
                  <View
                    style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: statusColor }}
                  />
                  <Text style={{ color: statusColor, fontSize: 14 }}>{guardSlotLabel(s)}</Text>
                  <SymbolView
                    name={open ? "chevron.down" : "chevron.right"}
                    size={12}
                    tintColorClassName="accent-icon-muted"
                  />
                </Pressable>
                {open ? (
                  <>
                    <DetailRows
                      rows={[
                        [
                          text("Current exit"),
                          [s.ip || text("Not verified"), s.country].filter(Boolean).join(" · "),
                        ],
                        ...slotDetails(s),
                      ]}
                    />
                    <View style={{ ...space, flexWrap: "wrap", rowGap: 0 }}>
                      <Link
                        label={text("Isolated browser")}
                        disabled={!s.ready || state.busy}
                        onPress={() => c.browser(s)}
                      />
                      <Link
                        label={text("Use this exit")}
                        disabled={!s.ip}
                        onPress={() => c.form({ kind: "adopt", slot: s })}
                      />
                      <Link
                        label={text("Edit policy")}
                        onPress={() => c.form({ kind: "edit", slot: s })}
                      />
                    </View>
                  </>
                ) : null}
              </View>
            );
          })
        ) : (
          <Text style={{ color: t.t2, paddingVertical: 16 }}>{text("No slots")}</Text>
        )}
      </Card>
      <View style={{ ...space, paddingHorizontal: 3, paddingTop: 6 }}>
        <Text accessibilityRole="header" style={heading}>
          {text("Live logs")}
        </Text>
        {state.logsUpdatedAt ? (
          <Text style={{ fontSize: 12.5, color: t.t2 }}>
            {text("Updated {time}", {
              time: new Date(state.logsUpdatedAt).toTimeString().slice(0, 5),
            })}
          </Text>
        ) : null}
      </View>
      <SegmentedControl
        size="compact"
        options={channels.map((k) => ({ value: k, label: guardLogKinds[k] }))}
        selected={state.channel}
        onSelect={(v) => c.guard(state.selected, v)}
      />
      <Card>
        {state.logs.length ? (
          state.logs.map((l, index) => {
            const stamp = new Date(l.at);
            const slot = l.slot ?? (state.selected === "codex" ? null : state.selected.slice(-1));
            const ok = /^(ok|connected|success|allowed|成功|连接成功|正常)$/iu.test(l.result);
            const id = JSON.stringify([l.at, l.slot, l.target, l.result, l.ms, l.reason, index]);
            const open = state.expanded === id;
            return (
              <Pressable
                key={id}
                accessibilityRole="button"
                accessibilityState={{ expanded: open }}
                style={index ? divider : undefined}
                onPress={() => c.expand(id)}
              >
                <View style={{ ...row, minHeight: 44 }}>
                  <Text className="tabular-nums" style={{ color: t.t2, fontSize: 13 }}>
                    {Number.isFinite(stamp.getTime()) ? stamp.toTimeString().slice(0, 8) : "–"}
                  </Text>
                  {slot != null ? (
                    <Text style={{ color: t.t1, fontSize: 14 }}>
                      {text("Slot {id}", { id: slot })}
                    </Text>
                  ) : null}
                  <Text
                    numberOfLines={1}
                    style={{
                      flex: 1,
                      fontSize: 14,
                      color: ok ? t.ok : state.channel === "blocked" ? t.bad : t.t1,
                    }}
                  >
                    {l.result || l.reason || l.target || "–"}
                  </Text>
                  {l.ms != null ? (
                    <Text className="tabular-nums" style={{ color: t.t2, fontSize: 13 }}>
                      {l.ms} ms
                    </Text>
                  ) : null}
                </View>
                {open ? (
                  <Text selectable style={{ paddingBottom: 12, fontSize: 13, color: t.t2 }}>
                    {[guardDate(l.at), l.target, l.result, l.reason].filter(Boolean).join(" · ")}
                  </Text>
                ) : null}
              </Pressable>
            );
          })
        ) : (
          <Text className="py-4 text-foreground-muted">{text("No records")}</Text>
        )}
      </Card>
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
    busy = state.busy || data.busy;
  return (
    <>
      <Card>
        <View style={space}>
          <Text className="text-base font-t3-semibold">{guardWarmModel}</Text>
          <Link
            label={text("Dry run")}
            disabled={busy}
            onPress={() => c.warm("all", undefined, true)}
          />
        </View>
        <View style={row}>
          <Link label={text("Warm up all")} disabled={busy} onPress={() => c.warm("all")} />
          <Link
            label={text("Warm up cold accounts only")}
            disabled={busy}
            onPress={() => c.warm("cold")}
          />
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
              <Text style={{ fontSize: 12, color: t.t2 }}>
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
function LoginVault({ c, data, state }: Controls) {
  const text = guardText(useLocale());
  const t = useGlimmerDepthTokens();
  const { saved, available } = guardLogins(data);
  return (
    <>
      <View style={space}>
        <Link label={text("Add login")} onPress={() => c.form({ kind: "saveLogin" })} />
        <View style={{ ...row, gap: 16 }}>
          <Link label={text("Encrypted backup")} onPress={() => c.form({ kind: "export" })} />
          <Link label={text("Restore")} onPress={() => c.form({ kind: "import" })} />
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
        <>
          <Text style={{ color: t.t2, fontSize: 13 }}>{text("Accounts without saved logins")}</Text>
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
                <Text style={{ color: t.accentText, fontSize: 14 }}>{text("Add")}</Text>
              </Pressable>
            ))}
          </Card>
        </>
      ) : null}
      {!saved.length && !available.length ? (
        <Text className="text-foreground-muted py-5">
          {text("Save your username, password and two-step verification key here.")}
        </Text>
      ) : null}
    </>
  );
}
function GuardSheet({ form, c, state, data }: { form: GuardForm } & Controls) {
  const text = guardText(useLocale());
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
    if (file.size > 2000000) throw Error(text("File too large"));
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
                onPress={() =>
                  void pick().catch(() => c.fail(Error(text("Check the backup file."))))
                }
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
          label={
            form.kind === "remove"
              ? text("Confirm deletion")
              : form.kind === "saveLogin"
                ? text("Save")
                : text("Confirm")
          }
          loading={state.busy}
          tone={form.kind === "remove" ? "danger" : "primary"}
          onPress={() => c.submit(fields, backup)}
        />
      </ScrollView>
    </Sheet>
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
            <GuardClient key={host.environmentId} environmentId={host.environmentId} />
          </>
        );
      }}
    </ToolHost>
  );
}
const pauseGuard = () => () => {};
function GuardClient({ environmentId }: { environmentId: EnvironmentId }) {
  const locale = useLocale();
  const text = useMemo(() => guardText(locale), [locale]);
  const active = useTabScreenActive();
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const c = useMemo(
    () =>
      createGuardView(async (op, body, signal) => {
        if (!prepared) throw Error(text("Computer disconnected"));
        const connection = resolveMobileCustomApiConnection(prepared);
        if (!connection) throw Error(text("Computer disconnected"));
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
      }, text),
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
              refreshing={state.refreshingQuotas}
              busy={state.busy}
              onRefresh={c.manualRefresh}
              updatedAt={state.updatedAt}
              expanded={state.expanded}
              onExpand={c.expand}
              onGuards={() => c.tab("guards")}
              renderDetails={(a) => <AccountDetails {...props} a={a} />}
            />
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
