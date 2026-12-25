import { useGT } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CopyIcon,
  PlayIcon,
  WrapTextIcon,
} from "lucide-react";
import { toHtml } from "hast-util-to-html";
import React, { use, useEffect, useState, type ReactNode } from "react";

import { useErgonomicsText } from "../../custom/i18n/ergonomicsText";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useClientSettings } from "../../hooks/useSettings";
import type { DiffThemeName } from "../../lib/diffRendering";
import {
  createIncrementalHighlightedDocument,
  highlightCodeToHast,
} from "../../lib/incrementalHighlighting";
import { registerIdleMemoryShrinkCallback } from "../../lib/idleMemoryShrinker";
import { LRUCache } from "../../lib/lruCache";
import { getSyntaxHighlighterPromise } from "../../lib/syntaxHighlighting";
import { cn } from "../../lib/utils";
import {
  hasSpecificPierreIconForFileName,
  syntheticFileNameForLanguageId,
} from "../../pierre-icons";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { HighlightedCodeLines } from "./HighlightedCodeLines";
import {
  createHighlightCacheKey,
  estimateHighlightedSize,
  extractFenceLanguage,
} from "./MarkdownCodeBlock.logic";
import { reportMarkdownActionFailure } from "./markdownActionFailure";
import { PierreEntryIcon } from "./PierreEntryIcon";

const MAX_HIGHLIGHT_CACHE_ENTRIES = 160;
const MAX_HIGHLIGHT_CACHE_MEMORY_BYTES = 12 * 1024 * 1024;
const LONG_CODE_BLOCK_COLLAPSE_THRESHOLD = 48;
const COLLAPSED_CODE_BLOCK_PREVIEW_LINES = 12;
const MAX_COLLAPSED_STATE_ENTRIES = 200;

const manualCollapsedBlocks = new Map<string, true>();

function countCodeLines(code: string): number {
  let end = code.length;
  if (end === 0) return 0;
  if (code.charCodeAt(end - 1) === 10) {
    end -= 1;
    if (end > 0 && code.charCodeAt(end - 1) === 13) {
      end -= 1;
    }
  } else if (code.charCodeAt(end - 1) === 13) {
    end -= 1;
  }
  if (end === 0) return 1;

  let lines = 1;
  for (let index = 0; index < end; index += 1) {
    const ch = code.charCodeAt(index);
    if (ch === 10) {
      lines += 1;
    } else if (ch === 13) {
      lines += 1;
      if (index + 1 < end && code.charCodeAt(index + 1) === 10) {
        index += 1;
      }
    }
  }
  return lines;
}

