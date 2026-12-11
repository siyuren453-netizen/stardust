import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { DEFAULT_STARDUST_IDLE_PAUSE_MS, mountStardustParticles } from "./stardustParticlesCanvas";

type ResizeCallback = (
  entries: ReadonlyArray<{ contentRect: { width: number; height: number } }>,
) => void;

const resizeMock = vi.hoisted(() => {
  let callback: ResizeCallback | null = null;
  let unsubscribed = false;
  return {
    observeResize: vi.fn((_el: Element, cb: ResizeCallback) => {
      callback = cb;
      unsubscribed = false;
      return () => {
        unsubscribed = true;
        callback = null;
      };
    }),
    emitResize(width: number, height: number) {
      callback?.([{ contentRect: { width, height } }]);
    },
    isUnsubscribed() {
      return unsubscribed;
    },
    reset() {
      callback = null;
      unsubscribed = false;
    },
  };
});

vi.mock("~/lib/observeResize", () => ({
  observeResize: resizeMock.observeResize,
}));

function createGradientStub() {
  return { addColorStop: vi.fn() };
}

class FakeOffscreenCanvas {
  width: number;
  height: number;
  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
  }
  getContext() {
    return {
      createRadialGradient: vi.fn(createGradientStub),
      createLinearGradient: vi.fn(createGradientStub),
      translate: vi.fn(),
      rotate: vi.fn(),
      fillRect: vi.fn(),
      fillStyle: "",
    };
  }
}

function createCanvasStub() {
  const ctx = {
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    drawImage: vi.fn(),
    globalAlpha: 1,
  };
  const canvas = {
    width: 0,
    height: 0,
    dataset: {} as Record<string, string | undefined>,
    getContext: vi.fn(() => ctx),
  };
  return {
    canvas: canvas as unknown as HTMLCanvasElement,
    dataset: canvas.dataset,
    ctx,
  };
}

describe("mountStardustParticles idle sleep", () => {
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const originalOffscreenCanvas = globalThis.OffscreenCanvas;

  let windowTarget: EventTarget;
  let documentTarget: EventTarget;
  let documentHidden = false;
  let documentFocused = true;

  beforeEach(() => {
    vi.useFakeTimers();
    resizeMock.reset();
    windowTarget = new EventTarget();
    documentTarget = new EventTarget();
    documentHidden = false;
    documentFocused = true;

    const fakeWindow = {
      devicePixelRatio: 2,
      addEventListener: windowTarget.addEventListener.bind(windowTarget),
      removeEventListener: windowTarget.removeEventListener.bind(windowTarget),
      dispatchEvent: windowTarget.dispatchEvent.bind(windowTarget),
    };
    const fakeDocument = {
      get hidden() {
        return documentHidden;
      },
      hasFocus: () => documentFocused,
      addEventListener: documentTarget.addEventListener.bind(documentTarget),
      removeEventListener: documentTarget.removeEventListener.bind(documentTarget),
      dispatchEvent: documentTarget.dispatchEvent.bind(documentTarget),
    };

    Object.defineProperty(globalThis, "window", { configurable: true, value: fakeWindow });
    Object.defineProperty(globalThis, "document", { configurable: true, value: fakeDocument });
    Object.defineProperty(globalThis, "OffscreenCanvas", {
      configurable: true,
      value: FakeOffscreenCanvas,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(globalThis, "window", { configurable: true, value: originalWindow });
    Object.defineProperty(globalThis, "document", { configurable: true, value: originalDocument });
    Object.defineProperty(globalThis, "OffscreenCanvas", {
      configurable: true,
      value: originalOffscreenCanvas,
    });
  });

  it("paints a static frame and automatically pauses the loop after idle timeout", () => {
    const { canvas, dataset, ctx } = createCanvasStub();
    const engine = mountStardustParticles(canvas);
    expect(engine).not.toBeNull();

    resizeMock.emitResize(240, 120);
    expect(canvas.width).toBe(480);
    expect(canvas.height).toBe(240);
    expect(ctx.clearRect).toHaveBeenCalledTimes(1);
    expect(dataset.motion).toBe("paused");

    engine!.setPaused(false);
    expect(dataset.motion).toBe("running");

    vi.advanceTimersByTime(500);
    const activeClearCount = ctx.clearRect.mock.calls.length;
    expect(activeClearCount).toBeGreaterThan(1);

    vi.advanceTimersByTime(DEFAULT_STARDUST_IDLE_PAUSE_MS);
    expect(dataset.motion).toBe("paused");

    const pausedClearCount = ctx.clearRect.mock.calls.length;
    vi.advanceTimersByTime(60_000);
    expect(ctx.clearRect).toHaveBeenCalledTimes(pausedClearCount);
    expect(dataset.motion).toBe("paused");

    engine!.destroy();
    expect(resizeMock.isUnsubscribed()).toBe(true);
  });

  it("extends motion on user activity and wakes from idle sleep before pausing again", () => {
    const { canvas, dataset, ctx } = createCanvasStub();
    const engine = mountStardustParticles(canvas, { idlePauseMs: 5_000 });
    expect(engine).not.toBeNull();

    resizeMock.emitResize(320, 180);
    engine!.setPaused(false);
    expect(dataset.motion).toBe("running");

    // Activity before the idle deadline pushes sleep out without stopping.
    vi.advanceTimersByTime(3_000);
    windowTarget.dispatchEvent(new Event("pointermove"));
    vi.advanceTimersByTime(3_000);
    expect(dataset.motion).toBe("running");

    // Going idle past the extended deadline pauses cleanly.
    vi.advanceTimersByTime(2_500);
    expect(dataset.motion).toBe("paused");
    const callsWhileSleeping = ctx.clearRect.mock.calls.length;

    // Next user interaction wakes the animation briefly and then sleeps again.
    windowTarget.dispatchEvent(new Event("keydown"));
    expect(dataset.motion).toBe("running");
    vi.advanceTimersByTime(300);
    expect(ctx.clearRect.mock.calls.length).toBeGreaterThan(callsWhileSleeping);

    vi.advanceTimersByTime(5_000);
    expect(dataset.motion).toBe("paused");

    engine!.destroy();
  });

  it("stays paused after destroy and stops repainting when hidden or blurred", () => {
    const { canvas, dataset, ctx } = createCanvasStub();
    const engine = mountStardustParticles(canvas, { idlePauseMs: 5_000 });
    expect(engine).not.toBeNull();

    resizeMock.emitResize(240, 120);
    engine!.setPaused(false);
    expect(dataset.motion).toBe("running");

    documentHidden = true;
    documentTarget.dispatchEvent(new Event("visibilitychange"));
    expect(dataset.motion).toBe("paused");

    documentHidden = false;
    documentTarget.dispatchEvent(new Event("visibilitychange"));
    expect(dataset.motion).toBe("running");

    windowTarget.dispatchEvent(new Event("blur"));
    expect(dataset.motion).toBe("paused");

    engine!.destroy();
    const callsAfterDestroy = ctx.clearRect.mock.calls.length;
    windowTarget.dispatchEvent(new Event("focus"));
    windowTarget.dispatchEvent(new Event("pointerdown"));
    vi.advanceTimersByTime(1_000);
    expect(ctx.clearRect).toHaveBeenCalledTimes(callsAfterDestroy);
  });
});
