import { testUiLocale } from "../../../test/uiLocale";
import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { CHATGPT_USAGE_URL } from "@t3tools/shared/usageLimits";
import { wcagContrast } from "culori/fn";
import { page, userEvent } from "vite-plus/test/browser";
import { describe, expect, it } from "vite-plus/test";

import "~/index.css";
import {
  readAppearanceModePreference,
  readThemePreference,
  setAppearanceMode,
  setTheme,
} from "~/hooks/useTheme";

import { render } from "../../../test/render";
import { UsageLimitsPooled } from "./UsageLimitsPooled";

const checkedAt = "2026-10-25T16:00:00.000Z";

function classicTheme(): Disposable {
  const previousTheme = readThemePreference();
  const previousMode = readAppearanceModePreference(previousTheme);
  setTheme("harbor");
  return {
    [Symbol.dispose]() {
      setTheme(previousTheme);
      setAppearanceMode(previousMode);
    },
  };
}

function managedChatGpt(instanceId: string, displayName: string): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make("codex"),
    displayName,
    enabled: true,
    installed: true,
    version: "0.164.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt,
      windows: [],
      unavailable: { reason: "unsupported", message: "Track usage in ChatGPT." },
      externalUsage: { label: "ChatGPT usage", url: CHATGPT_USAGE_URL },
    },
  };
}

describe("UsageLimitsPooled ChatGPT usage card", () => {
  it("names the managed connections it covers", async () => {
    const presentations = new Map([
      [
        EnvironmentId.make("desk"),
        {
          entry: { target: { label: "Desk" } },
          serverConfig: {
            providers: [
              managedChatGpt("chatgpt_work", "ChatGPT Work"),
              managedChatGpt("chatgpt_personal", "ChatGPT Personal"),
            ],
          },
        },
      ],
    ]);
    await using screen = await render(
      <UsageLimitsPooled presentations={presentations} now={Date.parse(checkedAt)} />,
    );

    await expect
      .element(screen.getByText("ChatGPT Work on Desk, ChatGPT Personal on Desk"))
      .toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Manage usage" })).toBeVisible();
  });
});

