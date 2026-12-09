import "~/index.css";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { commands, page, userEvent } from "vite-plus/test/browser";
import { ComposerFloatAnchor } from "~/components/chat/ComposerBannerStack";
import { ComposerSurface } from "~/components/chat/ComposerSurface";
import { TaskPlanCapsule } from "~/components/chat/TaskPlanCapsule";
import { act, fakeTimers, render, stubGlobal } from "../../../test/render";
import { PixelPetStage } from "./PixelPetStage";
import { PixelPetEngine, VIVID_FRAME_INTERVAL_MS } from "./petEngine";
import { DEFAULT_PET_PREFERENCES, usePetPreferences } from "./petPreferences";

vi.mock(import("./petPreferences"), async (importOriginal) => ({
  ...(await importOriginal()),
  usePetPreferences: vi.fn(),
}));

async function useViewport(width: number, height: number): Promise<AsyncDisposable> {
  await page.viewport(width, height);
  return {
    async [Symbol.asyncDispose]() {
      await page.viewport(1280, 800);
    },
  };
}

function RunningComposer({
  width,
  phase = "running",
}: {
  readonly width: number;
  readonly phase?: "ready" | "running";
}) {
  const [overlayHost, setOverlayHost] = useState<HTMLDivElement | null>(null);
  return (
    <div className="absolute bottom-10" style={{ width }}>
      <div ref={setOverlayHost} className="pointer-events-none absolute inset-0" />
      <div className="mb-1.5">Working</div>
      <ComposerFloatAnchor>
        <TaskPlanCapsule
          progress={{
            planId: "command",
            steps: [{ id: "run", text: "Run command", status: "running" }],
            completed: 0,
            total: 1,
            remaining: 1,
            state: "running",
            stale: false,
          }}
        />
      </ComposerFloatAnchor>
      <ComposerSurface.Shell>
        <ComposerSurface.Host>
          <form className="relative">
            <PixelPetStage
              overlayHost={overlayHost}
              phase={phase}
              pendingApprovalCount={0}
              pendingUserInputCount={0}
              isSendBusy={false}
              threadKey="test"
            />
            <textarea aria-label="Composer" />
          </form>
        </ComposerSurface.Host>
      </ComposerSurface.Shell>
    </div>
  );
}

it("unmounts the pet stage below 640px", async () => {
  vi.mocked(usePetPreferences).mockReturnValue({ ...DEFAULT_PET_PREFERENCES, mode: "vivid" });
  await using _viewport = await useViewport(640, 800);
  await using screen = await render(<RunningComposer width={360} />);
  const stage = () => screen.container.querySelector("[data-pixel-pet-stage]");
  await vi.waitFor(() => expect(stage()).not.toBeNull());

  await page.viewport(375, 800);
  await vi.waitFor(() => expect(stage()).toBeNull());
});

it.each([
  { mode: "vivid", reducedMotion: false, width: 600 },
  { mode: "quiet", reducedMotion: false, width: 600 },
  { mode: "vivid", reducedMotion: true, width: 380 },
] as const)(
  "keeps pets and the running panel operable in $mode mode with reduced motion $reducedMotion",
  async ({ mode, reducedMotion, width }) => {
    vi.mocked(usePetPreferences).mockReturnValue({
      ...DEFAULT_PET_PREFERENCES,
      mode,
      enabledPets: ["cat"],
    });
    using _focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const matchMedia = window.matchMedia.bind(window);
    using _media = stubGlobal("matchMedia", (query: string) => {
      const result = matchMedia(query);
      if (query === "(prefers-reduced-motion: reduce)") {
        Object.defineProperty(result, "matches", { value: reducedMotion });
      }
      return result;
    });

    await using screen = await render(<RunningComposer width={width} />);
    using _timers = fakeTimers();
    const stage = screen.container.querySelector<HTMLElement>("[data-pixel-pet-stage]")!;
    const pet = screen.container.querySelector<HTMLElement>('[data-pixel-pet-hitbox="cat"]')!;
    const bubble = () => screen.container.querySelector("[data-pixel-pet-bubble]");
    const panel = page.elementLocator(screen.container.querySelector(".plan-bar")!);
    const petIsClickable = () => {
      const { x, y, width, height } = pet.getBoundingClientRect();
      return document.elementFromPoint(x + width / 2, y + height / 2) === pet;
    };
    expect(stage.dataset.petMode).toBe(reducedMotion ? "quiet" : mode);
    const stageCanvas = stage.querySelector("canvas")!;
    expect(stageCanvas.getBoundingClientRect().width).toBe(stage.getBoundingClientRect().width);
    expect(getComputedStyle(stageCanvas).imageRendering).toBe("pixelated");
    expect(petIsClickable()).toBe(true);

    const restingTop = pet.getBoundingClientRect().top;
    await userEvent.click(pet);
    expect(bubble()?.textContent).toBe("Meow? Calling me?");
    expect(pet.getBoundingClientRect().top).toBeLessThan(restingTop);

    await commands.pointerDown();
    await act(() => vi.advanceTimersByTime(350));
    expect(bubble()?.textContent).toBe("Purr~ feels nice");
    await commands.pointerUp();

    await userEvent.pointer({ target: pet, keys: "[MouseRight]" });
    await userEvent.click(screen.getByRole("button", { name: "Feed donut" }));
    expect(bubble()).not.toBeNull();
    expect(petIsClickable()).toBe(true);

    const dragStart = pet.getBoundingClientRect();
    try {
      await userEvent.pointer([
        { target: pet, keys: "[MouseLeft>]" },
        { coords: { x: dragStart.x + dragStart.width / 2 + 36, y: dragStart.y + 15 } },
      ]);
      expect(pet.dataset.dragging).toBe("true");
      expect(pet.getBoundingClientRect().left).not.toBe(dragStart.left);
    } finally {
      await userEvent.pointer("[/MouseLeft]");
    }
    expect(pet.dataset.dragging).toBe("false");

    expect(pet.tabIndex).toBe(0);
    pet.focus();
    await userEvent.keyboard("{Enter}");
    expect(bubble()?.textContent).toBe("Meow? Calling me?");

    await userEvent.click(panel);
    await expect.element(panel).toHaveAttribute("aria-expanded", "true");
    expect(petIsClickable()).toBe(true);
    const editor = screen.getByRole("textbox", { name: "Composer" });
    await userEvent.click(editor);
    await userEvent.type(editor, "hello");
    await expect.element(editor).toHaveValue("hello");
  },
);

