export interface StreamingMarkdownChunk {
  readonly id: string;
  readonly start: number;
  readonly end: number;
  readonly markdown: string;
}

export interface StreamingMarkdownSplit {
  readonly stablePrefix: string;
  readonly stableChunks: ReadonlyArray<StreamingMarkdownChunk>;
  readonly tail: string;
  readonly tailStart: number;
}

export interface StreamingMarkdownSplitOptions {
  readonly minChunkChars?: number;
  readonly maxStableChunks?: number;
}

export interface StreamingMarkdownCache {
  split(
    key: string,
    markdown: string,
    options?: StreamingMarkdownSplitOptions,
  ): StreamingMarkdownSplit;
  clear(): void;
}

export const DEFAULT_MIN_STREAMING_CHUNK_CHARS = 360;
export const DEFAULT_MAX_STREAMING_STABLE_CHUNKS = 48;

const FENCE_OPEN_RE = /^[ ]{0,3}(`{3,}|~{3,})/;
const ORDERED_LIST_RE = /^[ ]{0,3}\d+[.)]\s/;
const SETEXT_UNDERLINE_RE = /^[ ]{0,3}(?:=+|-+)[ \t]*$/;
const REFERENCE_DEF_RE = /^[ ]{0,3}\[[^\]]+\]:/;
const TABLE_LINE_RE = /^[ ]{0,3}\|/;
const BLOCKQUOTE_RE = /^[ ]{0,3}>/;
const INDENTED_CONTINUATION_RE = /^(?: {2,}|\t)/;
const AMBIGUOUS_INCOMPLETE_LINE_RE = /^[ \t>=|[0-9-]/;
const HTML_CONTAINER_OPEN_RE = /<(details|table|pre|div|style|script)(?=[\s>/]|$)/gi;
const HTML_CONTAINER_CLOSE_RE = /<\/(details|table|pre|div|style|script)\s*>/gi;

function isBlankLine(line: string): boolean {
  return line.trim().length === 0;
}

function countMatches(pattern: RegExp, text: string): number {
  pattern.lastIndex = 0;
  let count = 0;
  while (pattern.exec(text) !== null) {
    count += 1;
  }
  return count;
}

function updateHtmlState(
  line: string,
  state: { htmlTagDepth: number; inHtmlComment: boolean },
): void {
  let remaining = line;
  while (remaining.length > 0) {
    if (state.inHtmlComment) {
      const closeIndex = remaining.indexOf("-->");
      if (closeIndex === -1) {
        return;
      }
      state.inHtmlComment = false;
      remaining = remaining.slice(closeIndex + 3);
      continue;
    }
    const commentStart = remaining.indexOf("<!--");
    const segment = commentStart === -1 ? remaining : remaining.slice(0, commentStart);
    const opens = countMatches(HTML_CONTAINER_OPEN_RE, segment);
    const closes = countMatches(HTML_CONTAINER_CLOSE_RE, segment);
    state.htmlTagDepth = Math.max(0, state.htmlTagDepth + opens - closes);
    if (commentStart === -1) {
      return;
    }
    state.inHtmlComment = true;
    remaining = remaining.slice(commentStart + 4);
  }
}

function isSafeBoundaryAfterBlankLine(
  nextLine: string,
  nextLineHasNewline: boolean,
  previousBlockOrderedList: boolean,
): boolean {
  if (!nextLineHasNewline) {
    if (nextLine.trim().length < 4 || AMBIGUOUS_INCOMPLETE_LINE_RE.test(nextLine)) {
      return false;
    }
  }
  if (INDENTED_CONTINUATION_RE.test(nextLine)) return false;
  if (BLOCKQUOTE_RE.test(nextLine)) return false;
  if (SETEXT_UNDERLINE_RE.test(nextLine)) return false;
  if (REFERENCE_DEF_RE.test(nextLine)) return false;
  if (TABLE_LINE_RE.test(nextLine)) return false;
  if (previousBlockOrderedList && ORDERED_LIST_RE.test(nextLine)) return false;
  return true;
}

export function splitStreamingMarkdown(
  markdown: string,
  previous: StreamingMarkdownSplit | null = null,
  options?: StreamingMarkdownSplitOptions,
): StreamingMarkdownSplit {
  const minChunkChars = options?.minChunkChars ?? DEFAULT_MIN_STREAMING_CHUNK_CHARS;
  const maxStableChunks = options?.maxStableChunks ?? DEFAULT_MAX_STREAMING_STABLE_CHUNKS;

  if (
    previous !== null &&
    markdown.length === previous.stablePrefix.length + previous.tail.length &&
    markdown.startsWith(previous.stablePrefix) &&
    markdown.endsWith(previous.tail)
  ) {
    return previous;
  }

  const canReusePrefix =
    previous !== null &&
    previous.stablePrefix.length > 0 &&
    markdown.startsWith(previous.stablePrefix);
  const basePrefix = canReusePrefix ? previous.stablePrefix : "";
  const baseChunks = canReusePrefix ? previous.stableChunks : [];
  const tail = canReusePrefix ? markdown.slice(basePrefix.length) : markdown;

  if (baseChunks.length >= maxStableChunks || tail.length < minChunkChars) {
    return {
      stablePrefix: basePrefix,
      stableChunks: baseChunks,
      tail,
      tailStart: basePrefix.length,
    };
  }

  let fenceChar: "`" | "~" | null = null;
  let fenceLength = 0;
  let inMathBlock = false;
  const htmlState = { htmlTagDepth: 0, inHtmlComment: false };
  let sawBlankSinceLastContent = false;
  let hasContentInCurrentChunk = false;
  let currentBlockOrderedList = false;

  let chunkStart = 0;
  let nextChunks: StreamingMarkdownChunk[] | null = null;

  let cursor = 0;
  while (cursor < tail.length) {
    const newlineIndex = tail.indexOf("\n", cursor);
    const lineEnd = newlineIndex === -1 ? tail.length : newlineIndex;
    const nextCursor = newlineIndex === -1 ? tail.length : newlineIndex + 1;
    const rawLine = tail.slice(cursor, lineEnd);
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    const hasNewline = newlineIndex !== -1;

    const atTopLevel =
      fenceChar === null &&
      !inMathBlock &&
      !htmlState.inHtmlComment &&
      htmlState.htmlTagDepth === 0;

    if (atTopLevel && isBlankLine(line)) {
      if (hasContentInCurrentChunk) {
        sawBlankSinceLastContent = true;
      }
      cursor = nextCursor;
      continue;
    }

    if (atTopLevel && sawBlankSinceLastContent) {
      const currentChunkCount = baseChunks.length + (nextChunks?.length ?? 0);
      if (
        currentChunkCount < maxStableChunks &&
        cursor - chunkStart >= minChunkChars &&
        isSafeBoundaryAfterBlankLine(line, hasNewline, currentBlockOrderedList)
      ) {
        const chunkMarkdown = tail.slice(chunkStart, cursor).trimEnd();
        if (chunkMarkdown.length > 0) {
          const absStart = basePrefix.length + chunkStart;
          const absEnd = basePrefix.length + cursor;
          nextChunks ??= [];
          nextChunks.push({
            id: `${absStart}:${absEnd}`,
            start: absStart,
            end: absEnd,
            markdown: chunkMarkdown,
          });
          chunkStart = cursor;
          hasContentInCurrentChunk = false;
          currentBlockOrderedList = false;
        }
      }
      sawBlankSinceLastContent = false;
    }

    if (!isBlankLine(line)) {
      if (!hasContentInCurrentChunk && atTopLevel) {
        currentBlockOrderedList = ORDERED_LIST_RE.test(line);
      } else if (atTopLevel && ORDERED_LIST_RE.test(line)) {
        currentBlockOrderedList = true;
      }
      hasContentInCurrentChunk = true;
    }

    if (fenceChar !== null) {
      const trimmed = line.trim();
      const closeRe = fenceChar === "`" ? /^`{3,}$/ : /^~{3,}$/;
      if (closeRe.test(trimmed) && trimmed.length >= fenceLength) {
        fenceChar = null;
        fenceLength = 0;
      }
    } else if (inMathBlock) {
      if (line.trim() === "$$") {
        inMathBlock = false;
      }
    } else {
      const fenceMatch = FENCE_OPEN_RE.exec(line);
      if (fenceMatch?.[1]) {
        const marker = fenceMatch[1];
        const char = marker[0] === "~" ? "~" : "`";
        const rest = line.slice(fenceMatch[0].length);
        // CommonMark: backtick info strings cannot contain backticks.
        if (char === "~" || !rest.includes("`")) {
          fenceChar = char;
          fenceLength = marker.length;
        }
      } else if (line.trim() === "$$") {
        inMathBlock = true;
      } else {
        updateHtmlState(line, htmlState);
      }
    }

    cursor = nextCursor;
  }

  if (nextChunks === null) {
    return {
      stablePrefix: basePrefix,
      stableChunks: baseChunks,
      tail,
      tailStart: basePrefix.length,
    };
  }

  const nextStablePrefix = markdown.slice(0, basePrefix.length + chunkStart);
  return {
    stablePrefix: nextStablePrefix,
    stableChunks: [...baseChunks, ...nextChunks],
    tail: markdown.slice(nextStablePrefix.length),
    tailStart: nextStablePrefix.length,
  };
}

const MAX_STREAMING_MARKDOWN_CACHE_ENTRIES = 32;

export function createStreamingMarkdownCache(): StreamingMarkdownCache {
  const entries = new Map<string, StreamingMarkdownSplit>();
  return {
    split(key, markdown, options) {
      const previous = entries.get(key) ?? null;
      const next = splitStreamingMarkdown(markdown, previous, options);
      if (entries.has(key)) {
        entries.delete(key);
      } else if (entries.size >= MAX_STREAMING_MARKDOWN_CACHE_ENTRIES) {
        const oldestKey = entries.keys().next().value;
        if (oldestKey !== undefined) {
          entries.delete(oldestKey);
        }
      }
      entries.set(key, next);
      return next;
    },
    clear() {
      entries.clear();
    },
  };
}

export function splitStreamingMarkdownWithCache(
  cache: StreamingMarkdownCache,
  key: string,
  markdown: string,
  options?: StreamingMarkdownSplitOptions,
): StreamingMarkdownSplit {
  return cache.split(key, markdown, options);
}
