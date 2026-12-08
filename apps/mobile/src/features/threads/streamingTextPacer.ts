import { useCallback, useId, useSyncExternalStore } from "react";

const MIN_CHARS_PER_SECOND = 38;
const DRAIN_MIN_CHARS_PER_SECOND = 78;
const MAX_LAG_SECONDS = 0.3;
const DRAIN_LAG_SECONDS = 0.16;
const RATE_SMOOTHING_SECONDS = 0.55;
const MAX_FRAME_DELTA_SECONDS = 0.1;
const INITIAL_MOUNT_PACE_FULL_LIMIT = 420;
const INITIAL_MOUNT_PACE_TAIL_CHARS = 120;

function snapCodePointBoundary(text: string, index: number): number {
  const clamped = Math.max(0, Math.min(text.length, Math.floor(index)));
  if (clamped <= 0 || clamped >= text.length) return clamped;
  const prev = text.charCodeAt(clamped - 1);
  // Keep UTF-16 surrogate pairs (e.g. emoji) intact.
  if (prev >= 0xd800 && prev <= 0xdbff) {
    return Math.min(text.length, clamped + 1);
  }
  return clamped;
}

function isInsideFencedCodeBlock(text: string): boolean {
  let fenceChar: "`" | "~" | null = null;
  let fenceLen = 0;
  for (const rawLine of text.split("\n")) {
    const trimmed = rawLine.trim();
    if (fenceChar === null) {
      const match = /^(`{3,}|~{3,})/u.exec(trimmed);
      if (match?.[1]) {
        fenceChar = match[1][0] === "~" ? "~" : "`";
        fenceLen = match[1].length;
      }
    } else {
      const closeRe = fenceChar === "`" ? /^`{3,}$/u : /^~{3,}$/u;
      if (closeRe.test(trimmed) && trimmed.length >= fenceLen) {
        fenceChar = null;
        fenceLen = 0;
      }
    }
  }
  return fenceChar !== null;
}

/**
 * Keeps partially sliced streaming text visually stable so dangling `**`, inline backticks,
 * or half-typed `[label](url` fragments do not flash raw Markdown syntax between frames.
 */
export function repairPartialStreamingMarkdown(slice: string): string {
  if (slice.length === 0 || isInsideFencedCodeBlock(slice)) {
    return slice;
  }

  const lastParaBreak = slice.lastIndexOf("\n\n");
  const prefix = lastParaBreak >= 0 ? slice.slice(0, lastParaBreak + 2) : "";
  let tail = lastParaBreak >= 0 ? slice.slice(lastParaBreak + 2) : slice;

  // Hide incomplete Markdown link target syntax `[label](https://...` until the closing `)` arrives.
  const openLinkMatch = /(!?\[[^\]\n]+\])\([^)\n]*$/u.exec(tail);
  if (openLinkMatch && openLinkMatch.index !== undefined) {
    const labelToken = openLinkMatch[1] ?? "";
    const isImage = labelToken.startsWith("!");
    tail = tail.slice(0, openLinkMatch.index) + (isImage ? "" : labelToken.slice(1, -1));
  }

  // Count single inline backticks on the active paragraph.
  let backticks = 0;
  for (let i = 0; i < tail.length; i += 1) {
    if (tail[i] === "`" && tail[i - 1] !== "\\") {
      backticks += 1;
    }
  }
  if (backticks % 2 === 1) {
    if (tail.endsWith("`")) {
      tail = tail.slice(0, -1);
    } else {
      tail = `${tail}\``;
    }
    return `${prefix}${tail}`;
  }

  // Hold back a trailing solitary opener asterisk right before `**` completes.
  if (/(?:^|[\s(])\*{1,2}$/u.test(tail)) {
    tail = tail.replace(/\*{1,2}$/u, "");
  }

  // Balance unclosed `**bold` outside inline code spans in the current paragraph.
  const withoutInlineCode = tail.replace(/`[^`]*`/gu, "");
  const boldMatches = withoutInlineCode.match(/\*\*/gu);
  if (boldMatches && boldMatches.length % 2 === 1) {
    tail = `${tail}**`;
  }

  return `${prefix}${tail}`;
}

export class StreamingTextPacer {
  private shown: number;
  private arrived: number;
  private rate: number = MIN_CHARS_PER_SECOND * 1.8;
  private lastArrivalMs: number | null = null;

  constructor(initialLength = 0) {
    this.shown = Math.max(0, initialLength);
    this.arrived = Math.max(0, initialLength);
  }

  get shownLength(): number {
    return Math.min(this.arrived, Math.floor(this.shown));
  }

  get arrivedLength(): number {
    return this.arrived;
  }

  get hasPending(): boolean {
    return this.shownLength < this.arrived;
  }

  arrive(totalLength: number, nowMs: number): void {
    const nextLength = Math.max(0, totalLength);
    if (nextLength < this.arrived) {
      this.reset(nextLength);
      return;
    }
    const added = nextLength - this.arrived;
    if (added <= 0) return;
    if (this.lastArrivalMs !== null) {
      const dt = Math.max(0.016, (nowMs - this.lastArrivalMs) / 1000);
      const instantRate = added / dt;
      const alpha = Math.min(1, dt / RATE_SMOOTHING_SECONDS);
      this.rate = Math.max(MIN_CHARS_PER_SECOND, this.rate + (instantRate - this.rate) * alpha);
    }
    this.lastArrivalMs = nowMs;
    this.arrived = nextLength;
  }

  step(deltaSeconds: number, draining = false): number {
    if (this.shown >= this.arrived) {
      this.shown = this.arrived;
      return this.arrived;
    }
    const dt = Math.max(0, Math.min(MAX_FRAME_DELTA_SECONDS, deltaSeconds));
    const backlog = this.arrived - this.shown;
    const targetLag = draining ? DRAIN_LAG_SECONDS : MAX_LAG_SECONDS;
    const minRate = draining ? DRAIN_MIN_CHARS_PER_SECOND : MIN_CHARS_PER_SECOND;
    const catchupRate = backlog / targetLag;
    const effectiveRate = Math.max(minRate, this.rate, catchupRate);
    this.shown = Math.min(this.arrived, this.shown + effectiveRate * dt);
    if (this.arrived - this.shown < 0.75) {
      this.shown = this.arrived;
    }
    return this.shownLength;
  }

  reset(length: number): void {
    const clamped = Math.max(0, length);
    this.shown = clamped;
    this.arrived = clamped;
    this.lastArrivalMs = null;
  }
}

export function slicePacedStreamingText(
  text: string,
  visibleLength: number,
  repairIncompleteMarkdown = false,
): string {
  if (visibleLength >= text.length) {
    return repairIncompleteMarkdown ? repairPartialStreamingMarkdown(text) : text;
  }
  const safeEnd = snapCodePointBoundary(text, visibleLength);
  return repairPartialStreamingMarkdown(text.slice(0, safeEnd));
}

export class PacedStreamingStore {
  private readonly pacer: StreamingTextPacer;
  private previousText: string;
  private wasStreaming: boolean;
  private draining = false;
  private listeners = new Set<() => void>();
  private rafId: number | null = null;
  private lastFrameMs = 0;

  constructor(initialText: string, initialStreaming: boolean, nowMs = Date.now()) {
    this.previousText = initialText;
    this.wasStreaming = initialStreaming;
    if (initialStreaming && initialText.length > 0) {
      const startShown =
        initialText.length <= INITIAL_MOUNT_PACE_FULL_LIMIT
          ? 0
          : Math.max(0, initialText.length - INITIAL_MOUNT_PACE_TAIL_CHARS);
      this.pacer = new StreamingTextPacer(startShown);
      this.pacer.arrive(initialText.length, nowMs);
    } else {
      this.pacer = new StreamingTextPacer(initialText.length);
    }
  }

  get isDraining(): boolean {
    return this.draining && this.pacer.hasPending;
  }

  get isRunningLoop(): boolean {
    return this.rafId !== null;
  }

  sync(text: string, streaming: boolean, reduceMotion: boolean, nowMs = Date.now()): void {
    if (reduceMotion) {
      this.stopFrameLoop();
      this.draining = false;
      this.wasStreaming = streaming;
      this.pacer.reset(text.length);
      this.previousText = text;
      return;
    }

    if (!streaming) {
      const prev = this.previousText;
      const grewPrefix =
        text.length >= prev.length &&
        (prev.length === 0 || text.startsWith(prev.slice(0, Math.min(prev.length, 32))));

      if (this.wasStreaming) {
        this.wasStreaming = false;
        this.previousText = text;
        if (grewPrefix) {
          this.pacer.arrive(text.length, nowMs);
          if (this.pacer.hasPending) {
            this.draining = true;
            if (this.listeners.size > 0) {
              this.ensureFrameLoop();
            }
            return;
          }
        }
      } else if (this.draining) {
        if (text !== prev) {
          this.previousText = text;
          if (grewPrefix) {
            this.pacer.arrive(text.length, nowMs);
          } else {
            this.draining = false;
            this.stopFrameLoop();
            this.pacer.reset(text.length);
            return;
          }
        }
        if (this.pacer.hasPending) {
          if (this.listeners.size > 0) {
            this.ensureFrameLoop();
          }
          return;
        }
      }

      this.draining = false;
      this.stopFrameLoop();
      this.pacer.reset(text.length);
      this.previousText = text;
      return;
    }

    this.wasStreaming = true;
    this.draining = false;

    if (text === this.previousText) {
      if (this.pacer.hasPending && this.listeners.size > 0) {
        this.ensureFrameLoop();
      }
      return;
    }

    const prev = this.previousText;
    const grewPrefix =
      text.length >= prev.length &&
      (prev.length === 0 || text.startsWith(prev.slice(0, Math.min(prev.length, 32))));
    this.previousText = text;
    if (!grewPrefix) {
      this.stopFrameLoop();
      this.pacer.reset(text.length);
      return;
    }
    this.pacer.arrive(text.length, nowMs);
    if (this.pacer.hasPending && this.listeners.size > 0) {
      this.ensureFrameLoop();
    }
  }

  subscribe(listener: () => void, onEmpty?: () => void): () => void {
    this.listeners.add(listener);
    if ((this.wasStreaming || this.draining) && this.pacer.hasPending) {
      this.ensureFrameLoop();
    }
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) {
        this.stopFrameLoop();
        onEmpty?.();
      }
    };
  }

  readonly getSnapshot = (): number => this.pacer.shownLength;

  /** Advances one frame; exposed for deterministic unit tests. */
  tickFrame(nowMs = Date.now()): void {
    this.rafId = null;
    const dt = (nowMs - this.lastFrameMs) / 1000;
    this.lastFrameMs = nowMs;
    const before = this.pacer.shownLength;
    const after = this.pacer.step(dt, this.draining);
    if (!this.pacer.hasPending) {
      this.draining = false;
    }
    if (after !== before) {
      for (const listener of this.listeners) {
        listener();
      }
    }
    if ((this.wasStreaming || this.draining) && this.pacer.hasPending && this.listeners.size > 0) {
      this.rafId = requestAnimationFrame(this.onFrame);
    }
  }

  private ensureFrameLoop(): void {
    if (this.rafId !== null) return;
    this.lastFrameMs = Date.now();
    this.rafId = requestAnimationFrame(this.onFrame);
  }

  private stopFrameLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private readonly onFrame = (): void => {
    this.tickFrame(Date.now());
  };
}

const activePacerStores = new Map<string, PacedStreamingStore>();

function getOrSyncPacedStore(
  sessionId: string,
  text: string,
  streaming: boolean,
  reduceMotion: boolean,
): PacedStreamingStore {
  let store = activePacerStores.get(sessionId);
  if (!store) {
    store = new PacedStreamingStore(text, streaming && !reduceMotion);
    activePacerStores.set(sessionId, store);
  } else {
    store.sync(text, streaming, reduceMotion);
  }
  return store;
}

/**
 * Smooths lumpy streaming chunks into steady frame-paced character reveal without tearing down
 * the animation loop when new chunks arrive, and drains the final tail gently on completion.
 */
export function usePacedStreamingText(
  text: string,
  streaming: boolean,
  reduceMotion: boolean,
): string {
  const sessionId = useId();
  const store = getOrSyncPacedStore(sessionId, text, streaming, reduceMotion);
  const subscribe = useCallback(
    (listener: () => void) => {
      const current = activePacerStores.get(sessionId);
      if (!current) return () => {};
      return current.subscribe(listener, () => {
        if (activePacerStores.get(sessionId) === current) {
          activePacerStores.delete(sessionId);
        }
      });
    },
    [sessionId],
  );
  const getSnapshot = useCallback(
    () => activePacerStores.get(sessionId)?.getSnapshot() ?? text.length,
    [sessionId, text.length],
  );
  const visibleLength = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  if (reduceMotion) {
    return streaming ? repairPartialStreamingMarkdown(text) : text;
  }
  if (!streaming && !store.isDraining) {
    return text;
  }
  return slicePacedStreamingText(text, visibleLength, streaming);
}