function hashCodeSnippet(code: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  const len = code.length;
  const step = len > 4096 ? Math.floor(len / 2048) : 1;
  for (let index = 0; index < len; index += step) {
    const ch = code.charCodeAt(index);
    h1 = Math.imul(h1 ^ ch, 0x01000193);
    h2 = Math.imul(h2 ^ (ch + index), 0x85ebca6b);
  }
  const tailStart = Math.max(0, len - 64);
  for (let index = tailStart; index < len; index += 1) {
    const ch = code.charCodeAt(index);
    h1 = Math.imul(h1 ^ ch, 0x01000193);
    h2 = Math.imul(h2 ^ (ch + index), 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(36)}:${(h2 >>> 0).toString(36)}`;
}

function createCollapseMemoryKey(
  language: string,
  fenceTitle: string | null,
  code: string,
  lineCount: number,
): string {
  return `${language}|${fenceTitle ?? ""}|${lineCount}|${code.length}|${hashCodeSnippet(code)}`;
}

function writeManualCollapsedState(key: string, collapsed: boolean): void {
  manualCollapsedBlocks.delete(key);
  if (!collapsed) return;
  if (manualCollapsedBlocks.size >= MAX_COLLAPSED_STATE_ENTRIES) {
    const oldestKey = manualCollapsedBlocks.keys().next().value;
    if (oldestKey !== undefined) {
      manualCollapsedBlocks.delete(oldestKey);
    }
  }
  manualCollapsedBlocks.set(key, true);
}

const highlightedCodeCache = new LRUCache<string>(
  MAX_HIGHLIGHT_CACHE_ENTRIES,
  MAX_HIGHLIGHT_CACHE_MEMORY_BYTES,
);

function trimHighlightedCodeCache(): void {
  highlightedCodeCache.clear();
}

registerIdleMemoryShrinkCallback(trimHighlightedCodeCache);

const THREAD_FIND_IGNORE_PROPS = {
  "data-thread-find-ignore": "",
} as React.HTMLAttributes<HTMLDivElement>;

export function MarkdownCodeBlockFrame({
  as: Wrapper = "div",
  language,
  fenceTitle,
  theme,
  wrapped = true,
  title,
  actions,
  headerProps,
  children,
}: {
  as?: React.ElementType;
  language: string;
  fenceTitle: string | null;
  theme: "light" | "dark";
  wrapped?: boolean;
  title?: React.ReactNode;
  actions?: React.ReactNode;
  headerProps?: React.HTMLAttributes<HTMLDivElement>;
  children: React.ReactNode;
}) {
  return (
    <Wrapper
      dir="ltr"
      className="chat-markdown-codeblock my-[0.65rem] text-start overflow-x-clip rounded-lg border border-border/70 bg-secondary leading-snug dark:border-transparent dark:bg-input/32"
      data-language={language}
      data-wrap={wrapped ? "true" : "false"}
    >
      <div
        {...headerProps}
        className={cn(
          "chat-markdown-codeblock-header sticky top-0 z-10 flex items-center justify-between gap-2 rounded-t-lg border-b border-border/45 bg-secondary py-1.5 pr-1.5 pl-3 select-none",
          headerProps?.className,
        )}
      >
        {title ?? (
          <span className="inline-flex min-w-0 items-center gap-1.5 font-mono text-2xs">
            <MarkdownCodeBlockTitleContent
              fenceTitle={fenceTitle}
              language={language}
              theme={theme}
            />
          </span>
        )}
        {actions}
      </div>
      {children}
    </Wrapper>
  );
}

function MarkdownCodeBlockTitleContent({
  fenceTitle,
  language,
  theme,
}: {
  fenceTitle: string | null;
  language: string;
  theme: "light" | "dark";
}) {
  const gt = useGT();
  if (fenceTitle) {
    return (
      <>
        <PierreEntryIcon pathValue={fenceTitle} kind="file" theme={theme} className="size-3.5" />
        <span className="truncate">{fenceTitle}</span>
      </>
    );
  }

  const fileName = syntheticFileNameForLanguageId(language);
  if (!hasSpecificPierreIconForFileName(fileName)) {
    return <span className="truncate">{language}</span>;
  }
  return (
    <SharedTooltipTrigger
      label={language}
      render={
        <span
          className="inline-flex shrink-0 rounded-sm"
          aria-label={gt("Language: {language}", { language })}
        />
      }
    >
      <PierreEntryIcon pathValue={fileName} kind="file" theme={theme} className="size-3.5" />
    </SharedTooltipTrigger>
  );
}

export function MarkdownCodeBlock({
  code,
  language,
  fenceTitle,
  theme,
  onRunShellCommand,
  isStreaming,
  viewToggle,
  canWrap = true,
  diagram = false,
  children,
}: {
  code: string;
  language: string;
  fenceTitle: string | null;
  theme: "light" | "dark";
  onRunShellCommand?: ((command: string) => void) | undefined;
  isStreaming: boolean;
  viewToggle?: ReactNode;
  canWrap?: boolean;
  diagram?: boolean;
  children: ReactNode;
}) {
  const gt = useGT();
  const { t: ergonomicsT } = useErgonomicsText();
  const { copyToClipboard, isCopied: copied } = useCopyToClipboard({
    timeout: 1200,
    onError: (cause) =>
      reportMarkdownActionFailure(
        {
          operation: "copy-code-block",
          language,
          ...(fenceTitle ? { fenceTitle } : {}),
        },
        cause,
      ),
  });
  const defaultWrapped = useClientSettings((settings) => settings.wordWrap);
  const [wrapOverride, setWrapOverride] = useState<boolean | null>(null);
  const wrapped = wrapOverride ?? defaultWrapped;
  const lineCount = countCodeLines(code);
  const canManualCollapse = !diagram && lineCount >= LONG_CODE_BLOCK_COLLAPSE_THRESHOLD;
  const collapseMemoryKey = canManualCollapse
    ? createCollapseMemoryKey(language, fenceTitle, code, lineCount)
    : null;
  const [collapseState, setCollapseState] = useState<{
    readonly key: string | null;
    readonly collapsed: boolean;
  }>(() => ({
    key: collapseMemoryKey,
    collapsed: collapseMemoryKey !== null ? manualCollapsedBlocks.has(collapseMemoryKey) : false,
  }));
  const manualCollapsed =
    collapseState.key === collapseMemoryKey
      ? collapseState.collapsed
      : collapseMemoryKey !== null
        ? manualCollapsedBlocks.has(collapseMemoryKey)
        : false;
  const isCollapsed = canManualCollapse && manualCollapsed;
  const remainingLines = Math.max(0, lineCount - COLLAPSED_CODE_BLOCK_PREVIEW_LINES);
  const handleToggleManualCollapse = () => {
    if (collapseMemoryKey === null) return;
    const nextCollapsed = !manualCollapsed;
    writeManualCollapsedState(collapseMemoryKey, nextCollapsed);
    setCollapseState({ key: collapseMemoryKey, collapsed: nextCollapsed });
  };
  const handleExpandManualCollapse = () => {
    if (collapseMemoryKey === null) return;
    writeManualCollapsedState(collapseMemoryKey, false);
    setCollapseState({ key: collapseMemoryKey, collapsed: false });
  };
  const collapseButtonLabel = isCollapsed
    ? ergonomicsT("Expand all {count} lines", { count: lineCount })
    : ergonomicsT("Collapse · {count} lines", { count: lineCount });
  const collapseTooltipLabel = isCollapsed
    ? ergonomicsT("Expand full code block")
    : ergonomicsT("Collapse long code block");
  const wrapLabel = wrapped ? gt("Disable line wrap") : gt("Wrap lines");
  const copyLabel = copied ? gt("Copied") : gt("Copy code");
  const command = code.trim();
  const canRun =
    onRunShellCommand !== undefined &&
    !isStreaming &&
    /^(?:sh|bash|zsh|fish|shell|powershell|pwsh)$/.test(language) &&
    code.endsWith("\n") &&
    command.length > 0 &&
    !command.endsWith("\\") &&
    // Control and invisible format characters (bidi overrides, zero-width) can
    // make the rendered command differ from what the terminal would receive.
    !/[\p{Cc}\p{Cf}]/u.test(code.slice(0, -1));

  const handleCopy = () => copyToClipboard(code.endsWith("\n") ? code.slice(0, -1) : code);

  const copyButton = (
    <SharedTooltipTrigger
      label={copyLabel}
      render={
        <Button
          type="button"
          variant="ghost-muted"
          size="icon-xs"
          onClick={handleCopy}
          aria-label={copyLabel}
        />
      }
    >
      {copied ? <CheckIcon className="size-3" /> : <CopyIcon className="size-3" />}
    </SharedTooltipTrigger>
  );

  if (diagram) {
    return (
      <div className="my-[0.65rem] border border-transparent" data-language={language}>
        <div className="flex items-center justify-end gap-0.5 pt-1.5 pr-1.5 select-none">
          {viewToggle}
          {copyButton}
        </div>
        {children}
      </div>
    );
  }

  return (
    <MarkdownCodeBlockFrame
      language={language}
      fenceTitle={fenceTitle}
      theme={theme}
      wrapped={wrapped}
      headerProps={THREAD_FIND_IGNORE_PROPS}
      actions={
        <span
          className="flex items-center gap-0.5"
          data-codeblock-actions=""
          role="toolbar"
          aria-label={gt("Code block actions")}
        >
          {canManualCollapse ? (
            <SharedTooltipTrigger
              label={collapseTooltipLabel}
              render={
                <Button
                  type="button"
                  variant={isCollapsed ? "secondary" : "ghost-muted"}
                  size="xs"
                  aria-expanded={!isCollapsed}
                  aria-label={collapseButtonLabel}
                  onClick={handleToggleManualCollapse}
                />
              }
            >
              {isCollapsed ? (
                <ChevronDownIcon className="size-3" />
              ) : (
                <ChevronUpIcon className="size-3" />
              )}
              <span>{collapseButtonLabel}</span>
            </SharedTooltipTrigger>
          ) : null}
          {canWrap ? (
            <SharedTooltipTrigger
              label={wrapLabel}
              render={
                <Button
                  type="button"
                  variant={wrapped ? "secondary" : "ghost-muted"}
                  size="icon-xs"
                  aria-pressed={wrapped}
                  onClick={() => setWrapOverride(!wrapped)}
                  aria-label={wrapLabel}
                />
              }
            >
              <WrapTextIcon className="size-3" />
            </SharedTooltipTrigger>
          ) : null}
          {canRun ? (
            <SharedTooltipTrigger
              label={gt("Run in terminal")}
              render={
                <Button
                  type="button"
                  variant="ghost-muted"
                  size="icon-xs"
                  onClick={() => onRunShellCommand(command)}
                  aria-label={gt("Run in terminal")}
                />
              }
            >
              <PlayIcon className="size-3" />
            </SharedTooltipTrigger>
          ) : null}
          {viewToggle}
          {copyButton}
        </span>
      }
    >
      {isCollapsed ? (
        <div data-collapsed="true">
          <div className="chat-markdown-codeblock-collapsed-preview relative overflow-hidden">
            {children}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-secondary to-transparent dark:from-background/90"
            />
          </div>
          <div className="flex items-center justify-center border-t border-border/45 bg-secondary/80 px-3 py-1.5 dark:bg-input/20">
            <Button
              type="button"
              size="xs"
              variant="ghost-muted"
              onClick={handleExpandManualCollapse}
            >
              <ChevronDownIcon aria-hidden="true" className="size-3.5" />
              {ergonomicsT("Expand remaining {count} lines", { count: remainingLines })}
            </Button>
          </div>
        </div>
      ) : (
        children
      )}
    </MarkdownCodeBlockFrame>
  );
}

interface SuspenseShikiCodeBlockProps {
  className: string | undefined;
  code: string;
  themeName: DiffThemeName;
  isStreaming: boolean;
}

export function SuspenseShikiCodeBlock({
  className,
  code,
  themeName,
  isStreaming,
}: SuspenseShikiCodeBlockProps) {
  const [hasStreamed, setHasStreamed] = useState(isStreaming);
  if (isStreaming && !hasStreamed) setHasStreamed(true);
  const language = extractFenceLanguage(className);
  const cacheKey = createHighlightCacheKey(code, language, themeName);
  // Once lines are mounted individually, keep that renderer when streaming
  // finishes so switching to cached HTML cannot clear an existing selection.
  const cachedHighlightedHtml =
    !isStreaming && !hasStreamed ? highlightedCodeCache.get(cacheKey) : null;

  if (cachedHighlightedHtml != null) {
    return (
      <div
        className="chat-markdown-shiki"
        dangerouslySetInnerHTML={{ __html: cachedHighlightedHtml }}
      />
    );
  }

  return (
    <UncachedShikiCodeBlock
      code={code}
      language={language}
      themeName={themeName}
      cacheKey={cacheKey}
      isStreaming={isStreaming}
      preserveLines={isStreaming || hasStreamed}
    />
  );
}

interface UncachedShikiCodeBlockProps {
  code: string;
  language: string;
  themeName: DiffThemeName;
  cacheKey: string;
  isStreaming: boolean;
  preserveLines: boolean;
}

function UncachedShikiCodeBlock({
  code,
  language,
  themeName,
  cacheKey,
  isStreaming,
  preserveLines,
}: UncachedShikiCodeBlockProps) {
  const highlighter = use(getSyntaxHighlighterPromise(language));
  const incrementalHighlight = preserveLines
    ? createIncrementalHighlightedDocument(highlighter, language, themeName)
    : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- disposes the incremental Shiki highlighter when it is replaced or the block unmounts
  useEffect(() => () => incrementalHighlight?.dispose(), [incrementalHighlight]);
  const highlighted = (() => {
    const result = (() => {
      try {
        if (incrementalHighlight) return incrementalHighlight(code);
        return preserveLines
          ? highlightCodeToHast(highlighter, code, language, themeName)
          : highlighter.codeToHtml(code, { lang: language, theme: themeName });
      } catch (error) {
        console.warn(
          `Code highlighting failed for language "${language}", falling back to plain text.`,
          error instanceof Error ? error.message : error,
        );
        return preserveLines
          ? highlightCodeToHast(highlighter, code, "text", themeName)
          : highlighter.codeToHtml(code, { lang: "text", theme: themeName });
      }
    })();
    // A finished block is cached for the next mount; a streaming one is still changing.
    if (!isStreaming) {
      const highlightedHtml = typeof result === "string" ? result : toHtml(result);
      highlightedCodeCache.set(
        cacheKey,
        highlightedHtml,
        estimateHighlightedSize(highlightedHtml, cacheKey),
      );
    }
    return result;
  })();

  return typeof highlighted === "string" ? (
    <div className="chat-markdown-shiki" dangerouslySetInnerHTML={{ __html: highlighted }} />
  ) : (
    <div className="chat-markdown-shiki">
      <HighlightedCodeLines root={highlighted} />
    </div>
  );
}
