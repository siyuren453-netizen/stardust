import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";

import { act, render } from "../../test/render";
import { AssistantAvatar, resolveAssistantCharacter } from "./AssistantAvatar";

describe("AssistantAvatar", () => {
  it("gives each preset a distinct silhouette and deterministic fallback for custom seeds", () => {
    const shapes = [
      "butler",
      "intelligence",
      "development",
      "design",
      "writing",
      "slides",
      "research",
    ] as const;
    const resolved = shapes.map((preset) => resolveAssistantCharacter(preset));
    expect(new Set(resolved.map((entry) => entry.shape)).size).toBe(shapes.length);
    expect(new Set(resolved.map((entry) => entry.palette)).size).toBe(shapes.length);
    expect(resolveAssistantCharacter(undefined, "custom-1")).toEqual(
      resolveAssistantCharacter(undefined, "custom-1"),
    );
  });

  it("tracks pointer gaze via CSS variables and triggers poke happy mood on click", async () => {
    await using screen = await render(
      <div className="p-8">
        <AssistantAvatar preset="butler" size="lg" pokeable />
        <AssistantAvatar preset="design" mood="working" />
        <AssistantAvatar preset="development" mood="error" />
      </div>,
    );

    const pokeButton = screen.container.querySelector("button");
    expect(pokeButton).not.toBeNull();
    const avatar = pokeButton!.querySelector<HTMLElement>("[data-assistant-avatar]");
    expect(avatar).not.toBeNull();
    expect(avatar?.dataset.botShape).toBe("squircle");
    expect(avatar?.dataset.botMood).toBe("idle");

    const rect = avatar!.getBoundingClientRect();
    pokeButton!.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        clientX: rect.left + rect.width,
        clientY: rect.top,
      }),
    );
    expect(Number(avatar!.style.getPropertyValue("--bot-gaze-x"))).toBeGreaterThan(0);
    expect(Number(avatar!.style.getPropertyValue("--bot-gaze-y"))).toBeLessThan(0);

    pokeButton!.dispatchEvent(
      new PointerEvent("pointerout", { bubbles: true, relatedTarget: document.body }),
    );
    expect(avatar!.style.getPropertyValue("--bot-gaze-x")).toBe("");

    pokeButton!.click();
    await vi.waitFor(() => {
      expect(avatar?.dataset.botMood).toBe("happy");
      expect(avatar?.dataset.botPoking).toBe("true");
    });

    await act(() => {
      avatar!
        .querySelector(".assistant-bot-eyes-lid")!
        .dispatchEvent(new AnimationEvent("animationend", { bubbles: true }));
    });
    expect(avatar?.dataset.botPoking).toBe("true");

    await act(() => {
      avatar!
        .querySelector(".assistant-bot-hop")!
        .dispatchEvent(new AnimationEvent("animationend", { bubbles: true }));
    });
    expect(avatar?.dataset.botPoking).toBeUndefined();

    const workingAvatar = screen.container.querySelector<HTMLElement>('[data-bot-shape="clover"]');
    expect(workingAvatar?.dataset.botMood).toBe("working");
    const errorAvatar = screen.container.querySelector<HTMLElement>('[data-bot-shape="hex"]');
    expect(errorAvatar?.dataset.botMood).toBe("error");
  });

  it("supports sm, md, and lg size tiers with ascending rendered dimensions", async () => {
    await using screen = await render(
      <div className="flex items-center gap-4 p-4">
        <AssistantAvatar preset="butler" size="sm" />
        <AssistantAvatar preset="design" size="md" />
        <AssistantAvatar preset="development" size="lg" />
      </div>,
    );

    const avatars = Array.from(
      screen.container.querySelectorAll<HTMLElement>("[data-assistant-avatar]"),
    );
    expect(avatars).toHaveLength(3);
    const widths = avatars.map((node) => node.getBoundingClientRect().width);
    expect(widths[0]).toBeLessThan(widths[1]!);
    expect(widths[1]).toBeLessThan(widths[2]!);
    expect(widths[2]).toBeGreaterThanOrEqual(48);

    // Organic flat Fable 5.2 silhouette uses clean solid fill and eyes with no gradient sheen.
    for (const avatar of avatars) {
      expect(avatar.querySelector("linearGradient")).toBeNull();
      expect(avatar.querySelector("radialGradient")).toBeNull();
      expect(avatar.querySelector('path[fill="var(--bot-fill)"]')).not.toBeNull();
    }
  });
});
