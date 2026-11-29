/* oxlint-disable t3code/no-untranslated-copy -- custom mobile thought translator settings card renders concise Chinese UI copy */
import { useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { ListSection } from "../components/ui/ListSection";
import { ListToggleRow } from "../components/ui/ListToggleRow";
import { Notice } from "../components/ui/Notice";
import { cn } from "../lib/cn";
import {
  clearThoughtTranslationCache,
  setThoughtTranslatorApiKey,
  updateThoughtTranslatorConfig,
  useThoughtTranslationCacheSize,
  useThoughtTranslatorApiKey,
  useThoughtTranslatorConfig,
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
  const cacheSize = useThoughtTranslationCacheSize();
  const [lastActiveMode, setLastActiveMode] = useState<"machine" | "llm">("machine");
  const [feedback, setFeedback] = useState<string | null>(null);

  const isEnabled = config.mode !== "off";
  const statusLabel = formatModeStatusLabel(config.mode, config.view);
  const modeHint = describeModeHint(config.mode);
  const viewHint = describeViewHint(config.view);
  const cacheStatusText = cacheSize > 0 ? `当前已缓存 ${cacheSize} 条思考译文` : "当前暂无缓存译文";

  const handleToggleEnabled = (nextEnabled: boolean) => {
    setFeedback(null);
    if (nextEnabled) {
      updateThoughtTranslatorConfig({ mode: lastActiveMode });
      return;
    }
    if (config.mode === "machine" || config.mode === "llm") {
      setLastActiveMode(config.mode);
    }
    updateThoughtTranslatorConfig({ mode: "off" });
  };

  const handleSelectMode = (mode: ThoughtTranslatorMode) => {
    setFeedback(null);
    if (mode === "machine" || mode === "llm") {
      setLastActiveMode(mode);
    }
    updateThoughtTranslatorConfig({ mode });
  };

  const handleSelectView = (view: ThoughtTranslatorView) => {
    setFeedback(null);
    updateThoughtTranslatorConfig({ view });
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
                onChangeText={(value) => updateThoughtTranslatorConfig({ baseUrl: value })}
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
                onChangeText={(value) => updateThoughtTranslatorConfig({ model: value })}
                placeholder="例如 qwen2.5:7b 或 gpt-4o-mini"
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="off"
              />
            </View>

            <View className="gap-1.5">
              <AppText textRole="caption" className="font-t3-medium text-foreground-muted">
                API 密钥（可选，仅存内存）
              </AppText>
              <AppTextInput
                accessibilityLabel="服务端自定义模型 API 密钥"
                value={apiKey}
                onChangeText={(value) => setThoughtTranslatorApiKey(value)}
                placeholder="本地 Ollama 可留空"
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="off"
                secureTextEntry
              />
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
