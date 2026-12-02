/* oxlint-disable t3code/no-untranslated-copy -- custom mobile thought translation block renders concise Chinese status and action copy */
import type { EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { useGT } from "gt-react-native";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { usePreparedConnection } from "../state/session";
import {
  resolveCustomServerConnectionFromPrepared,
  type CustomServerConnection,
} from "./customHttp";
import {
  buildThoughtTranslationCacheKey,
  extractUniqueSourcePaths,
  getCachedThoughtTranslation,
  isAlreadyTargetChinese,
  requestThoughtTranslation,
  useThoughtTranslatorConfig,
  type SourcePathSpan,
  type ThoughtTranslatorConfig,
  type ThoughtTranslatorMode,
  type ThoughtTranslatorView,
} from "./thoughtTranslator";

type SettledState =
  | { readonly requestKey: string; readonly ok: true; readonly text: string }
  | { readonly requestKey: string; readonly ok: false; readonly error: string };

const RAINY_WINDOW_TRANSLATION_SURFACE = {
  light: {
    cardBackground: "rgba(246, 242, 234, 0.72)",
    cardBorder: "rgba(120, 108, 92, 0.18)",
    dividerBorder: "rgba(120, 108, 92, 0.14)",
    chipBackground: "rgba(255, 252, 246, 0.76)",
    chipBorder: "rgba(120, 108, 92, 0.2)",
    errorBackground: "rgba(248, 236, 234, 0.74)",
    errorBorder: "rgba(185, 76, 68, 0.24)",
    retryButtonBackground: "rgba(255, 252, 246, 0.82)",
  },
  dark: {
    cardBackground: "rgba(15, 26, 44, 0.78)",
    cardBorder: "rgba(165, 205, 250, 0.16)",
    dividerBorder: "rgba(165, 205, 250, 0.12)",
    chipBackground: "rgba(24, 42, 70, 0.78)",
    chipBorder: "rgba(165, 205, 250, 0.22)",
    errorBackground: "rgba(44, 22, 30, 0.76)",
    errorBorder: "rgba(255, 133, 122, 0.28)",
    retryButtonBackground: "rgba(24, 42, 70, 0.84)",
  },
} as const;

function resolveRainyWindowSurface(isRainyWindow: boolean, themeAppearance: "light" | "dark") {
  if (!isRainyWindow) return null;
  return themeAppearance === "dark"
    ? RAINY_WINDOW_TRANSLATION_SURFACE.dark
    : RAINY_WINDOW_TRANSLATION_SURFACE.light;
}

function formatCompactErrorDetail(error: string): string {
  const cleaned = error.trim().replace(/\s+/gu, " ");
  if (cleaned.length === 0 || cleaned === "翻译失败") {
    return "";
  }
  return cleaned.length > 64 ? `${cleaned.slice(0, 63)}…` : cleaned;
}

export interface ThoughtTranslationBlockProps {
  /** 原始思考文本 */
  readonly text: string;
  /** 是否仍在流式输出；流式输出期间保持原文避免频繁闪烁 */
  readonly isStreaming?: boolean | undefined;
  readonly environmentId?: EnvironmentId | null | undefined;
  /** 可选显式服务端连接（传入后优先于 environmentId） */
  readonly connection?: CustomServerConnection | null | undefined;
  /** 是否启用翻译；未传时跟随全局思考翻译开关 */
  readonly enabled?: boolean | undefined;
  /** 翻译模式覆盖（machine / llm / off） */
  readonly mode?: ThoughtTranslatorMode | undefined;
  /** 展示方式覆盖（immersive 简洁中文 / bilingual 双语对照） */
  readonly view?: ThoughtTranslatorView | undefined;
  /** 目标语言，默认 zh-CN */
  readonly targetLang?: string | undefined;
  /** 可选自定义原文渲染节点（例如现有 Markdown 思考块）；失败降级或查看原文时直接展示 */
  readonly originalNode?: ReactNode | undefined;
  /** 点击译文中识别出的源码路径（如 src/app.ts:42）时的回调 */
  readonly onPressSourcePath?:
    | ((span: Extract<SourcePathSpan, { readonly kind: "path" }>) => void)
    | undefined;
  /** 可选自定义接口路径，默认 `/api/custom/translate` */
  readonly endpointPath?: string | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}

export function ThoughtTranslationBlock(props: ThoughtTranslationBlockProps) {
  const gt = useGT();
  const globalConfig = useThoughtTranslatorConfig();
  const { themeId, themeAppearance } = useAppearancePreferences();
  const environmentId = props.environmentId ?? null;
  const preparedOption = usePreparedConnection(environmentId);

  const isRainyWindow = themeId === "rainy-window";
  const rainySurface = resolveRainyWindowSurface(isRainyWindow, themeAppearance);

  const resolvedConnection = useMemo<CustomServerConnection | null>(() => {
    if (props.connection !== undefined) return props.connection;
    const prepared = Option.getOrNull(preparedOption);
    return resolveCustomServerConnectionFromPrepared(prepared);
  }, [preparedOption, props.connection]);

  const effectiveConfig = useMemo<ThoughtTranslatorConfig>(
    () => ({
      ...globalConfig,
      mode:
        props.enabled === false
          ? "off"
          : (props.mode ??
            (props.enabled === true && globalConfig.mode === "off"
              ? "machine"
              : globalConfig.mode)),
      view: props.view ?? globalConfig.view,
      targetLang: props.targetLang ?? globalConfig.targetLang,
    }),
    [globalConfig, props.enabled, props.mode, props.targetLang, props.view],
  );

  const [manual, setManual] = useState<{
    readonly scopeKey: string;
    readonly text: string;
    readonly isStreaming: boolean;
  } | null>(null);
  const [peekOriginal, setPeekOriginal] = useState(false);
  const [settled, setSettled] = useState<SettledState | null>(null);

  const trimmedText = props.text.trim();
  const isStreaming = props.isStreaming === true;
  const keyInput = {
    config: effectiveConfig,
    kind: "thought" as const,
    endpointPath: props.endpointPath,
    environmentId,
  };
  const scopeKey = resolvedConnection
    ? buildThoughtTranslationCacheKey({ ...keyInput, connection: resolvedConnection, text: "" })
    : "";
  const manualRequest =
    manual?.scopeKey === scopeKey &&
    manual.isStreaming === isStreaming &&
    (isStreaming || manual.text === trimmedText)
      ? manual
      : null;
  const requestText = manualRequest?.text ?? trimmedText;
  const alreadyChinese =
    manualRequest === null && isAlreadyTargetChinese(trimmedText, effectiveConfig.targetLang);
  const activeMode = effectiveConfig.mode !== "off" && trimmedText.length > 0 && !alreadyChinese;

  const cacheKey =
    activeMode && resolvedConnection
      ? buildThoughtTranslationCacheKey({
          ...keyInput,
          connection: resolvedConnection,
          text: requestText,
        })
      : "";
  const requestKey = isStreaming ? `snapshot:${cacheKey}` : cacheKey;
  const cachedText =
    activeMode && !isStreaming && manualRequest === null
      ? getCachedThoughtTranslation(cacheKey)
      : null;
  const shouldFetch =
    activeMode && resolvedConnection !== null && (!isStreaming || manualRequest !== null);
  const matchingSettled = settled?.requestKey === requestKey ? settled : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- requests translated thought text from the server endpoint with abort cleanup on unmount or input change
  useEffect(() => {
    if (!shouldFetch || cachedText !== null || matchingSettled !== null) {
      return;
    }

    const controller = new AbortController();
    let mounted = true;

    void requestThoughtTranslation({
      text: requestText,
      kind: "thought",
      isStreaming,
      forceRetry: manualRequest !== null,
      config: effectiveConfig,
      connection: resolvedConnection,
      environmentId,
      endpointPath: props.endpointPath,
      signal: controller.signal,
      fetchImpl: props.fetchImpl,
    }).then((result) => {
      if (!mounted || controller.signal.aborted) return;
      if (result.ok) {
        setSettled({ requestKey, ok: true, text: result.translatedText });
      } else if (!result.skipped) {
        setSettled({ requestKey, ok: false, error: result.error });
      }
    });

    return () => {
      mounted = false;
      controller.abort();
    };
  }, [
    cachedText,
    effectiveConfig,
    environmentId,
    isStreaming,
    manualRequest,
    matchingSettled,
    props.endpointPath,
    props.fetchImpl,
    requestKey,
    requestText,
    resolvedConnection,
    shouldFetch,
  ]);

  const handleRetry = () => {
    setSettled(null);
    setManual({ scopeKey, text: trimmedText, isStreaming });
  };

  const fallbackOriginal = props.originalNode ?? (
    <AppText selectable textRole="footnote" className="leading-relaxed text-foreground-secondary">
      {props.text}
    </AppText>
  );

  // 未开启、已是中文或当前未连接服务端时直接展示原文。
  if (!activeMode || resolvedConnection === null) {
    return <>{fallbackOriginal}</>;
  }

  const resolvedError = matchingSettled?.ok === false ? matchingSettled.error : null;
  if (resolvedError !== null) {
    const compactDetail = formatCompactErrorDetail(resolvedError);
    const errorCardClassName = rainySurface
      ? "flex-row items-center justify-between gap-2 rounded-xl px-3 py-2"
      : "flex-row items-center justify-between gap-2 rounded-xl border border-border-subtle bg-subtle px-3 py-2";
    const errorCardStyle = rainySurface
      ? {
          backgroundColor: rainySurface.errorBackground,
          borderColor: rainySurface.errorBorder,
          borderWidth: StyleSheet.hairlineWidth,
        }
      : undefined;
    const retryButtonClassName = rainySurface
      ? "flex-row items-center gap-1 rounded-lg px-2 py-1 active:opacity-70"
      : "flex-row items-center gap-1 rounded-lg border border-border bg-card px-2 py-1 active:opacity-70";
    const retryButtonStyle = rainySurface
      ? {
          backgroundColor: rainySurface.retryButtonBackground,
          borderColor: rainySurface.chipBorder,
          borderWidth: StyleSheet.hairlineWidth,
        }
      : undefined;

    return (
      <View className="gap-1.5">
        {fallbackOriginal}
        <View className={errorCardClassName} style={errorCardStyle}>
          <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
            <SymbolView
              name="exclamationmark.triangle"
              size={12}
              tintColorClassName="accent-danger-foreground"
            />
            <View className="min-w-0 flex-1">
              <AppText textRole="micro" className="font-t3-medium text-danger-foreground">
                翻译失败
              </AppText>
              {compactDetail.length > 0 ? (
                <AppText textRole="micro" numberOfLines={1} className="text-foreground-muted">
                  {compactDetail}
                </AppText>
              ) : null}
            </View>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="重试翻译"
            onPress={handleRetry}
            hitSlop={8}
            className={retryButtonClassName}
            style={retryButtonStyle}
          >
            <SymbolView name="arrow.clockwise" size={11} tintColorClassName="accent-primary" />
            <AppText textRole="micro" className="font-t3-medium text-primary-text">
              重试
            </AppText>
          </Pressable>
        </View>
      </View>
    );
  }

  const resolvedText = cachedText ?? (matchingSettled?.ok === true ? matchingSettled.text : null);
  const isLoading = shouldFetch && resolvedText === null;

  if (resolvedText === null) {
    return (
      <View className="gap-1.5">
        {fallbackOriginal}
        {isLoading ? (
          <View className="flex-row items-center gap-1.5">
            <SymbolView name="globe" size={12} tintColorClassName="accent-icon-muted" />
            <AppText textRole="micro" className="text-foreground-muted">
              正在翻译思考过程…
            </AppText>
          </View>
        ) : isStreaming ? (
          <Pressable
            accessibilityRole="button"
            onPress={handleRetry}
            hitSlop={8}
            className="self-start rounded-md px-2 py-1 active:opacity-70"
          >
            <AppText textRole="micro" className="font-t3-medium text-primary-text">
              {gt("Translate now")}
            </AppText>
          </Pressable>
        ) : null}
      </View>
    );
  }

  const showOriginal = effectiveConfig.view === "bilingual" || peekOriginal;
  const sourcePaths = props.onPressSourcePath
    ? extractUniqueSourcePaths(`${requestText}\n${resolvedText}`)
    : [];

  const translationCardClassName = rainySurface
    ? "gap-1.5 rounded-xl px-3 py-2"
    : "gap-1.5 rounded-xl border border-border-subtle bg-subtle px-3 py-2";
  const translationCardStyle = rainySurface
    ? {
        backgroundColor: rainySurface.cardBackground,
        borderColor: rainySurface.cardBorder,
        borderWidth: StyleSheet.hairlineWidth,
      }
    : undefined;
  const sourcePathsRowClassName = rainySurface
    ? "mt-0.5 flex-row flex-wrap gap-1.5 pt-1.5"
    : "mt-0.5 flex-row flex-wrap gap-1.5 border-t border-border-subtle pt-1.5";
  const sourcePathsRowStyle = rainySurface
    ? {
        borderTopColor: rainySurface.dividerBorder,
        borderTopWidth: StyleSheet.hairlineWidth,
      }
    : undefined;
  const sourceChipClassName = rainySurface
    ? "flex-row items-center gap-1 rounded-lg px-2 py-0.5 active:opacity-70"
    : "flex-row items-center gap-1 rounded-lg border border-border bg-card px-2 py-0.5 active:opacity-70";
  const sourceChipStyle = rainySurface
    ? {
        backgroundColor: rainySurface.chipBackground,
        borderColor: rainySurface.chipBorder,
        borderWidth: StyleSheet.hairlineWidth,
      }
    : undefined;

  return (
    <View className="gap-2">
      {showOriginal ? fallbackOriginal : null}

      <View className={translationCardClassName} style={translationCardStyle}>
        <View className="flex-row items-center justify-between gap-2">
          <View className="flex-row items-center gap-1.5">
            <SymbolView name="globe" size={12} tintColorClassName="accent-primary" />
            <AppText textRole="micro" className="font-t3-medium text-foreground-muted">
              思考译文
            </AppText>
          </View>

          <View className="flex-row items-center gap-2">
            {effectiveConfig.view === "immersive" ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={peekOriginal ? "隐藏原文" : "查看原文"}
                onPress={() => setPeekOriginal((prev) => !prev)}
                hitSlop={8}
                className="rounded-md px-1.5 py-0.5 active:opacity-65"
              >
                <AppText textRole="micro" className="font-t3-medium text-foreground-muted">
                  {peekOriginal ? "收起原文" : "看原文"}
                </AppText>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="重新翻译"
              onPress={handleRetry}
              hitSlop={8}
              className="rounded-md p-0.5 active:opacity-65"
            >
              <SymbolView name="arrow.clockwise" size={12} tintColorClassName="accent-icon-muted" />
            </Pressable>
          </View>
        </View>

        <AppText selectable textRole="footnote" className="leading-relaxed text-foreground">
          {resolvedText}
        </AppText>

        {sourcePaths.length > 0 && props.onPressSourcePath ? (
          <View className={sourcePathsRowClassName} style={sourcePathsRowStyle}>
            {sourcePaths.map((span) => (
              <Pressable
                key={span.raw}
                accessibilityRole="button"
                accessibilityLabel={`打开文件 ${span.raw}`}
                onPress={() => props.onPressSourcePath?.(span)}
                className={sourceChipClassName}
                style={sourceChipStyle}
              >
                <SymbolView name="doc.text" size={11} tintColorClassName="accent-primary" />
                <AppText textRole="micro" className="font-mono text-primary-text">
                  {span.raw}
                </AppText>
              </Pressable>
            ))}
          </View>
        ) : null}
      </View>
    </View>
  );
}