describe("UsageLimitsPooled next refill", () => {
  it("skips elapsed resets while waiting for refreshed account data", async () => {
    using _theme = classicTheme();
    function account(instanceId: string, usedPercent: number, resetsAt: string): ServerProvider {
      return {
        ...managedChatGpt(instanceId, instanceId),
        usageLimits: {
          checkedAt,
          windows: [{ id: "weekly", label: "Weekly", kind: "weekly", usedPercent, resetsAt }],
        },
      };
    }
    const presentations = new Map([
      [
        EnvironmentId.make("desk"),
        {
          entry: { target: { label: "Desk" } },
          serverConfig: {
            providers: [
              account("Work", 20, "2026-10-25T17:00:00.000Z"),
              account("Personal", 60, "2026-10-25T18:00:00.000Z"),
            ],
          },
        },
      ],
    ]);
    await using screen = await render(
      <UsageLimitsPooled presentations={presentations} now={Date.parse("2026-10-25T17:30:00Z")} />,
    );
    await expect.element(screen.getByText("Resets in 30m", { exact: true })).toBeVisible();
    await expect.element(screen.getByRole("progressbar", { name: "60% remaining" })).toBeVisible();

    await screen.rerender(
      <UsageLimitsPooled presentations={presentations} now={Date.parse("2026-10-25T18:00:00Z")} />,
    );
    await expect.element(screen.getByText(/Next refill of ~\d+%/)).not.toBeInTheDocument();
    await expect.element(screen.getByText(/Resets in /)).not.toBeInTheDocument();
  });

  it("collapses per-account rows and pool unavailable accounts by default and toggles cleanly", async () => {
    const previousTheme = readThemePreference();
    const previousMode = readAppearanceModePreference(previousTheme);
    try {
      setTheme("harbor");
      setAppearanceMode("dark");
      function codexAccount(
        instanceId: string,
        displayName: string,
        usedPercent: number,
        resetsAt: string,
      ): ServerProvider {
        return {
          ...managedChatGpt(instanceId, displayName),
          auth: { status: "authenticated", label: "ChatGPT Business Subscription" },
          usageLimits: {
            checkedAt,
            windows: [
              {
                id: "weekly",
                label: "Weekly",
                kind: "weekly",
                usedPercent,
                windowDurationMins: 10080,
                resetsAt,
              },
            ],
          },
        };
      }
      const expired: ServerProvider = {
        ...managedChatGpt("codex-expired", "Codex · expired99 (Plus)"),
        status: "error",
        auth: { status: "unauthenticated", label: "ChatGPT Plus Subscription" },
        message: "OAuth token expired (401)",
        usageLimits: undefined,
      };
      const presentations = new Map([
        [
          EnvironmentId.make("desk"),
          {
            entry: { target: { label: "Desk" } },
            serverConfig: {
              providers: [
                codexAccount(
                  "c1",
                  "Codex · 3456172159 (Business · Fast)",
                  10,
                  "2026-10-28T17:00:00.000Z",
                ),
                codexAccount("c2", "Codex · 91.hoodies (Plus)", 90, "2026-10-27T17:00:00.000Z"),
                expired,
              ],
            },
          },
        ],
      ]);
      await using screen = await render(
        <UsageLimitsPooled presentations={presentations} now={Date.parse(checkedAt)} />,
      );

      const accountsToggle = screen.getByRole("button", { name: "Show 2 accounts", exact: true });
      await expect.element(accountsToggle).toHaveAttribute("aria-expanded", "false");
      await expect.element(screen.getByText("3456172159")).not.toBeInTheDocument();
      await expect.element(screen.getByText("91.hoodies")).not.toBeInTheDocument();

      const unavailableToggle = screen.getByRole("button", {
        name: "Show 1 unavailable account",
        exact: true,
      });
      await expect.element(unavailableToggle).toHaveAttribute("aria-expanded", "false");
      await expect.element(screen.getByText("expired99")).not.toBeInTheDocument();

      await userEvent.click(accountsToggle);
      await expect.element(screen.getByText("3456172159")).toBeVisible();
      await expect.element(screen.getByText("91.hoodies")).toBeVisible();
      const accountTracks = [
        ...screen.container.querySelectorAll<HTMLElement>(".quota-account-track"),
      ];
      expect(accountTracks.length).toBeGreaterThanOrEqual(2);
      for (const track of accountTracks) {
        const paceTick = track.querySelector<HTMLElement>("[data-usage-pace]");
        expect(paceTick).not.toBeNull();
        expect(Number(paceTick?.getAttribute("data-usage-pace"))).toBeGreaterThan(0);
        expect(Number(paceTick?.getAttribute("data-usage-pace"))).toBeLessThan(100);
      }
      await userEvent.click(screen.getByRole("button", { name: "Hide 2 accounts", exact: true }));
      await expect.element(screen.getByText("3456172159")).not.toBeInTheDocument();

      await userEvent.click(unavailableToggle);
      await expect.element(screen.getByText("expired99")).toBeVisible();
      await userEvent.click(
        screen.getByRole("button", { name: "Hide 1 unavailable account", exact: true }),
      );
      await expect.element(screen.getByText("expired99")).not.toBeInTheDocument();
    } finally {
      setTheme(previousTheme);
      setAppearanceMode(previousMode);
    }
  });
});

it("suppresses stale and failed quota predictions while keeping last readings visible", async () => {
  using _locale = testUiLocale("zh-CN");
  const provider = managedChatGpt("sample", "Sample quota");
  const limit = {
    checkedAt,
    windows: [
      {
        id: "weekly",
        kind: "weekly" as const,
        label: "Weekly",
        usedPercent: 90,
        windowDurationMins: 10080,
        resetsAt: "2026-10-26T16:00:00.000Z",
      },
    ],
  };
  for (const unavailable of [undefined, { reason: "probeFailed" as const }]) {
    const presentations = new Map([
      [
        EnvironmentId.make("desk"),
        {
          entry: { target: { label: "Desk" } },
          serverConfig: {
            providers: [
              { ...provider, usageLimits: { ...limit, ...(unavailable ? { unavailable } : {}) } },
            ],
          },
        },
      ],
    ]);
    await using screen = await render(
      <UsageLimitsPooled presentations={presentations} now={Date.parse(checkedAt) + 600001} />,
    );
    const text = screen.container.textContent;
    expect(text).toContain("暂不预测");
    expect(text).not.toContain("部分额度按当前速度会提前用完");
    expect(text).not.toContain("充足");
  }
});

