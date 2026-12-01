import { describe, expect, it } from "vite-plus/test";

import {
  resolveStreamingThrottleIntervalMs,
  STREAMING_THROTTLE_HIDDEN_MS,
  STREAMING_THROTTLE_LONG_MS,
  STREAMING_THROTTLE_LONG_THRESHOLD,
  STREAMING_THROTTLE_MEDIUM_MS,
  STREAMING_THROTTLE_SHORT_THRESHOLD,
} from "./useThrottledStreamingText";

describe("resolveStreamingThrottleIntervalMs", () => {
  it("keeps short visible streaming messages unthrottled", () => {
    expect(resolveStreamingThrottleIntervalMs(0, false)).toBe(0);
    expect(resolveStreamingThrottleIntervalMs(STREAMING_THROTTLE_SHORT_THRESHOLD - 1, false)).toBe(
      0,
    );
  });

  it("throttles medium and very long streaming replies progressively", () => {
    expect(resolveStreamingThrottleIntervalMs(STREAMING_THROTTLE_SHORT_THRESHOLD, false)).toBe(
      STREAMING_THROTTLE_MEDIUM_MS,
    );
    expect(resolveStreamingThrottleIntervalMs(STREAMING_THROTTLE_LONG_THRESHOLD - 1, false)).toBe(
      STREAMING_THROTTLE_MEDIUM_MS,
    );
    expect(resolveStreamingThrottleIntervalMs(STREAMING_THROTTLE_LONG_THRESHOLD, false)).toBe(
      STREAMING_THROTTLE_LONG_MS,
    );
  });

  it("backs off to hidden interval whenever the document is hidden", () => {
    expect(resolveStreamingThrottleIntervalMs(50, true)).toBe(STREAMING_THROTTLE_HIDDEN_MS);
    expect(resolveStreamingThrottleIntervalMs(25_000, true)).toBe(STREAMING_THROTTLE_HIDDEN_MS);
  });
});
