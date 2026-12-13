/* oxlint-disable t3code/no-untranslated-copy -- custom mobile thought translator settings card renders concise Chinese UI copy */
import { isPhoneLocalEnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { ListSection } from "../components/ui/ListSection";
import { ListToggleRow } from "../components/ui/ListToggleRow";
import { Notice } from "../components/ui/Notice";
import { cn } from "../lib/cn";
import { appAtomRegistry } from "../state/atom-registry";
import { useEnvironments } from "../state/environments";
import { environmentSession, usePreparedConnection } from "../state/session";
import { resolveCustomServerConnectionFromPrepared } from "./customHttp";
import {
  pushMobileThoughtTranslatorToServer,
  syncMobileThoughtTranslatorWithServer,
  type PersonalSyncThoughtTranslatorPatch,
} from "./personalSyncClient";
import {
  clearThoughtTranslationCache,
  setThoughtTranslatorApiKey,
  updateThoughtTranslatorConfig,
  useThoughtTranslationCacheSize,
  useThoughtTranslatorApiKey,
  useThoughtTranslatorConfig,
  useThoughtTranslatorServerHasApiKey,
  type ThoughtTranslatorMode,
  type ThoughtTranslatorView,
} from "./thoughtTranslator";

const MODE_OPTIONS: ReadonlyArray<{
  readonly value: ThoughtTranslatorMode;
  readonly label: string;
  readonly accessibilityLabel: string;
}> = [
  { value: "off", label: "关闭", accessibilityLabel: "关闭思考过程翻译" },
  { value: "machine", label: "免费机翻", accessibilityLabel: "免费机翻模式" },
  { value: "llm", label: "自定义模型", accessibilityLabel: "服务端自定义模型模式" },
];

const VIEW_OPTIONS: ReadonlyArray<{
  readonly value: ThoughtTranslatorView;
  readonly label: string;
  readonly accessibilityLabel: string;
}> = [
  { value: "immersive", label: "沉浸译文", accessibilityLabel: "沉浸译文显示方式" },
  { value: "bilingual", label: "双语对照", accessibilityLabel: "双语对照显示方式" },
];

function formatModeDetailLabel(mode: ThoughtTranslatorMode): string {
  if (mode === "llm") return "服务端自定义模型";
  if (mode === "machine") return "免费机翻";
  return "已关闭";
}

function formatModeStatusLabel(mode: ThoughtTranslatorMode, view: ThoughtTranslatorView): string {
  if (mode === "off") return "已关闭";
  const modeLabel = mode === "llm" ? "自定义模型" : "免费机翻";
  const viewLabel = view === "bilingual" ? "双语" : "沉浸";
  return `${modeLabel} · ${viewLabel}`;
}

function describeModeHint(mode: ThoughtTranslatorMode): string {
  if (mode === "off") {
    return "保持原始思考内容展示，不发起翻译请求。";
  }
  if (mode === "llm") {
    return "通过已连接电脑端转发到指定的 OpenAI 兼容或 Ollama 接口翻译。";
  }
  return "默认通过已连接电脑端使用免费机翻，无需配置密钥。";
}

function describeViewHint(view: ThoughtTranslatorView): string {
  if (view === "bilingual") {
    return "同时展示原始思考文本与中文译文，方便逐句对照。";
  }
  return "优先呈现中文译文，需要时可点右上角「看原文」临时展开。";
}

export interface ThoughtTranslatorSettingsCardProps {
  readonly title?: string | undefined;
}

export function ThoughtTranslatorSettingsCard(props: ThoughtTranslatorSettingsCardProps) {
  const config = useThoughtTranslatorConfig();
  const apiKey = useThoughtTranslatorApiKey();
  const serverHasApiKey = useThoughtTranslatorServerHasApiKey();
  const cacheSize = useThoughtTranslationCacheSize();
  const { environments } = useEnvironments();
  const hostEnvironments = environments.filter(
    (entry) => !isPhoneLocalEnvironmentId(entry.environmentId),
  );
  const syncEnvironment =
    hostEnvironments.find((entry) => {
      const machine = entry.serverConfig?.environment.platform.machine;
      return (machine === "mac-mini" || machine === "mac-studio") && entry.connection.phase === "connected";
    }) ??
    hostEnvironments.find((entry) => entry.connection.phase === "connected") ??
    hostEnvironments.find((entry) => {
      const machine = entry.serverConfig?.environment.platform.machine;
      return machine === "mac-mini" || machine === "mac-studio";
    }) ??
    hostEnvironments[0] ??
    null;
  const syncEnvironmentId = syncEnvironment?.environmentId ?? null;
  const preparedOption = usePreparedConnection(syncEnvironmentId);
  const syncConnectionKey = Option.match(preparedOption, {
    onNone: () => null,
    onSome: (prepared) =>
      `${prepared.httpBaseUrl}\0${
        prepared.httpAuthorization?._tag === "Dpop"
          ? prepared.httpAuthorization.accessToken
          : prepared.httpAuthorization?._tag === "Bearer"
            ? prepared.httpAuthorization.token
            : ""
      }`,
  });

  const [lastActiveMode, setLastActiveMode] = useState<"machine" | "llm">("machine");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [savingApiKey, setSavingApiKey] = useState(false);
  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pulls cross-device thought translator preferences from /api/custom/personal-sync when connected
  useEffect(() => {
    if (!syncEnvironmentId || !syncConnectionKey) return;
    const prepared = Option.getOrNull(
      appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(syncEnvironmentId)),
    );
    const connection = resolveCustomServerConnectionFromPrepared(prepared);
    if (!connection) return;
    const controller = new AbortController();
    void syncMobileThoughtTranslatorWithServer({
      connection,
      signal: controller.signal,
    });
    return () => {
      controller.abort();
    };
  }, [syncConnectionKey, syncEnvironmentId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears debounced personal-sync timer on unmount
  useEffect(() => {
    return () => {
      if (syncTimerRef.current !== null) {
        clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
    };
  }, []);

  const resolveSyncConnection = () => {
    if (!syncEnvironmentId) return null;
    const prepared = Option.getOrNull(
      appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(syncEnvironmentId)),
    );
    return resolveCustomServerConnectionFromPrepared(prepared);
  };

  const pushTranslatorPatch = (patch: PersonalSyncThoughtTranslatorPatch, debounceMs = 0) => {
    if (syncTimerRef.current !== null) {
      clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
    const run = () => {
      const connection = resolveSyncConnection();
      if (!connection) return;
      void pushMobileThoughtTranslatorToServer({ connection, patch });
    };
    if (debounceMs > 0) {
      syncTimerRef.current = setTimeout(() => {
        syncTimerRef.current = null;
        run();
      }, debounceMs);
      return;
    }
    run();
  };

  const isEnabled = config.mode !== "off";
  const statusLabel = formatModeStatusLabel(config.mode, config.view);
  const modeHint = describeModeHint(config.mode);
  const viewHint = describeViewHint(config.view);
  const cacheStatusText = cacheSize > 0 ? `当前已缓存 ${cacheSize} 条思考译文` : "当前暂无缓存译文";

  const handleToggleEnabled = (nextEnabled: boolean) => {
    setFeedback(null);
    if (nextEnabled) {
      const next = updateThoughtTranslatorConfig({ mode: lastActiveMode });
      pushTranslatorPatch({ mode: next.mode });
      return;
    }
    if (config.mode === "machine" || config.mode === "llm") {
      setLastActiveMode(config.mode);
    }
    updateThoughtTranslatorConfig({ mode: "off" });
    pushTranslatorPatch({ mode: "off" });
  };

  const handleSelectMode = (mode: ThoughtTranslatorMode) => {
    setFeedback(null);
    if (mode === "machine" || mode === "llm") {
      setLastActiveMode(mode);
    }
    updateThoughtTranslatorConfig({ mode });
    pushTranslatorPatch({ mode });
  };

  const handleSelectView = (view: ThoughtTranslatorView) => {
    setFeedback(null);
    updateThoughtTranslatorConfig({ view });
    pushTranslatorPatch({ view });
  };

  const handleChangeBaseUrl = (value: string) => {
    const next = updateThoughtTranslatorConfig({ baseUrl: value });
    pushTranslatorPatch({ baseUrl: next.baseUrl }, 400);
  };

  const handleChangeModel = (value: string) => {
    const next = updateThoughtTranslatorConfig({ model: value });
    pushTranslatorPatch({ model: next.model }, 400);
  };

  const handleSaveApiKeyToServer = async () => {
    const trimmed = apiKey.trim();
    if (trimmed.length === 0 || savingApiKey) return;
    const connection = resolveSyncConnection();
    if (!connection) {
      setFeedback("当前未连接到电脑端，密钥仅暂存在本机内存中。");
      return;
    }
    setSavingApiKey(true);
    const result = await pushMobileThoughtTranslatorToServer({
      connection,
      patch: { apiKey: trimmed },
    });
    setSavingApiKey(false);
    if (result.ok) {
      setThoughtTranslatorApiKey("");
      setFeedback("已加密同步到电脑端，本机不保留明文密钥。");
    } else {
      setFeedback("同步密钥失败，当前仍可在本次会话中使用内存密钥。");
    }
  };

  const handleClearServerApiKey = async () => {
    if (savingApiKey) return;
    const connection = resolveSyncConnection();
    if (!connection) return;
    setSavingApiKey(true);
    const result = await pushMobileThoughtTranslatorToServer({
      connection,
      patch: { clearApiKey: true },
    });
    setSavingApiKey(false);
    if (result.ok) {
      setFeedback("已清除电脑端保存的翻译 API 密钥。");
    }
  };

  const handleClearCache = () => {
    clearThoughtTranslationCache();
    setFeedback("已清除本地思考翻译缓存。");
  };

  return (
    <View className="gap-3">
      <ListSection
        title={props.title ?? "思考过程翻译"}
        titleIcon={<SymbolView name="globe" size={14} tintColorClassName="accent-icon-muted" />}
        trailing={
          <AppText textRole="micro" className="px-2 text-foreground-muted">
            {statusLabel}
          </AppText>
        }
        footer="展开 AI 英文思考块时自动翻译为中文，偏好设置自动保存在本机。翻译请求通过已连接的微光主机转发。"
      >
        <ListToggleRow
          label="启用思考过程翻译"
          description="将 AI 英文思考过程自动译为中文"
          value={isEnabled}
          onValueChange={handleToggleEnabled}
        />

        <View className="gap-2.5 border-t border-border-subtle px-4 py-3.5">
          <View className="flex-row items-center justify-between gap-2">
            <AppText textRole="caption" className="font-t3-medium text-foreground-muted">
              翻译模式
            </AppText>
            <AppText textRole="micro" className="text-foreground-muted">
              {formatModeDetailLabel(config.mode)}
            </AppText>
          </View>

          <View
            accessibilityRole="radiogroup"
            accessibilityLabel="思考过程翻译模式"
            className="flex-row items-center gap-1.5"
          >
            {MODE_OPTIONS.map((option) => {
              const selected = config.mode === option.value;
              return (
                <Pressable
                  key={option.value}
                  accessibilityRole="radio"
                  accessibilityLabel={option.accessibilityLabel}
                  accessibilityState={{ selected }}
                  onPress={() => handleSelectMode(option.value)}
                  className={cn(
                    "min-h-9 flex-1 items-center justify-center rounded-xl border px-2 active:opacity-70",
                    selected ? "border-primary bg-primary" : "border-border-subtle bg-subtle",
                  )}
                >
                  <AppText
                    textRole="caption"
                    numberOfLines={1}
                    className={
                      selected
                        ? "font-t3-semibold text-primary-foreground"
                        : "font-t3-medium text-foreground-muted"
                    }
                  >
                    {option.label}
                  </AppText>
                </Pressable>
              );
            })}
          </View>

          <AppText textRole="micro" className="text-foreground-muted">
            {modeHint}
          </AppText>
        </View>

        {config.mode === "llm" ? (
          <View className="gap-3 border-t border-border-subtle px-4 py-3.5">
            <View className="gap-1.5">
              <AppText textRole="caption" className="font-t3-medium text-foreground-muted">
                服务端模型接口地址
              </AppText>
              <AppTextInput
                accessibilityLabel="服务端自定义模型接口地址"
                value={config.baseUrl}
                onChangeText={handleChangeBaseUrl}
                placeholder="http://127.0.0.1:11434/v1"
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="off"
                keyboardType="url"
              />
            </View>

            <View className="gap-1.5">
              <AppText textRole="caption" className="font-t3-medium text-foreground-muted">
                模型名称
              </AppText>
              <AppTextInput
                accessibilityLabel="服务端自定义模型名称"
                value={config.model}
                onChangeText={handleChangeModel}
                placeholder="例如 qwen2.5:7b 或 gpt-4o-mini"
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="off"
              />
            </View>

            <View className="gap-1.5">
              <AppText textRole="caption" className="font-t3-medium text-foreground-muted">
                API 密钥（可选，加密托管在电脑端）
              </AppText>
              <AppTextInput
                accessibilityLabel="服务端自定义模型 API 密钥"
                value={apiKey}
                onChangeText={(value) => setThoughtTranslatorApiKey(value)}
                placeholder={
                  serverHasApiKey ? "电脑端已加密保存，留空即可使用" : "本地 Ollama 可留空"
                }
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="off"
                secureTextEntry
              />
              {syncConnectionKey && (apiKey.trim().length > 0 || serverHasApiKey) ? (
                <View className="flex-row items-center justify-end gap-2 pt-0.5">
                  {serverHasApiKey ? (
                    <Button
                      label="清除电脑端密钥"
                      tone="secondary"
                      size="compact"
                      disabled={savingApiKey}
                      onPress={() => void handleClearServerApiKey()}
                    />
                  ) : null}
                  {apiKey.trim().length > 0 ? (
                    <Button
                      label="加密同步到电脑端"
                      tone="primary"
                      size="compact"
                      loading={savingApiKey}
                      disabled={savingApiKey}
                      onPress={() => void handleSaveApiKeyToServer()}
                    />
                  ) : null}
                </View>
              ) : null}
            </View>
          </View>
        ) : null}

        <View className="gap-2.5 border-t border-border-subtle px-4 py-3.5">
          <View className="flex-row items-center justify-between gap-2">
            <AppText textRole="caption" className="font-t3-medium text-foreground-muted">
              显示方式
            </AppText>
            <AppText textRole="micro" className="text-foreground-muted">
              {config.view === "bilingual" ? "双语对照" : "沉浸译文"}
            </AppText>
          </View>

          <View
            accessibilityRole="radiogroup"
            accessibilityLabel="思考译文显示方式"
            className={cn("flex-row items-center gap-1.5", !isEnabled && "opacity-65")}
          >
            {VIEW_OPTIONS.map((option) => {
              const selected = config.view === option.value;
              return (
                <Pressable
                  key={option.value}
                  accessibilityRole="radio"
                  accessibilityLabel={option.accessibilityLabel}
                  accessibilityState={{ selected }}
                  onPress={() => handleSelectView(option.value)}
                  className={cn(
                    "min-h-9 flex-1 items-center justify-center rounded-xl border px-2 active:opacity-70",
                    selected ? "border-primary bg-primary" : "border-border-subtle bg-subtle",
                  )}
                >
                  <AppText
                    textRole="caption"
                    numberOfLines={1}
                    className={
                      selected
                        ? "font-t3-semibold text-primary-foreground"
                        : "font-t3-medium text-foreground-muted"
                    }
                  >
                    {option.label}
                  </AppText>
                </Pressable>
              );
            })}
          </View>

          <AppText textRole="micro" className="text-foreground-muted">
            {viewHint}
          </AppText>
        </View>

        <View className="gap-2.5 border-t border-border-subtle px-4 py-3.5">
          <View className="flex-row items-center justify-between gap-2">
            <AppText textRole="caption" className="font-t3-medium text-foreground-muted">
              翻译缓存
            </AppText>
            <AppText textRole="micro" className="tabular-nums text-foreground-muted">
              {cacheStatusText}
            </AppText>
          </View>

          <Button
            label="清除翻译缓存"
            icon="trash"
            tone="secondary"
            size="compact"
            fullWidth
            disabled={cacheSize === 0}
            onPress={handleClearCache}
          />
        </View>
      </ListSection>

      {feedback ? (
        <Notice
          message={feedback}
          tone="default"
          icon="checkmark.circle"
          onDismiss={() => setFeedback(null)}
        />
      ) : null}
    </View>
  );
}