it("gives each Claude login its own card, titled by its instance name", async () => {
  using _theme = classicTheme();
  const claude = (instanceId: string, displayName: string, email: string, used: number) => ({
    ...managedChatGpt(instanceId, displayName),
    driver: ProviderDriverKind.make("claudeAgent"),
    auth: { status: "authenticated" as const, email },
    usageLimits: {
      checkedAt,
      windows: [
        {
          id: "seven_day",
          kind: "weekly" as const,
          label: "Weekly",
          usedPercent: used,
          windowDurationMins: 10080,
          resetsAt: "2026-10-27T16:00:00.000Z",
        },
      ],
    },
  });
  const presentations = new Map([
    [
      EnvironmentId.make("desk"),
      {
        entry: { target: { label: "Desk" } },
        serverConfig: {
          providers: [
            claude("claude-pro2", "Claude 小号 Pro", "a@example.invalid", 10),
            claude("claude-pro3", "Claude 小号 3", "b@example.invalid", 60),
          ],
        },
      },
    ],
  ]);
  await using screen = await render(
    <UsageLimitsPooled presentations={presentations} now={Date.parse(checkedAt)} />,
  );
  const cards = [...screen.container.querySelectorAll<HTMLElement>("[data-usage-card]")];
  const titles = cards.map((card) => card.querySelector("h2")?.textContent ?? "");
  expect(titles.filter((title) => title.startsWith("Claude 小号 Pro"))).toHaveLength(1);
  expect(titles.filter((title) => title.startsWith("Claude 小号 3"))).toHaveLength(1);
  expect(cards.filter((card) => card.id.startsWith("usage-limit-claudeAgent:"))).toHaveLength(2);
  const timeline = cards.map((card) => card.textContent ?? "").join("");
  expect(timeline).toContain("Claude 小号 3Lowest remaining 40%");
  expect(timeline).toContain("Claude 小号 ProLowest remaining 90%");
});

it("keeps the reset timeline readable and full-width under non-default dark themes", async () => {
  await page.viewport(1280, 900);
  const previousTheme = readThemePreference();
  const previousMode = readAppearanceModePreference(previousTheme);
  try {
    setTheme("harbor");
    setAppearanceMode("dark");
    const claude: ServerProvider = {
      ...managedChatGpt("claude-main", "Claude"),
      driver: ProviderDriverKind.make("claudeAgent"),
      auth: { status: "authenticated", email: "a@example.invalid" },
      usageLimits: {
        checkedAt,
        windows: [
          {
            id: "five_hour",
            kind: "session",
            label: "5-hour",
            usedPercent: 41,
            windowDurationMins: 300,
            resetsAt: "2026-10-25T19:50:00.000Z",
          },
          {
            id: "seven_day",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 90,
            windowDurationMins: 10080,
            resetsAt: "2026-10-28T16:00:00.000Z",
          },
        ],
      },
    };
    const grokMissing: ServerProvider = {
      ...managedChatGpt("grok-1", "Grok"),
      driver: ProviderDriverKind.make("grok"),
      usageLimits: undefined,
    };
    const presentations = new Map([
      [
        EnvironmentId.make("desk"),
        {
          entry: { target: { label: "Desk" } },
          serverConfig: { providers: [claude, grokMissing] },
        },
      ],
    ]);
    await using screen = await render(
      <div style={{ width: 1120 }} className="bg-background p-4 text-foreground">
        <UsageLimitsPooled presentations={presentations} now={Date.parse(checkedAt)} />
      </div>,
    );
    const grid = screen.container.querySelector<HTMLElement>("[data-usage-limit-grid]")!;
    const missing = screen.container.querySelector<HTMLElement>("[data-usage-no-reading]")!;
    const calendar = screen.container.querySelector<HTMLElement>("[data-reset-calendar]")!;
    const timelineCard = calendar.querySelector<HTMLElement>(".usage-reset-timeline")!;
    const todayRect = calendar.querySelector<SVGRectElement>("[data-timeline-today]")!;
    const gridBox = grid.getBoundingClientRect();
    const missingBox = missing.getBoundingClientRect();
    const calendarBox = calendar.getBoundingClientRect();

    expect(Math.abs(missingBox.width - gridBox.width)).toBeLessThanOrEqual(2);
    expect(Math.abs(calendarBox.width - gridBox.width)).toBeLessThanOrEqual(2);
    expect(calendarBox.top).toBeGreaterThanOrEqual(missingBox.bottom);

    const todayFill = getComputedStyle(todayRect).fill;
    expect(todayFill).not.toBe("rgb(0, 0, 0)");

    const cardBg = getComputedStyle(timelineCard).backgroundColor;
    const texts = [...calendar.querySelectorAll<SVGTextElement>("svg text")];
    expect(texts.length).toBeGreaterThan(0);
    for (const node of texts) {
      const fill = getComputedStyle(node).fill;
      expect(fill).not.toBe("rgb(0, 0, 0)");
      expect(wcagContrast(fill, cardBg)).toBeGreaterThanOrEqual(3);
    }
    const providerLabel = calendar.querySelector<SVGTextElement>(".usage-timeline-provider")!;
    expect(providerLabel.getBoundingClientRect().right).toBeLessThanOrEqual(
      todayRect.getBoundingClientRect().left,
    );
  } finally {
    setTheme(previousTheme);
    setAppearanceMode(previousMode);
  }
});
