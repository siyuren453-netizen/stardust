import { useEffect, useRef, useState } from "react";

export const STREAMING_THROTTLE_SHORT_THRESHOLD = 2_000;
export const STREAMING_THROTTLE_LONG_THRESHOLD = 10_000;
export const STREAMING_THROTTLE_MEDIUM_MS = 64;
export const STREAMING_THROTTLE_LONG_MS = 120;
export const STREAMING_THROTTLE_HIDDEN_MS = 350;

export function resolveStreamingThrottleIntervalMs(textLength: number, hidden: boolean): number {
  if (hidden) return STREAMING_THROTTLE_HIDDEN_MS;
  if (textLength < STREAMING_THROTTLE_SHORT_THRESHOLD) return 0;
  if (textLength < STREAMING_THROTTLE_LONG_THRESHOLD) return STREAMING_THROTTLE_MEDIUM_MS;
  return STREAMING_THROTTLE_LONG_MS;
}

function readDocumentHidden(): boolean {
  if (typeof document === "undefined") return false;
  return document.hidden === true || document.visibilityState === "hidden";
}

interface CommittedStreamingText {
  readonly text: string;
  readonly at: number;
}

export function useThrottledStreamingText(text: string, isStreaming: boolean): string {
  const [hidden, setHidden] = useState<boolean>(readDocumentHidden);
  const [committed, setCommitted] = useState<CommittedStreamingText>(() => ({
    text,
    at: 0,
  }));
  const latestTextRef = useRef(text);
  const timerRef = useRef<number | null>(null);

  const intervalMs = isStreaming ? resolveStreamingThrottleIntervalMs(text.length, hidden) : 0;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Tracks document visibility while streaming to slow hidden-tab reparsing and flush on return.
  useEffect(() => {
    if (!isStreaming || typeof document === "undefined") return;
    const syncVisibility = () => {
      const nextHidden = readDocumentHidden();
      setHidden(nextHidden);
      if (!nextHidden) {
        if (timerRef.current !== null) {
          window.clearTimeout(timerRef.current);
          timerRef.current = null;
        }
        setCommitted({ text: latestTextRef.current, at: Date.now() });
      }
    };
    document.addEventListener("visibilitychange", syncVisibility);
    return () => {
      document.removeEventListener("visibilitychange", syncVisibility);
    };
  }, [isStreaming]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Schedules a trailing timer to coalesce rapid streaming markdown deltas on long replies.
  useEffect(() => {
    latestTextRef.current = text;
    if (intervalMs === 0) {
      if (timerRef.current !== null && typeof window !== "undefined") {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      return;
    }

    if (committed.text === text) return;
    if (timerRef.current !== null || typeof window === "undefined") return;

    const elapsed = committed.at === 0 ? intervalMs : Date.now() - committed.at;
    const remaining = Math.max(0, intervalMs - elapsed);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setCommitted({ text: latestTextRef.current, at: Date.now() });
    }, remaining);
  }, [text, intervalMs, committed.text, committed.at]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Cancels any pending trailing throttle timer on unmount.
  useEffect(() => {
    return () => {
      if (timerRef.current !== null && typeof window !== "undefined") {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  if (intervalMs === 0 || committed.at === 0) {
    return text;
  }
  return committed.text;
}
