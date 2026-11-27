import "~/index.css";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { commands, page, userEvent } from "vite-plus/test/browser";
import { ComposerFloatAnchor } from "~/components/chat/ComposerBannerStack";
import { ComposerSurface } from "~/components/chat/ComposerSurface";
import { TaskPlanCapsule } from "~/components/chat/TaskPlanCapsule";
import { act, fakeTimers, render, stubGlobal } from "../../../test/render";
import { PixelPetStage } from "./PixelPetStage";
import { DEFAULT_PET_PREFERENCES, usePetPreferences } from "./petPreferences";

vi.mock(import("./petPreferences"), async (importOriginal) => ({
  ...(await importOriginal()),
  usePetPreferences: vi.fn(),
}));

function RunningComposer({ width }: { readonly width: number }) {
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
              phase="running"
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

it.each([
  { mode: "vivid", reducedMotion: false, width: 600 },
  { mode: "quiet", reducedMotion: false, width: 600 },
  { mode: "vivid", reducedMotion: true, width: 380 },
] as const)(
  "keeps pets and the running panel operable in $mode mode with reduced motion $reducedMotion",
  async ({ mode, reducedMotion, width }) => {
    vi.mocked(usePetPreferences).mockReturnValue({ ...DEFAULT_PET_PREFERENCES, mode });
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
    expect(stage.querySelector("canvas")!.getBoundingClientRect().width).toBe(
      stage.getBoundingClientRect().width,
    );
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

    const dragStart = pet.getBoundingClientRect().left;
    const stageBounds = stage.getBoundingClientRect();
    try {
      await userEvent.pointer([
        { target: pet, keys: "[MouseLeft>]" },
        { coords: { x: stageBounds.left + 130, y: stageBounds.top + 40 } },
      ]);
      expect(pet.dataset.dragging).toBe("true");
      expect(pet.getBoundingClientRect().left).not.toBe(dragStart);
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
