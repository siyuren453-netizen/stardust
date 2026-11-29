import type { ScopedThreadRef } from "@t3tools/contracts";
import { FileCode2Icon, LanguagesIcon, RotateCcwIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import { Button } from "../components/ui/button";
import { cn } from "../lib/utils";
import { useRightPanelStore } from "../rightPanelStore";
import { useVialTranslateText, vialTranslateText } from "./i18n/vialTranslateText";
import {
  buildThoughtTranslationCacheKey,
  extractUniqueSourcePaths,
  getCachedThoughtTranslation,
  normalizeThoughtTitleSource,
  parseSourcePathSpans,
  requestThoughtTranslation,
  shouldTranslateThoughtTitle,
  updateThoughtTranslatorConfig,
  useThoughtTranslatorConfig,
  type SourcePathSpan,
} from "./thoughtTranslator";

type SettledTranslation =
  | { readonly requestKey: string; readonly ok: true; readonly text: string }
  | { readonly requestKey: string; readonly ok: false; readonly error: string };

interface KeyedSourceSpan {
  readonly key: string;
  readonly span: SourcePathSpan;
}

function buildKeyedSourceSpans(text: string): readonly KeyedSourceSpan[] {
  const spans = parseSourcePathSpans(text);
  const keyed: KeyedSourceSpan[] = [];
  let offset = 0;
  for (const span of spans) {
    const length = span.kind === "text" ? span.text.length : span.raw.length;
    keyed.push({ key: `${span.kind}:${offset}:${length}`, span });
    offset += length;
  }
  return keyed;
}

function openSourcePathInRightPanel(
  threadRef: ScopedThreadRef | null,
  span: Extract<SourcePathSpan, { readonly kind: "path" }>,
): void {
  if (!threadRef) return;
  const cleanedPath = span.path.replace(/^\.\//, "");
  useRightPanelStore.getState().openFile(threadRef, cleanedPath, span.line ?? undefined);
}

function LinkedSourceText({
  text,
  threadRef,
}: {
  readonly text: string;
  readonly threadRef: ScopedThreadRef | null;
}) {
  const { t } = useVialTranslateText();
  const spans = buildKeyedSourceSpans(text);
  return (
    <div className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
      {spans.map(({ key, span }) =>
        span.kind === "text" ? (
          <span key={key}>{span.text}</span>
        ) : (
          <button
            key={key}
            type="button"
            disabled={!threadRef}
            aria-label={t("Open {path} in panel", { path: span.raw })}
            onClick={(event) => {
              event.stopPropagation();
              openSourcePathInRightPanel(threadRef, span);
            }}
            className={cn(
              "mx-0.5 inline-flex items-center gap-1 rounded border border-border/70 bg-muted/50 px-1.5 py-0.5 align-baseline font-mono text-2xs text-primary transition-colors",
              threadRef
                ? "cursor-pointer hover:border-primary/50 hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-ring"
                : "cursor-default opacity-80",
            )}
          >
            <FileCode2Icon className="size-3 shrink-0" aria-hidden="true" />
            <span>{span.raw}</span>
          </button>
        ),
      )}
    </div>
  );
}

export function ThoughtTranslationBlock({
  text,
  isStreaming,
  threadRef,
  originalNode,
}: {
  readonly text: string;
  readonly isStreaming: boolean;
  readonly threadRef: ScopedThreadRef | null;
  readonly originalNode: ReactNode;
}) {
  const { t } = useVialTranslateText();
  const config = useThoughtTranslatorConfig();
  const [retryCounter, setRetryCounter] = useState(0);
  const [peekOriginal, setPeekOriginal] = useState(false);
  const [settled, setSettled] = useState<SettledTranslation | null>(null);

  const trimmedText = text.trim();
  const activeMode = config.mode !== "off" && trimmedText.length > 0;
  const cacheKey = activeMode
    ? buildThoughtTranslationCacheKey({ config, text: trimmedText, kind: "thought" })
    : "";
  const requestKey = `${cacheKey}#${retryCounter}`;
  const cachedText =
    activeMode && retryCounter === 0 ? getCachedThoughtTranslation(cacheKey) : null;
  const shouldFetch = activeMode && (!isStreaming || retryCounter > 0);
  const matchingSettled = settled?.requestKey === requestKey ? settled : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to an async translation request for the active expanded thought block
  useEffect(() => {
    if (!shouldFetch || cachedText !== null || matchingSettled !== null) {
      return;
    }

    const controller = new AbortController();
    let active = true;

    void requestThoughtTranslation({
      text: trimmedText,
      kind: "thought",
      isStreaming,
      forceRetry: retryCounter > 0,
      config,
      environmentId: threadRef?.environmentId ?? null,
      signal: controller.signal,
    })
      .then((result) => {
        if (!active || controller.signal.aborted) return;
        if (result.ok) {
          setSettled({ requestKey, ok: true, text: result.translatedText });
        } else if (!result.skipped) {
          setSettled({ requestKey, ok: false, error: result.error });
        }
      })
      .catch((error: unknown) => {
        if (!active || controller.signal.aborted) return;
        if (error instanceof Error && error.name === "AbortError") return;
        setSettled({
          requestKey,
          ok: false,
          error: error instanceof Error ? error.message : vialTranslateText("Translation failed"),
        });
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [
    cachedText,
    config,
    isStreaming,
    matchingSettled,
    requestKey,
    retryCounter,
    shouldFetch,
    threadRef?.environmentId,
    trimmedText,
  ]);

  if (!activeMode) {
    return <>{originalNode}</>;
  }

  const resolvedText = cachedText ?? (matchingSettled?.ok === true ? matchingSettled.text : null);
  const resolvedError = matchingSettled?.ok === false ? matchingSettled.error : null;
  const isLoading = shouldFetch && resolvedText === null && resolvedError === null;

  const originalPaths = extractUniqueSourcePaths(trimmedText);
  const translatedPaths =
    resolvedText !== null
      ? new Set(extractUniqueSourcePaths(resolvedText).map((item) => item.raw))
      : null;
  const extraOriginalPaths =
    translatedPaths === null ? [] : originalPaths.filter((span) => !translatedPaths.has(span.raw));

  const showOriginal = config.view === "bilingual" || peekOriginal || resolvedText === null;

  return (
    <div className="space-y-2" onClick={(event) => event.stopPropagation()}>
      {showOriginal ? originalNode : null}

      <div className="rounded-lg border border-border/70 bg-muted/25 px-3 py-2">
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-2xs font-medium text-muted-foreground">
            <LanguagesIcon className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
            <span>{t("Translated thought")}</span>
          </span>
          <div className="flex items-center gap-1">
            {config.view === "immersive" && resolvedText !== null ? (
              <Button
                size="micro"
                variant="ghost-muted"
                onClick={() => setPeekOriginal((prev) => !prev)}
              >
                {peekOriginal ? t("Hide original") : t("Original thought")}
              </Button>
            ) : null}
            <Button
              size="micro"
              variant="ghost-muted"
              onClick={() =>
                updateThoughtTranslatorConfig({
                  view: config.view === "bilingual" ? "immersive" : "bilingual",
                })
              }
            >
              {config.view === "bilingual" ? t("Immersive view") : t("Bilingual view")}
            </Button>
            <Button
              size="icon-micro"
              variant="ghost-muted"
              aria-label={t("Retranslate block")}
              disabled={isLoading}
              onClick={() => setRetryCounter((count) => count + 1)}
            >
              <RotateCcwIcon aria-hidden="true" />
            </Button>
          </div>
        </div>

        {isStreaming && !shouldFetch ? (
          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>{t("Waiting for thought to finish...")}</span>
            <Button
              size="micro"
              variant="outline"
              onClick={() => setRetryCounter((count) => count + 1)}
            >
              {t("Translate now")}
            </Button>
          </div>
        ) : isLoading ? (
          <p className="text-xs text-muted-foreground">{t("Translating thought...")}</p>
        ) : resolvedError !== null ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-destructive">
              {t("Translation failed")}: {resolvedError}
            </span>
            <Button
              size="micro"
              variant="outline"
              onClick={() => setRetryCounter((count) => count + 1)}
            >
              {t("Retry translation")}
            </Button>
          </div>
        ) : resolvedText !== null ? (
          <div className="space-y-2">
            <LinkedSourceText text={resolvedText} threadRef={threadRef} />
            {extraOriginalPaths.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1 border-t border-border/50 pt-1.5">
                <span className="text-3xs text-muted-foreground">{t("Referenced files")}:</span>
                {extraOriginalPaths.map((span) => (
                  <button
                    key={span.raw}
                    type="button"
                    disabled={!threadRef}
                    aria-label={t("Open {path} in panel", { path: span.raw })}
                    onClick={() => openSourcePathInRightPanel(threadRef, span)}
                    className={cn(
                      "inline-flex items-center gap-1 rounded border border-border/70 bg-background/70 px-1.5 py-0.5 font-mono text-2xs text-primary transition-colors",
                      threadRef
                        ? "cursor-pointer hover:border-primary/50 hover:bg-primary/10"
                        : "cursor-default opacity-80",
                    )}
                  >
                    <FileCode2Icon className="size-3 shrink-0" aria-hidden="true" />
                    <span>{span.raw}</span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function ThoughtTitlePreview({
  sourceText,
  isStreaming = false,
  environmentId,
  fallbackNode,
}: {
  readonly sourceText: string;
  readonly isStreaming?: boolean | undefined;
  readonly environmentId: ScopedThreadRef["environmentId"] | null;
  readonly fallbackNode: ReactNode;
}) {
  const config = useThoughtTranslatorConfig();
  const [resolved, setResolved] = useState<{
    readonly cacheKey: string;
    readonly text: string;
  } | null>(null);

  const titleText = isStreaming ? "" : normalizeThoughtTitleSource(sourceText);
  const enabled = shouldTranslateThoughtTitle({
    config,
    sourceText: titleText,
    isStreaming,
  });
  const cacheKey = enabled
    ? buildThoughtTranslationCacheKey({ config, text: titleText, kind: "title" })
    : "";
  const cachedTitle = enabled ? getCachedThoughtTranslation(cacheKey) : null;
  const translated = cachedTitle ?? (resolved?.cacheKey === cacheKey ? resolved.text : null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches Chinese summary title asynchronously when title translation is enabled
  useEffect(() => {
    if (!enabled || translated !== null) return;

    const controller = new AbortController();
    let active = true;
    void requestThoughtTranslation({
      text: titleText,
      kind: "title",
      isStreaming,
      config,
      environmentId,
      signal: controller.signal,
    })
      .then((result) => {
        if (!active || controller.signal.aborted) return;
        if (result.ok) {
          setResolved({ cacheKey, text: result.translatedText });
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
      controller.abort();
    };
  }, [cacheKey, config, enabled, environmentId, isStreaming, titleText, translated]);

  if (!enabled || !translated) {
    return <>{fallbackNode}</>;
  }
  return <span className="truncate">{translated}</span>;
}
