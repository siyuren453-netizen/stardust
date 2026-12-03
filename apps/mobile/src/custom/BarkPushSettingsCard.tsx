import type { EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Clipboard from "expo-clipboard";
import { useEffect, useMemo, useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { ListSection } from "../components/ui/ListSection";
import { ListToggleRow } from "../components/ui/ListToggleRow";
import { SecretRevealButton } from "../components/ui/SecretRevealButton";
import { Notice } from "../components/ui/Notice";
import { usePreparedConnection } from "../state/session";
import {
  fetchBarkPushConfig,
  normalizeAndValidateBarkUrl,
  saveBarkPushConfig,
  sendBarkPushTest,
  type BarkPushConfig,
  type BarkPushTestResult,
} from "./barkPush";
import {
  resolveCustomServerConnectionFromPrepared,
  type CustomServerConnection,
} from "./customHttp";

interface StatusFeedback {
  readonly tone: "default" | "danger";
  readonly message: string;
}

export interface BarkPushSettingsCardProps {
  readonly environmentId?: EnvironmentId | null | undefined;
  /** 可选显式服务端连接（传入后优先于 environmentId） */
  readonly connection?: CustomServerConnection | null | undefined;
  /** 卡片分组标题，默认「Bark 推送（iOS 自签推荐）」 */
  readonly title?: string | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  /** 保存成功回调 */
  readonly onSaved?: ((config: BarkPushConfig) => void) | undefined;
  /** 测试推送完成回调 */
  readonly onTestResult?: ((result: BarkPushTestResult) => void) | undefined;
}

export function BarkPushSettingsCard(props: BarkPushSettingsCardProps) {
  const preparedOption = usePreparedConnection(props.environmentId ?? null);

  const resolvedConnection = useMemo<CustomServerConnection | null>(() => {
    if (props.connection !== undefined) return props.connection;
    const prepared = Option.getOrNull(preparedOption);
    return resolveCustomServerConnectionFromPrepared(prepared);
  }, [preparedOption, props.connection]);

  const connectionKey = resolvedConnection
    ? `${resolvedConnection.httpBaseUrl}\0${resolvedConnection.authorizationHeader ?? resolvedConnection.bearerToken ?? ""}`
    : null;

  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const revealed = connectionKey !== null && revealedKey === connectionKey;
  const [enabled, setEnabled] = useState(false);
  const [serverUrl, setServerUrl] = useState("");
  const [savedSnapshot, setSavedSnapshot] = useState<{
    readonly enabled: boolean;
    readonly serverUrl: string;
  }>({ enabled: false, serverUrl: "" });
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState<StatusFeedback | null>(null);

  const loading = connectionKey !== null && loadedKey !== connectionKey;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads persisted Bark push config from the connected server with abort cleanup on connection change or unmount
  useEffect(() => {
    if (!resolvedConnection || connectionKey === null) {
      return;
    }
    const controller = new AbortController();
    let mounted = true;

    void fetchBarkPushConfig({
      connection: resolvedConnection,
      fetchImpl: props.fetchImpl,
      signal: controller.signal,
    }).then((result) => {
      if (!mounted || controller.signal.aborted) return;
      setLoadedKey(connectionKey);
      if (result.ok) {
        setFeedback(null);
        setEnabled(result.config.enabled);
        setServerUrl(result.config.serverUrl);
        setSavedSnapshot({
          enabled: result.config.enabled,
          serverUrl: result.config.serverUrl,
        });
      } else {
        setFeedback({ tone: "danger", message: result.error });
      }
    });

    return () => {
      mounted = false;
      controller.abort();
    };
  }, [connectionKey, props.fetchImpl, resolvedConnection]);

  const validation = useMemo(() => normalizeAndValidateBarkUrl(serverUrl), [serverUrl]);
  const isConnected = resolvedConnection !== null;
  const isBusy = loading || saving || testing;
  const isDirty =
    enabled !== savedSnapshot.enabled ||
    serverUrl.trim().replace(/\/+$/u, "") !== savedSnapshot.serverUrl.trim().replace(/\/+$/u, "");

  const handlePasteClipboard = async () => {
    if (isBusy) return;
    try {
      const text = (await Clipboard.getStringAsync()).trim();
      if (!text) {
        setFeedback({ tone: "default", message: "剪贴板里还没有内容。" });
        return;
      }
      setServerUrl(text);
      setFeedback(null);
    } catch {
      setFeedback({ tone: "danger", message: "读取剪贴板失败，请手动粘贴。" });
    }
  };

  const handleSave = async (): Promise<boolean> => {
    if (!resolvedConnection || isBusy) return false;
    setSaving(true);
    setFeedback(null);
    const result = await saveBarkPushConfig({
      connection: resolvedConnection,
      enabled,
      serverUrl,
      fetchImpl: props.fetchImpl,
    });
    setSaving(false);

    if (!result.ok) {
      setFeedback({ tone: "danger", message: result.error });
      return false;
    }

    setEnabled(result.config.enabled);
    setServerUrl(result.config.serverUrl);
    setSavedSnapshot({
      enabled: result.config.enabled,
      serverUrl: result.config.serverUrl,
    });
    setFeedback({ tone: "default", message: "Bark 推送设置已保存。" });
    props.onSaved?.(result.config);
    return true;
  };

  const handleSendTest = async () => {
    if (!resolvedConnection || isBusy) return;
    setFeedback(null);

    if (isDirty) {
      const savedOk = await handleSave();
      if (!savedOk) return;
    }

    setTesting(true);
    const result = await sendBarkPushTest({
      connection: resolvedConnection,
      fetchImpl: props.fetchImpl,
    });
    setTesting(false);
    props.onTestResult?.(result);

    if (result.ok) {
      setFeedback({ tone: "default", message: "测试推送已发出，请查看手机通知栏。" });
    } else {
      setFeedback({ tone: "danger", message: result.error ?? "测试推送发送失败。" });
    }
  };

  const footerText = !isConnected
    ? "连接环境后即可配置 Bark 锁屏推送。"
    : "在 iPhone 的 Bark App 复制专属推送地址并粘贴到上方；任务完成、出错或需要审批时会推送到锁屏。";

  return (
    <View className="gap-3">
      <ListSection
        title={props.title ?? "Bark 推送（iOS 自签推荐）"}
        titleIcon={
          <SymbolView name="bell.badge" size={14} tintColorClassName="accent-icon-muted" />
        }
        footer={footerText}
      >
        <ListToggleRow
          label="启用 Bark 推送"
          description="任务结束或等待审批时自动推送到手机"
          value={enabled}
          disabled={!isConnected || isBusy}
          onValueChange={(next) => {
            setEnabled(next);
            setFeedback(null);
          }}
        />

        <View className="gap-3 border-t border-border-subtle px-4 py-3.5">
          <View className="flex-row items-center justify-between gap-2">
            <AppText textRole="caption" className="font-t3-medium text-foreground-muted">
              Bark 推送地址
            </AppText>
            <View className="flex-row items-center gap-2">
              <SecretRevealButton
                revealed={revealed}
                onPress={() => setRevealedKey(revealed ? null : connectionKey)}
              />
              {serverUrl.length > 0 ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="清空推送地址"
                  disabled={!isConnected || isBusy}
                  onPress={() => {
                    setServerUrl("");
                    setFeedback(null);
                  }}
                  hitSlop={8}
                  className="rounded-lg px-2 py-1 active:opacity-65"
                >
                  <AppText textRole="micro" className="font-t3-medium text-foreground-muted">
                    清空
                  </AppText>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="从剪贴板粘贴 Bark 地址"
                disabled={!isConnected || isBusy}
                onPress={() => void handlePasteClipboard()}
                hitSlop={8}
                className="flex-row items-center gap-1 rounded-lg bg-subtle px-2.5 py-1 active:opacity-70"
              >
                <SymbolView name="doc.on.doc" size={12} tintColorClassName="accent-primary" />
                <AppText textRole="micro" className="font-t3-medium text-primary-text">
                  粘贴
                </AppText>
              </Pressable>
            </View>
          </View>

          <AppTextInput
            accessibilityLabel="Bark 推送地址输入框"
            value={serverUrl}
            onChangeText={(value) => {
              setServerUrl(value);
              setFeedback(null);
            }}
            placeholder="https://api.day.app/你的设备Key"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            keyboardType={revealed ? "url" : "default"}
            secureTextEntry={!revealed}
            returnKeyType="done"
            editable={isConnected && !isBusy}
            onSubmitEditing={() => void handleSave()}
          />

          {!validation.ok ? (
            <AppText textRole="caption" className="text-danger-foreground">
              {validation.error}
            </AppText>
          ) : null}

          <View className="flex-row items-center gap-2.5 pt-1">
            <View className="flex-1">
              <Button
                label="保存设置"
                tone="primary"
                size="compact"
                fullWidth
                loading={saving}
                disabled={!isConnected || isBusy || !validation.ok}
                onPress={() => void handleSave()}
              />
            </View>
            <View className="flex-1">
              <Button
                label="发送测试"
                tone="secondary"
                size="compact"
                fullWidth
                loading={testing}
                disabled={
                  !isConnected || isBusy || !enabled || !validation.ok || validation.isEmpty
                }
                onPress={() => void handleSendTest()}
              />
            </View>
          </View>
        </View>
      </ListSection>

      {feedback ? (
        <Notice
          message={feedback.message}
          tone={feedback.tone}
          icon={feedback.tone === "danger" ? "exclamationmark.triangle" : "checkmark.circle"}
          onDismiss={() => setFeedback(null)}
        />
      ) : null}
    </View>
  );
}
