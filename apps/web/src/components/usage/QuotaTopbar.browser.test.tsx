import { EnvironmentId, ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import "~/index.css";
import { applyThemePalette } from "~/themePalette";
import { QuotaTopbarView, SidebarQuotaSummaryCardView } from "./QuotaTopbar";
import {
  DEFAULT_QUOTA_PREFERENCES,
  CODEX_QUOTA_POOL_ID,
  QUOTA_PREFERENCES_KEY,
  QuotaPreferencesSchema,
  SIDEBAR_QUOTA_COLLAPSED_KEY,
  buildSidebarQuotaCards,
  buildSidebarQuotaSummaryRows,
  codexQuotaPool,
  type QuotaAccount,
  type QuotaPreferences,
} from "./quotaTopbarModel";

const now = Date.parse("2026-10-24T12:00:00Z");
const accounts: readonly QuotaAccount[] = ["Codex", "Claude", "Gemini", "Cursor", "Grok"].map(
  (label, i) => ({
    id: String(i),
    label,
    title: label,
    name: "",
    instances: [],
    driver: ProviderDriverKind.make(["codex", "claudeAgent", "antigravity", "cursor", "grok"][i]!),
    alias: "1",
    connected: true,
    failed: false,
    limits: {
      checkedAt: new Date(now).toISOString(),
      windows: [
        {
          id: "short",
          kind: "session",
          label: "5h",
          usedPercent: 28,
          windowDurationMins: 300,
          resetsAt: new Date(now + 3600000).toISOString(),
        },
        {
          id: "week",
          kind: "weekly",
          label: "Week",
          usedPercent: 38,
          resetsAt: new Date(now + 86400000).toISOString(),
        },
      ],
    },
  }),
);
const noop = () => {};
function quotaTheme(themeId: string | null) {
  const root = document.documentElement;
  const previous = root.getAttribute("data-theme-id");
  if (themeId === null) root.removeAttribute("data-theme-id");
  else root.setAttribute("data-theme-id", themeId);
  return {
    [Symbol.dispose]() {
      if (previous === null) root.removeAttribute("data-theme-id");
      else root.setAttribute("data-theme-id", previous);
    },
  };
}
function Harness({
  refresh = noop,
  usage = noop,
  fresh = accounts,
}: {
  readonly refresh?: (automatic: boolean) => void;
  readonly usage?: () => void;
  readonly fresh?: readonly QuotaAccount[];
}) {
  const [prefs, set] = useState(DEFAULT_QUOTA_PREFERENCES);
  return (
    <div style={{ containerType: "inline-size", containerName: "quota-header", width: "100%" }}>
      <QuotaTopbarView
        accounts={fresh}
        now={now}
        preferences={prefs}
        onPreferences={set}
        onRefresh={refresh}
        onUsage={usage}
      />
    </div>
  );
}
function Persisted() {
  const [prefs, set] = useLocalStorage(
    QUOTA_PREFERENCES_KEY,
    DEFAULT_QUOTA_PREFERENCES,
    QuotaPreferencesSchema,
  );
  return (
    <QuotaTopbarView
      accounts={accounts}
      now={now}
      preferences={prefs}
      onPreferences={set}
      onRefresh={() => {}}
      onUsage={() => {}}
    />
  );
}
const twoClaude: readonly QuotaAccount[] = [
  ["pro2", "Claude 小号 Pro 的一个特别长的实例名称用来检验省略显示", 10],
  ["pro3", "Claude 小号 3", 60],
].map(([instance, name, used], index) => ({
  ...accounts[1]!,
  id: String(instance),
  title: String(name),
  name: String(name),
  alias: `${index + 1} · ${name}`,
  instances: [{ environmentId: "env" as never, instanceId: String(instance) as never }],
  limits: {
    ...accounts[1]!.limits!,
    windows: accounts[1]!.limits!.windows.map((window) => ({
      ...window,
      usedPercent: Number(used),
    })),
  },
}));
function Following({
  current,
}: {
  readonly current: { environmentId: string; instanceId: string } | null;
}) {
  const [prefs, set] = useState<QuotaPreferences>({
    ...DEFAULT_QUOTA_PREFERENCES,
    pinsEdited: true,
    pins: ["pro2"],
  });
  return (
    <div style={{ containerType: "inline-size", containerName: "quota-header", width: "100%" }}>
      <QuotaTopbarView
        accounts={twoClaude}
        current={current}
        now={now}
        preferences={prefs}
        onPreferences={set}
        onRefresh={() => {}}
        onUsage={() => {}}
      />
    </div>
  );
}
describe("quota topbar interactions", () => {
  it("uses one concise Quota label and preserves actual names for mixed windows", async () => {
    using _theme = quotaTheme(null);
    await page.viewport(1440, 900);
    await using screen = await render(<Harness />);
    await expect.element(screen.getByRole("button", { name: "Quota", exact: true })).toBeVisible();
    expect(screen.container.querySelectorAll("[data-quota-id] [data-compact]").length).toBe(3);
    await screen.getByRole("button", { name: "View quotas" }).click();
    await page.getByRole("button", { name: "Customize", exact: true }).click();
    const shortWindow = page
      .getByRole("group", { name: "Quota window Codex · 1" })
      .getByRole("button", { name: "5h · 72%", exact: true });
    await shortWindow.click();
    await expect.element(shortWindow).toHaveAttribute("aria-pressed", "true");
    await expect.element(screen.getByRole("button", { name: "Quota", exact: true })).toBeVisible();
    expect(screen.container.querySelector('[data-quota-id="0"]')?.textContent).toContain("5h");
    expect(screen.container.querySelector('[data-quota-id="1"]')?.textContent).toContain("wk");
  });
  it("grows the panel out of the chip that opened it", async () => {
    await page.viewport(1440, 900);
    await using screen = await render(<Harness />);
    const first = screen.container.querySelector<HTMLElement>('[data-quota-id="0"]')!;
    const last = screen.container.querySelector<HTMLElement>('[data-quota-id="2"]')!;
    first.click();
    const popup = await vi.waitFor(() => {
      const node = document.querySelector<HTMLElement>("[data-liquid-quota-popup]");
      expect(node?.style.transformOrigin).toMatch(/^\d+px -16px$/);
      return node!;
    });
    const fromFirst = parseInt(popup.style.transformOrigin, 10);
    await userEvent.keyboard("{Escape}");
    last.click();
    await vi.waitFor(() =>
      expect(parseInt(popup.style.transformOrigin, 10)).toBeGreaterThan(fromFirst),
    );
  });
  it("shows each window's reset time exactly once, without expanding", async () => {
    using _theme = quotaTheme(null);
    await page.viewport(1440, 900);
    await using screen = await render(<Harness />);
    await screen.getByRole("button", { name: "View quotas" }).click();
    const claude = document.querySelector('[role="group"][aria-label="Claude · 1 quota"]')!;
    expect(claude.querySelectorAll("[data-quota-window]")).toHaveLength(2);
    const stamps = [...claude.querySelectorAll("small")].map((e) => e.textContent ?? "");
    const times = stamps.join(" ").match(/\d{2}:\d{2}/g) ?? [];
    expect(times).toHaveLength(2);
    expect(new Set(times).size).toBe(2);
    expect(claude.textContent).not.toMatch(/Resets/);
  });
  it("keeps unavailable distinct from zero and shows cached values with their read time", async () => {
    using _theme = quotaTheme(null);
    await page.viewport(1440, 900);
    const fresh = accounts.map((account, index) =>
      index === 0
        ? { ...account, connected: false }
        : index === 1
          ? { ...account, limits: undefined }
          : account,
    );
    await using screen = await render(<Harness fresh={fresh} />);
    const cached = screen.container.querySelector('[data-quota-id="0"]');
    expect(cached?.textContent).toContain("62%");
    expect(cached?.textContent).not.toMatch(/Readings expired/);
    expect(cached?.hasAttribute("data-stale")).toBe(true);
    expect(cached?.getAttribute("aria-label")).toMatch(/Cached \d{1,2}:\d{2}.* 62%/);
    await screen.getByRole("button", { name: "View quotas" }).click();
    await page.getByRole("button", { name: "All 5 sources" }).click();
    await expect
      .element(page.getByRole("group", { name: "Claude · 1 quota" }))
      .toMatchTextContent(/unavailable/i);
    await expect
      .element(page.getByRole("group", { name: "Claude · 1 quota" }))
      .not.toMatchTextContent(/0%/);
  });

  it("chooses windows, orders pins, enforces four items, and retains a usable empty entry", async () => {
    using _theme = quotaTheme(null);
    await page.viewport(1440, 900);
    await using screen = await render(<Harness />);
    await screen.getByRole("button", { name: "View quotas" }).click();
    await page.getByRole("button", { name: "Customize", exact: true }).click();
    const shortWindow = page
      .getByRole("group", { name: "Quota window Codex · 1" })
      .getByRole("button", { name: "5h · 72%", exact: true });
    await shortWindow.click();
    await expect.element(shortWindow).toHaveAttribute("aria-pressed", "true");
    await vi.waitFor(() =>
      expect(screen.container.querySelector('[data-quota-id="0"]')?.textContent).toContain("72%"),
    );
    await page.getByRole("button", { name: "Move up Claude · 1" }).click();
    expect(
      [...screen.container.querySelectorAll("[data-quota-id]")].map((e) =>
        e.getAttribute("data-quota-id"),
      ),
    ).toEqual(["1", "0", "2"]);
    await expect
      .element(page.getByRole("switch", { name: "Sort by remaining quota" }))
      .not.toBeChecked();
    await page.getByRole("checkbox", { name: /Pin Cursor.*Account 1/ }).click();
    await page.getByRole("checkbox", { name: /Pin Grok.*Account 1/ }).click();
    await expect
      .element(page.getByRole("status"))
      .toHaveTextContent("Unpin an item before adding a fifth.");
    await page.getByRole("switch", { name: "Show provider names" }).click();
    expect(screen.container.querySelectorAll("[data-quota-name]").length).toBe(0);
    for (const label of ["Codex", "Claude", "Gemini", "Cursor"])
      await page.getByRole("checkbox", { name: new RegExp(`Pin ${label}.*Account 1`) }).click();
    await page.getByRole("button", { name: "Finish setup", exact: true }).click();
    expect(screen.container.querySelectorAll("[data-quota-id]").length).toBe(0);
    await expect.element(screen.getByRole("button", { name: "View quotas" })).toBeVisible();
  });
  it("persists explicit hidden pins and selected windows through remount", async () => {
    using _theme = quotaTheme(null);
    localStorage.removeItem(QUOTA_PREFERENCES_KEY);
    try {
      await using screen = await render(<Persisted />);
      await screen.getByRole("button", { name: "View quotas" }).click();
      await page.getByRole("button", { name: "Customize", exact: true }).click();
      const shortWindow = page
        .getByRole("group", { name: "Quota window Codex · 1" })
        .getByRole("button", { name: "5h · 72%", exact: true });
      await shortWindow.click();
      await expect.element(shortWindow).toHaveAttribute("aria-pressed", "true");
      await page.getByRole("checkbox", { name: /Pin Claude.*Account 1/ }).click();
      await screen.rerender(<div />);
      await screen.rerender(<Persisted />);
      expect(screen.container.querySelector('[data-quota-id="0"]')?.textContent).toContain("72%");
      expect(screen.container.querySelector('[data-quota-id="1"]')).toBeNull();
    } finally {
      localStorage.removeItem(QUOTA_PREFERENCES_KEY);
    }
  });
  it("handles fresh snapshot objects during twelve route-like rerenders without discarding an open panel", async () => {
    using _theme = quotaTheme(null);
    await using screen = await render(<Harness />);
    await screen.getByRole("button", { name: "View quotas" }).click();
    for (let i = 0; i < 12; i++)
      await screen.rerender(
        <Harness
          fresh={accounts.map((a) => ({
            ...a,
            limits: { ...a.limits!, windows: [...a.limits!.windows] },
          }))}
        />,
      );
    await expect.element(page.getByText("Remaining · resets")).toBeVisible();
    await page.getByRole("button", { name: "All 5 sources" }).click();
    await expect.element(page.getByRole("group", { name: "Grok · 1 quota" })).toBeVisible();
  });
  it.each([390, 1440])(
    "fits viewport %i and exposes full usage without a generated task",
    async (width) => {
      using _theme = quotaTheme(null);
      await page.viewport(width, 900);
      const refresh = vi.fn(),
        usage = vi.fn();
      await using screen = await render(<Harness refresh={refresh} usage={usage} />);
      expect(refresh).not.toHaveBeenCalled();
      expect(screen.container.scrollWidth).toBeLessThanOrEqual(screen.container.clientWidth);
      await screen.getByRole("button", { name: "View quotas" }).click();
      // The automatic probe waits for the open animation to settle.
      await vi.waitFor(() => expect(refresh).toHaveBeenCalledWith(true));
      const rect = document.querySelector('[data-slot="popover-popup"]')!.getBoundingClientRect();
      expect(rect.right).toBeLessThanOrEqual(width);
      expect(rect.left).toBeGreaterThanOrEqual(0);
      await page.getByRole("button", { name: "Full usage and costs" }).click();
      expect(usage).toHaveBeenCalledOnce();
    },
  );
  it("collapses quota chips into a compact pill on 390px phones so chat titles keep room", async () => {
    using _theme = quotaTheme(null);
    await page.viewport(390, 844);
    await using screen = await render(<Harness />);
    const chips = screen.container.querySelector<HTMLElement>('[class*="quota-chips"]')!;
    const topbar = screen.container.querySelector<HTMLElement>("[data-quota-topbar]")!;
    expect(getComputedStyle(chips).display).toBe("none");
    expect(topbar.getBoundingClientRect().width).toBeLessThanOrEqual(96);
    await expect.element(screen.getByRole("button", { name: "Quota", exact: true })).toBeVisible();
    await screen.getByRole("button", { name: "View quotas" }).click();
    await expect.element(page.getByText("Remaining · resets")).toBeVisible();
  });
});

it("uses remaining quota arcs and the Apple 30 percent threshold without changing other themes", async () => {
  const fresh = accounts.slice(0, 4).map((account, index) => ({
    ...account,
    limits:
      index === 3
        ? undefined
        : {
            ...account.limits!,
            windows: account.limits!.windows.map((window) => ({
              ...window,
              usedPercent: [100, 70, 69][index]!,
            })),
          },
  }));
  const root = document.documentElement;
  const before = root.getAttribute("data-theme-id");
  const beforeStyle = root.getAttribute("style");
  await using screen = await render(
    <QuotaTopbarView
      accounts={fresh}
      now={now}
      preferences={{
        ...DEFAULT_QUOTA_PREFERENCES,
        pinsEdited: true,
        pins: ["0", "1", "2", "3"],
        sortByRemaining: false,
      }}
      onPreferences={noop}
      onRefresh={noop}
      onUsage={noop}
    />,
  );
  const rings = [
    ...screen.container.querySelectorAll<HTMLElement>("[data-quota-id] [data-compact]"),
  ];
  const baseline = rings.map((ring) => getComputedStyle(ring).backgroundImage);
  try {
    applyThemePalette("apple", "light");
    expect(rings.map((ring) => ring.style.getPropertyValue("--quota-progress"))).toEqual([
      "0%",
      "30%",
      "31%",
      "0%",
    ]);
    expect(rings.map((ring) => ring.hasAttribute("data-apple-low"))).toEqual([
      true,
      true,
      false,
      false,
    ]);
    expect(rings[3]!.hasAttribute("data-remaining")).toBe(false);
    expect(getComputedStyle(rings[1]!).backgroundImage).toContain("30%");
    expect(getComputedStyle(rings[2]!).backgroundImage).toContain("52, 199, 89");
  } finally {
    if (beforeStyle === null) root.removeAttribute("style");
    else root.setAttribute("style", beforeStyle);
    if (before === null) root.removeAttribute("data-theme-id");
    else root.setAttribute("data-theme-id", before);
  }
  expect(rings.map((ring) => getComputedStyle(ring).backgroundImage)).toEqual(baseline);
});

it("tells two logins of one driver apart, follows the open thread's login and falls back to the pins", async () => {
  using _theme = quotaTheme(null);
  await page.viewport(1440, 900);
  await using screen = await render(<Following current={null} />);
  const chips = () => [...screen.container.querySelectorAll("[data-quota-id]")];
  expect(chips().map((chip) => chip.getAttribute("data-quota-id"))).toEqual(["pro2"]);
  expect(chips()[0]!.getAttribute("aria-label")).toContain("Claude 小号 Pro 的一个特别长");
  expect(chips()[0]!.getAttribute("aria-label")).toContain("Claude");
  const name = chips()[0]!.querySelector<HTMLElement>("[data-quota-name]")!;
  expect(name.scrollWidth).toBeGreaterThan(name.clientWidth);
  await screen.rerender(<Following current={{ environmentId: "env", instanceId: "pro3" }} />);
  expect(chips().map((chip) => chip.getAttribute("data-quota-id"))).toEqual(["pro3", "pro2"]);
  expect(chips()[0]!.hasAttribute("data-current")).toBe(true);
  expect(chips()[0]!.textContent).toContain("40%");
  expect(chips()[1]!.hasAttribute("data-current")).toBe(false);
  await screen.rerender(<Following current={{ environmentId: "env", instanceId: "pro2" }} />);
  expect(chips().map((chip) => chip.getAttribute("data-quota-id"))).toEqual(["pro2"]);
  expect(chips()[0]!.hasAttribute("data-current")).toBe(true);
  await screen.rerender(<Following current={{ environmentId: "env", instanceId: "gone" }} />);
  expect(chips().map((chip) => chip.getAttribute("data-quota-id"))).toEqual(["pro2"]);
  expect(chips()[0]!.hasAttribute("data-current")).toBe(false);
  await screen.rerender(<Following current={{ environmentId: "env", instanceId: "pro3" }} />);
  await screen.getByRole("button", { name: "View quotas" }).click();
  await page.getByRole("button", { name: "Customize", exact: true }).click();
  await page.getByRole("switch", { name: "Follow the open thread's account" }).click();
  expect(chips().map((chip) => chip.getAttribute("data-quota-id"))).toEqual(["pro2"]);
});

it("keeps Claude's balance visible in Apple mode and switches the focused row", async () => {
  await page.viewport(1280, 720);
  const v9Accounts: readonly QuotaAccount[] = [
    {
      ...accounts[0]!,
      id: "codex",
      title: "Codex",
      alias: "ChatGPT Pro",
      limits: {
        checkedAt: new Date(now).toISOString(),
        windows: [
          {
            id: "week",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 95,
            resetsAt: new Date(now + 86_400_000).toISOString(),
          },
        ],
      },
    },
    {
      ...accounts[1]!,
      id: "claude",
      title: "Claude 小号 3",
      alias: "Claude Pro",
      limits: {
        checkedAt: new Date(now).toISOString(),
        windows: [
          {
            id: "week",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 55,
            resetsAt: new Date(now + 86_400_000).toISOString(),
          },
        ],
      },
    },
  ];
  const root = document.documentElement;
  const before = root.getAttribute("data-theme-id");
  const beforeStyle = root.getAttribute("style");
  try {
    applyThemePalette("apple", "light");
    await using screen = await render(
      <div style={{ display: "flex", justifyContent: "flex-end", width: "100%" }}>
        <Harness fresh={v9Accounts} />
      </div>,
    );
    const codexChip = screen.container.querySelector<HTMLButtonElement>('[data-quota-id="codex"]')!;
    const claudeChip = screen.container.querySelector<HTMLButtonElement>(
      '[data-quota-id="claude"]',
    )!;
    const codexVal = codexChip.querySelector<HTMLElement>('[class*="quota-chip-value"]')!;
    const claudeVal = claudeChip.querySelector<HTMLElement>('[class*="quota-chip-value"]')!;
    expect(getComputedStyle(codexVal).display).not.toBe("none");
    expect(getComputedStyle(claudeVal).display).not.toBe("none");

    codexChip.click();
    const popup = await vi.waitFor(() => {
      const node = document.querySelector<HTMLElement>("[data-liquid-quota-popup]");
      expect(node?.hasAttribute("data-open")).toBe(true);
      expect(node?.style.transformOrigin).toMatch(/^\d+px -16px$/);
      return node!;
    });
    const codexOrigin = parseInt(popup.style.transformOrigin, 10);
    expect(popup.querySelector("[data-focused]")?.getAttribute("aria-label")).toContain("Codex");

    // Clicking another chip while open switches focus & origin without closing.
    claudeChip.click();
    await vi.waitFor(() => {
      expect(popup.hasAttribute("data-open")).toBe(true);
      expect(popup.querySelector("[data-focused]")?.getAttribute("aria-label")).toContain(
        "Claude 小号 3",
      );
      // Chips sort by remaining quota, so compare against where the chips actually sit.
      const claudeRight =
        claudeChip.getBoundingClientRect().left > codexChip.getBoundingClientRect().left;
      const claudeOriginNow = parseInt(popup.style.transformOrigin, 10);
      if (claudeRight) expect(claudeOriginNow).toBeGreaterThan(codexOrigin);
      else expect(claudeOriginNow).toBeLessThan(codexOrigin);
    });

    // Clicking the active chip closes cleanly while preserving transform-origin.
    const claudeOrigin = popup.style.transformOrigin;
    claudeChip.click();
    await vi.waitFor(() => {
      expect(popup.hasAttribute("data-open")).toBe(false);
    });
    expect(popup.style.transformOrigin).toBe(claudeOrigin);
  } finally {
    if (beforeStyle === null) root.removeAttribute("style");
    else root.setAttribute("style", beforeStyle);
    if (before === null) root.removeAttribute("data-theme-id");
    else root.setAttribute("data-theme-id", before);
  }
});

it("opens the Codex pool from the two-window chip and keeps the narrow quota entry", async () => {
  await page.viewport(900, 700);
  const environmentId = EnvironmentId.make("env");
  const providers = ["Codex Team", "Codex Plus"].map((displayName, index) => ({
    instanceId: ProviderInstanceId.make(`codex-${index}`),
    displayName,
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    continuation: { groupKey: "shared-codex" },
    installed: true,
    version: null,
    status: "ready" as const,
    auth: { status: "authenticated" as const },
    checkedAt: new Date(now).toISOString(),
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: accounts[0]!.limits,
  }));
  const codexPool = codexQuotaPool(
    new Map([
      [
        environmentId,
        {
          entry: { target: { label: "Test" } },
          connection: { phase: "connected" },
          serverConfig: { providers },
        },
      ],
    ]),
    environmentId,
    providers[0]!.instanceId,
    now,
  )!;
  const view = (width: number) => (
    <div style={{ containerType: "inline-size", containerName: "quota-header", width }}>
      <QuotaTopbarView
        accounts={[codexPool.account, accounts[1]!]}
        codexPool={codexPool}
        current={{ environmentId, instanceId: providers[0]!.instanceId }}
        now={now}
        preferences={DEFAULT_QUOTA_PREFERENCES}
        onPreferences={noop}
        onRefresh={noop}
        onUsage={noop}
      />
    </div>
  );
  await using screen = await render(view(700));
  using _theme = quotaTheme("stardust");
  const pool = screen.getByRole("button", {
    name: /Codex smart account pool · 5 hours 72% · This week 62%/,
  });
  expect(
    screen.container.querySelectorAll(`[data-quota-id="${CODEX_QUOTA_POOL_ID}"]`),
  ).toHaveLength(1);
  await pool.click();
  await expect.element(screen.getByText("72%").first()).toBeVisible();
  const toggle = page.getByRole("button", { name: "Show 2 accounts", exact: true });
  await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
  await expect.element(screen.getByText("Codex Plus", { exact: true })).not.toBeInTheDocument();
  await toggle.click();
  await expect.element(screen.getByText("Primary account", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("Codex Plus", { exact: true })).toBeVisible();
  await expect
    .element(screen.getByText("Standby account", { exact: true }))
    .not.toBeInTheDocument();
  await page.getByRole("button", { name: "Hide 2 accounts", exact: true }).click();
  await expect.element(screen.getByText("Codex Plus", { exact: true })).not.toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
  await screen.rerender(view(320));
  await expect.element(pool).toBeVisible();
  await screen.getByRole("button", { name: "View quotas" }).click();
  await expect.element(screen.getByText("Codex Plus", { exact: true })).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Show 2 accounts", exact: true }).click();
  await expect.element(screen.getByText("Codex Plus", { exact: true })).toBeVisible();
  await screen.getByRole("button", { name: "Codex smart account pool", exact: true }).click();
  await expect.element(screen.getByText("Codex Plus", { exact: true })).toBeVisible();
});

it("shows Antigravity Gemini quota instead of exhausted third-party shared quota in the topbar", async () => {
  using _theme = quotaTheme(null);
  await page.viewport(1440, 900);
  const agyAccount: QuotaAccount = {
    ...accounts[2]!,
    id: "agy",
    label: "Antigravity",
    title: "Antigravity",
    driver: ProviderDriverKind.make("antigravity"),
    limits: {
      checkedAt: new Date(now).toISOString(),
      windows: [
        {
          id: "3p-weekly",
          kind: "weekly",
          label: "Claude & GPT (shared) · Weekly",
          usedPercent: 100,
          windowDurationMins: 10080,
          resetsAt: new Date(now + 86400000).toISOString(),
        },
        {
          id: "gemini-5h",
          kind: "session",
          label: "Gemini · 5-hour",
          usedPercent: 1,
          windowDurationMins: 300,
          resetsAt: new Date(now + 3600000).toISOString(),
        },
        {
          id: "gemini-weekly",
          kind: "weekly",
          label: "Gemini · Weekly",
          usedPercent: 19,
          windowDurationMins: 10080,
          resetsAt: new Date(now + 2 * 86400000).toISOString(),
        },
      ],
    },
  };
  await using screen = await render(<Harness fresh={[agyAccount, accounts[1]!]} />);
  const agyChip = screen.container.querySelector('[data-quota-id="agy"]')!;
  expect(agyChip.textContent).toContain("81%");
  expect(agyChip.textContent).toContain("Gemini · wk");
  expect(agyChip.textContent).not.toContain("Claude/GPT");
  expect(agyChip.hasAttribute("data-critical")).toBe(false);
});

describe("sidebar always-visible quota summary card", () => {
  function SidebarSummaryHarness({
    freshAccounts,
    codexPool = null,
    loading = false,
    onRefresh = noop,
    onOpenUsage = noop,
  }: {
    readonly freshAccounts: readonly QuotaAccount[];
    readonly codexPool?: ReturnType<typeof codexQuotaPool>;
    readonly loading?: boolean;
    readonly onRefresh?: (automatic: boolean) => void;
    readonly onOpenUsage?: () => void;
  }) {
    const [collapsed, setCollapsed] = useLocalStorage(
      SIDEBAR_QUOTA_COLLAPSED_KEY,
      false,
      Schema.Boolean,
    );
    const [open, setOpen] = useState(false);
    const cards = buildSidebarQuotaCards({ accounts: freshAccounts, codexPool, now });
    const rows = buildSidebarQuotaSummaryRows({ accounts: freshAccounts, codexPool, now });
    return (
      <div style={{ width: 224, padding: 8 }}>
        <SidebarQuotaSummaryCardView
          rows={rows}
          cards={cards}
          now={now}
          loading={loading}
          collapsed={collapsed}
          onCollapsedChange={setCollapsed}
          open={open}
          onOpenChange={setOpen}
          onRefresh={onRefresh}
          onOpenUsage={onOpenUsage}
          openOnHover={false}
        />
      </div>
    );
  }

  it("renders expanded progress bars by default, persists collapse without opening the popover, and opens full details on card click", async () => {
    using _theme = quotaTheme(null);
    localStorage.removeItem(SIDEBAR_QUOTA_COLLAPSED_KEY);
    await page.viewport(1280, 800);
    const environmentId = EnvironmentId.make("env");
    const codexProviders = ["Codex Team", "Codex Plus"].map((displayName, index) => ({
      instanceId: ProviderInstanceId.make(`codex-${index}`),
      displayName,
      driver: ProviderDriverKind.make("codex"),
      enabled: true,
      continuation: { groupKey: "shared-codex" },
      installed: true,
      version: null,
      status: "ready" as const,
      auth: { status: "authenticated" as const },
      checkedAt: new Date(now).toISOString(),
      models: [],
      slashCommands: [],
      skills: [],
      usageLimits: {
        checkedAt: new Date(now).toISOString(),
        windows: [
          {
            id: "primary",
            kind: "session" as const,
            label: "5h",
            usedPercent: 10,
            resetsAt: new Date(now + 3_600_000).toISOString(),
          },
          {
            id: "secondary",
            kind: "weekly" as const,
            label: "Week",
            usedPercent: 31,
            resetsAt: new Date(now + 86_400_000).toISOString(),
          },
        ],
      },
    }));
    const pool = codexQuotaPool(
      new Map([
        [
          environmentId,
          {
            entry: { target: { label: "Test" } },
            connection: { phase: "connected" },
            serverConfig: { providers: codexProviders },
          },
        ],
      ]),
      environmentId,
      codexProviders[0]!.instanceId,
      now,
    )!;
    const claudeLow: QuotaAccount = {
      ...accounts[1]!,
      id: "claude-low",
      title: "Claude",
      limits: {
        checkedAt: new Date(now).toISOString(),
        windows: [
          {
            id: "week",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 79,
            resetsAt: new Date(now + 86_400_000).toISOString(),
          },
        ],
      },
    };
    const geminiFull: QuotaAccount = {
      ...accounts[2]!,
      id: "agy-full",
      title: "Antigravity",
      label: "Antigravity",
      driver: ProviderDriverKind.make("antigravity"),
      limits: {
        checkedAt: new Date(now).toISOString(),
        windows: [
          {
            id: "gemini-weekly",
            kind: "weekly",
            label: "Gemini · Weekly",
            usedPercent: 0,
            resetsAt: new Date(now + 86_400_000).toISOString(),
          },
        ],
      },
    };
    const onRefresh = vi.fn();
    const onOpenUsage = vi.fn();

    try {
      await using screen = await render(
        <SidebarSummaryHarness
          freshAccounts={[pool.account, claudeLow, geminiFull]}
          codexPool={pool}
          onRefresh={onRefresh}
          onOpenUsage={onOpenUsage}
        />,
      );

      const summary = screen.container.querySelector<HTMLElement>("[data-sidebar-quota-summary]")!;
      expect(summary.getAttribute("data-collapsed")).toBe("false");
      expect(summary.querySelectorAll("[data-sidebar-quota-row]")).toHaveLength(3);
      expect(summary.querySelector('[data-sidebar-quota-alert="warning"]')).not.toBeNull();
      expect(
        summary.querySelector('[data-sidebar-quota-row="codex-pool"] [data-sidebar-quota-count]')
          ?.textContent,
      ).toBe("2");
      expect(
        summary.querySelector('[data-sidebar-quota-row="codex-pool"] [data-sidebar-quota-value]')
          ?.textContent,
      ).toBe("69%");
      expect(
        summary.querySelector('[data-sidebar-quota-row="claude-low"] [data-sidebar-quota-value]')
          ?.textContent,
      ).toBe("21%");
      expect(summary.querySelector('[data-sidebar-quota-row="agy-full"]')?.textContent).toContain(
        "Gemini",
      );
      expect(
        summary.querySelector('[data-sidebar-quota-row="agy-full"] [data-sidebar-quota-value]')
          ?.textContent,
      ).toBe("100%");

      // Collapsing toggles to the compact strip without triggering the detail popover.
      await screen.getByRole("button", { name: "Collapse", exact: true }).click();
      expect(summary.getAttribute("data-collapsed")).toBe("true");
      expect(summary.querySelector("[data-sidebar-quota-collapsed-strip]")).not.toBeNull();
      expect(document.querySelector("[data-sidebar-quota-popup]")).toBeNull();
      expect(onRefresh).not.toHaveBeenCalled();

      // Persists collapsed preference across remount.
      await screen.rerender(<div />);
      await screen.rerender(
        <SidebarSummaryHarness
          freshAccounts={[pool.account, claudeLow, geminiFull]}
          codexPool={pool}
          onRefresh={onRefresh}
          onOpenUsage={onOpenUsage}
        />,
      );
      expect(
        screen.container
          .querySelector<HTMLElement>("[data-sidebar-quota-summary]")
          ?.getAttribute("data-collapsed"),
      ).toBe("true");

      // Clicking the card body opens the full detail popover with Codex accounts and usage link.
      screen.container.querySelector<HTMLButtonElement>("[data-sidebar-quota-trigger]")!.click();
      await expect
        .element(page.getByRole("button", { name: "Full usage and costs" }))
        .toBeVisible();
      expect(onRefresh).toHaveBeenCalledWith(true);
      await page.getByRole("button", { name: "Show 2 accounts", exact: true }).click();
      await expect.element(page.getByText("Codex Plus", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Full usage and costs" }).click();
      expect(onOpenUsage).toHaveBeenCalledOnce();
    } finally {
      localStorage.removeItem(SIDEBAR_QUOTA_COLLAPSED_KEY);
    }
  });

  it("renders static loading skeleton and empty usage link cleanly", async () => {
    using _theme = quotaTheme(null);
    const onOpenUsage = vi.fn();
    await using screen = await render(
      <SidebarSummaryHarness freshAccounts={[]} loading onOpenUsage={onOpenUsage} />,
    );
    expect(
      screen.container.querySelector("[data-sidebar-quota-summary]")?.getAttribute("data-state"),
    ).toBe("loading");

    await screen.rerender(
      <SidebarSummaryHarness freshAccounts={[]} loading={false} onOpenUsage={onOpenUsage} />,
    );
    const emptyButton = screen.getByRole("button", { name: "Open usage" });
    await expect.element(emptyButton).toBeVisible();
    await emptyButton.click();
    expect(onOpenUsage).toHaveBeenCalledOnce();
  });
});
