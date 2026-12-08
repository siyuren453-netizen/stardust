import { useCallback, useState, useSyncExternalStore } from "react";

const MIN_CHARS_PER_SECOND = 48;
const MAX_LAG_SECONDS = 0.26;
const RATE_SMOOTHING_SECONDS = 0.6;
const MAX_FRAME_DELTA_SECONDS = 0.1;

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

export class StreamingTextPacer {
  private shown: number;
  private arrived: number;
  private rate: number = MIN_CHARS_PER_SECOND * 2;
  private lastArrivalMs: number | null = null;

  constructor(initialLength = 0) {
    this.shown = Math.max(0, initialLength);
    this.arrived = Math.max(0, initialLength);
  }

  get shownLength(): number {
    return Math.min(this.arrived, Math.floor(this.shown));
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

  step(deltaSeconds: number): number {
    if (this.shown >= this.arrived) {
      this.shown = this.arrived;
      return this.arrived;
    }
    const dt = Math.max(0, Math.min(MAX_FRAME_DELTA_SECONDS, deltaSeconds));
    const backlog = this.arrived - this.shown;
    const catchupRate = backlog / MAX_LAG_SECONDS;
    const effectiveRate = Math.max(MIN_CHARS_PER_SECOND, this.rate, catchupRate);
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

export function slicePacedStreamingText(text: string, visibleLength: number): string {
  if (visibleLength >= text.length) return text;
  const safeEnd = snapCodePointBoundary(text, visibleLength);
  return text.slice(0, safeEnd);
}

class PacedStreamingStore {
  private readonly pacer: StreamingTextPacer;
  private previousText: string;
  private listeners = new Set<() => void>();
  private rafId: number | null = null;
  private lastFrameMs = 0;

  constructor(initialText: string) {
    this.pacer = new StreamingTextPacer(initialText.length);
    this.previousText = initialText;
  }

  sync(text: string, active: boolean): void {
    if (!active) {
      this.stopFrameLoop();
      this.pacer.reset(text.length);
      this.previousText = text;
      return;
    }
    if (text === this.previousText) {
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
    this.pacer.arrive(text.length, Date.now());
    if (this.pacer.hasPending && this.listeners.size > 0) {
      this.ensureFrameLoop();
    }
  }

  subscribeTo(text: string, active: boolean, listener: () => void): () => void {
    this.sync(text, active);
    this.listeners.add(listener);
    if (active && this.pacer.hasPending) {
      this.ensureFrameLoop();
    }
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) {
        this.stopFrameLoop();
      }
    };
  }

  readonly getSnapshot = (): number => this.pacer.shownLength;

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
    this.rafId = null;
    const now = Date.now();
    const dt = (now - this.lastFrameMs) / 1000;
    this.lastFrameMs = now;
    const before = this.pacer.shownLength;
    const after = this.pacer.step(dt);
    if (after !== before) {
      for (const listener of this.listeners) {
        listener();
      }
    }
    if (this.pacer.hasPending && this.listeners.size > 0) {
      this.rafId = requestAnimationFrame(this.onFrame);
    }
  };
}

/**
 * Smooths lumpy streaming chunks into steady frame-paced text without running any timer when idle.
 */
export function usePacedStreamingText(
  text: string,
  streaming: boolean,
  reduceMotion: boolean,
): string {
  const active = streaming && !reduceMotion;
  const [store] = useState(() => new PacedStreamingStore(text));
  const subscribe = useCallback(
    (listener: () => void) => store.subscribeTo(text, active, listener),
    [store, text, active],
  );
  const visibleLength = useSyncExternalStore(subscribe, store.getSnapshot, store.getSnapshot);
  if (!active) {
    return text;
  }
  return slicePacedStreamingText(text, visibleLength);
}
