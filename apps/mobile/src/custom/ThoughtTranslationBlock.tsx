import type { EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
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
  | { readonly requestKey: string; readonly ok: false };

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
  const globalConfig = useThoughtTranslatorConfig();
  const preparedOption = usePreparedConnection(props.environmentId ?? null);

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

  const [retryCounter, setRetryCounter] = useState(0);
  const [peekOriginal, setPeekOriginal] = useState(false);
  const [settled, setSettled] = useState<SettledState | null>(null);

  const trimmedText = props.text.trim();
  const isStreaming = props.isStreaming === true;
  const alreadyChinese =
    retryCounter === 0 && isAlreadyTargetChinese(trimmedText, effectiveConfig.targetLang);
  const activeMode = effectiveConfig.mode !== "off" && trimmedText.length > 0 && !alreadyChinese;

  const cacheKey = activeMode
    ? buildThoughtTranslationCacheKey({
        config: effectiveConfig,
        text: trimmedText,
        kind: "thought",
        endpointPath: props.endpointPath,
      })
    : "";
  const requestKey = `${cacheKey}#${retryCounter}`;
  const cachedText =
    activeMode && retryCounter === 0 ? getCachedThoughtTranslation(cacheKey) : null;
  const shouldFetch =
    activeMode && resolvedConnection !== null && (!isStreaming || retryCounter > 0);
  const matchingSettled = settled?.requestKey === requestKey ? settled : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- requests translated thought text from the server endpoint with abort cleanup on unmount or input change
  useEffect(() => {
    if (!shouldFetch || cachedText !== null || matchingSettled !== null) {
      return;
    }

    const controller = new AbortController();
    let mounted = true;

    void requestThoughtTranslation({
      text: trimmedText,
      kind: "thought",
      isStreaming,
      forceRetry: retryCounter > 0,
      config: effectiveConfig,
      connection: resolvedConnection,
      endpointPath: props.endpointPath,
      signal: controller.signal,
      fetchImpl: props.fetchImpl,
    }).then((result) => {
      if (!mounted || controller.signal.aborted) return;
      if (result.ok) {
        setSettled({ requestKey, ok: true, text: result.translatedText });
      } else {
        setSettled({ requestKey, ok: false });
      }
    });

    return () => {
      mounted = false;
      controller.abort();
    };
  }, [
    cachedText,
    effectiveConfig,
    isStreaming,
    matchingSettled,
    props.endpointPath,
    props.fetchImpl,
    requestKey,
    resolvedConnection,
    retryCounter,
    shouldFetch,
    trimmedText,
  ]);

  const fallbackOriginal = props.originalNode ?? (
    <AppText selectable textRole="footnote" className="leading-relaxed text-foreground-secondary">
      {props.text}
    </AppText>
  );

  // 未开启、已是中文、无连接或网络/接口失败时静默降级回原文。
  if (!activeMode || resolvedConnection === null || matchingSettled?.ok === false) {
    return <>{fallbackOriginal}</>;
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
        ) : null}
      </View>
    );
  }

  const showOriginal = effectiveConfig.view === "bilingual" || peekOriginal;
  const sourcePaths = props.onPressSourcePath
    ? extractUniqueSourcePaths(`${trimmedText}\n${resolvedText}`)
    : [];

  return (
    <View className="gap-2">
      {showOriginal ? fallbackOriginal : null}

      <View className="gap-1.5 rounded-xl border border-border-subtle bg-subtle px-3 py-2">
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
              onPress={() => setRetryCounter((count) => count + 1)}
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
          <View className="mt-0.5 flex-row flex-wrap gap-1.5 border-t border-border-subtle pt-1.5">
            {sourcePaths.map((span) => (
              <Pressable
                key={span.raw}
                accessibilityRole="button"
                accessibilityLabel={`打开文件 ${span.raw}`}
                onPress={() => props.onPressSourcePath?.(span)}
                className="flex-row items-center gap-1 rounded-lg border border-border bg-card px-2 py-0.5 active:opacity-70"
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
