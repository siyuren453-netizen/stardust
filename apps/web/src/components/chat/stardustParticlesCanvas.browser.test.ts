import { expect, it, vi } from "vite-plus/test";
import { mountStardustParticles } from "./stardustParticlesCanvas";

it("scales the backing store by devicePixelRatio for Retina crispness", async () => {
  const originalDpr = window.devicePixelRatio;
  Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 2 });
  const canvas = document.createElement("canvas");
  canvas.style.width = "240px";
  canvas.style.height = "120px";
  document.body.append(canvas);
  const engine = mountStardustParticles(canvas);
  expect(engine).not.toBeNull();
  try {
    await vi.waitFor(() => {
      expect(canvas.width).toBe(480);
      expect(canvas.height).toBe(240);
    });
  } finally {
    engine?.destroy();
    canvas.remove();
    Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: originalDpr });
  }
});

it("suspends the particle timer when the chat column has no drawable area", async () => {
  const canvas = document.createElement("canvas");
  canvas.style.width = "240px";
  canvas.style.height = "120px";
  document.body.append(canvas);
  const engine = mountStardustParticles(canvas);
  expect(engine).not.toBeNull();
  try {
    window.dispatchEvent(new Event("focus"));
    engine!.setPaused(false);
    await vi.waitFor(() => expect(canvas.dataset.motion).toBe("running"));

    canvas.style.width = "0";
    await vi.waitFor(() => expect(canvas.dataset.motion).toBe("paused"));

    canvas.style.width = "240px";
    await vi.waitFor(() => expect(canvas.dataset.motion).toBe("running"));

    engine!.setPaused(true);
    await vi.waitFor(() => expect(canvas.dataset.motion).toBe("paused"));
  } finally {
    engine?.destroy();
    canvas.remove();
  }
});

it("pauses automatically after idle timeout and wakes on user activity", async () => {
  const canvas = document.createElement("canvas");
  canvas.style.width = "240px";
  canvas.style.height = "120px";
  document.body.append(canvas);
  const engine = mountStardustParticles(canvas, { idlePauseMs: 80 });
  expect(engine).not.toBeNull();
  try {
    window.dispatchEvent(new Event("focus"));
    engine!.setPaused(false);
    await vi.waitFor(() => expect(canvas.dataset.motion).toBe("running"));
    await vi.waitFor(() => expect(canvas.dataset.motion).toBe("paused"));

    window.dispatchEvent(new Event("pointermove"));
    await vi.waitFor(() => expect(canvas.dataset.motion).toBe("running"));
    await vi.waitFor(() => expect(canvas.dataset.motion).toBe("paused"));
  } finally {
    engine?.destroy();
    canvas.remove();
  }
});