it("pauses the idle pet after 30 seconds and resumes it after interaction", async () => {
  vi.mocked(usePetPreferences).mockReturnValue({ ...DEFAULT_PET_PREFERENCES, mode: "vivid" });
  using _focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  using _timers = fakeTimers();
  await using screen = await render(<RunningComposer width={600} phase="ready" />);
  using paint = vi.spyOn(PixelPetEngine.prototype, "render");

  await act(() => vi.advanceTimersByTime(30_000));
  paint.mockClear();
  await act(() => vi.advanceTimersByTime(15_000));
  expect(paint).not.toHaveBeenCalled();

  await act(() =>
    screen
      .getByRole("textbox", { name: "Composer" })
      .element()
      .dispatchEvent(new KeyboardEvent("keydown", { bubbles: true })),
  );
  expect(paint).toHaveBeenCalledTimes(1);
});

it("pauses pet redraws on blur and in hidden tabs and resumes on focus or visibility", async () => {
  vi.mocked(usePetPreferences).mockReturnValue({ ...DEFAULT_PET_PREFERENCES, mode: "vivid" });
  using _focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  using visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  using _timers = fakeTimers();
  await using _screen = await render(<RunningComposer width={600} />);
  using paint = vi.spyOn(PixelPetEngine.prototype, "render");

  await act(() => {
    window.dispatchEvent(new Event("blur"));
    vi.advanceTimersByTime(VIVID_FRAME_INTERVAL_MS * 2);
  });
  expect(paint).not.toHaveBeenCalled();

  await act(() => window.dispatchEvent(new Event("focus")));
  expect(paint).toHaveBeenCalledTimes(1);

  visibility.mockReturnValue("hidden");
  paint.mockClear();
  await act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(VIVID_FRAME_INTERVAL_MS * 2);
  });
  expect(paint).not.toHaveBeenCalled();

  visibility.mockReturnValue("visible");
  await act(() => document.dispatchEvent(new Event("visibilitychange")));
  expect(paint).toHaveBeenCalledTimes(1);
});

it("attaches no global activity listeners when pixel pet mode is off", async () => {
  vi.mocked(usePetPreferences).mockReturnValue({ ...DEFAULT_PET_PREFERENCES, mode: "off" });
  using addListener = vi.spyOn(window, "addEventListener");
  await using screen = await render(<RunningComposer width={600} />);

  expect(screen.container.querySelector("[data-pixel-pet-stage]")).toBeNull();
  const petActivityEvents = new Set(["pointerdown", "pointermove", "keydown", "wheel"]);
  const registeredActivityEvents = addListener.mock.calls.filter(([type, , options]) => {
    if (!petActivityEvents.has(String(type))) return false;
    return typeof options === "object" && options !== null && options.capture === true;
  });
  expect(registeredActivityEvents).toHaveLength(0);
});
