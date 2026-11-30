import { PrimaryConnectionTarget } from "@t3tools/client-runtime/connection";
import { EnvironmentId, ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const sessionMocks = vi.hoisted(() => ({
  readPreparedConnection: vi.fn(),
}));

vi.mock("../../state/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../state/session")>();
  return {
    ...actual,
    readPreparedConnection: (environmentId: EnvironmentId) =>
      sessionMocks.readPreparedConnection(environmentId) ??
      actual.readPreparedConnection(environmentId),
  };
});
import { render } from "../../../test/render";
import { testUiLocale } from "../../../test/uiLocale";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import "~/index.css";
import { applyThemePalette } from "~/themePalette";
import { QuotaTopbarView, SidebarQuotaSummaryCardView } from "./QuotaTopbar";
import {
  CODEX_QUOTA_POOL_ID,
  DEFAULT_QUOTA_PREFERENCES,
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
    instances: [{ environmentId: "env" as never, instanceId: `inst-${i}` as never }],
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
  current = null,
}: {
  readonly refresh?: (automatic: boolean) => void;
  readonly usage?: () => void;
  readonly fresh?: readonly QuotaAccount[];
  readonly current?: { readonly environmentId: string; readonly instanceId: string } | null;
}) {
  const [prefs, set] = useState(DEFAULT_QUOTA_PREFERENCES);
  return (
    <div style={{ containerType: "inline-size", containerName: "quota-header", width: "100%" }}>
      <QuotaTopbarView
        accounts={fresh}
        current={current}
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

describe("quota topbar single-line interactions", () => {
  it("renders a single frameless line for the active provider and opens full multi-provider details on click", async () => {
    using _theme = quotaTheme(null);
    await page.viewport(1440, 900);
    await using screen = await render(
      <Harness current={{ environmentId: "env", instanceId: "inst-2" }} />,
    );

    // Topbar renders only one lightweight provider line instead of three crowded capsules.
    const triggers = [...screen.container.querySelectorAll<HTMLButtonElement>("[data-quota-id]")];
    expect(triggers).toHaveLength(1);
    const trigger = triggers[0]!;
    expect(trigger.getAttribute("data-quota-id")).toBe("2");
    expect(trigger.hasAttribute("data-current")).toBe(true);
    expect(trigger.textContent).toContain("Gemini");
    expect(trigger.textContent).toContain("62%");

    trigger.click();
    const popup = await vi.waitFor(() => {
      const node = document.querySelector<HTMLElement>("[data-liquid-quota-popup]");
      expect(node?.hasAttribute("data-open")).toBe(true);
      expect(node?.style.transformOrigin).toMatch(/^\d+px -16px$/);
      return node!;
    });

    // The popover displays all quota-capable providers, with the active provider focused.
    expect(popup.querySelector('[role="group"][aria-label="Codex · 1 quota"]')).not.toBeNull();
    expect(popup.querySelector('[role="group"][aria-label="Claude · 1 quota"]')).not.toBeNull();
    expect(popup.querySelector('[role="group"][aria-label="Gemini · 1 quota"]')).not.toBeNull();
    expect(popup.querySelector("[data-focused]")?.getAttribute("aria-label")).toContain("Gemini");

    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => {
      expect(popup.hasAttribute("data-open")).toBe(false);
    });
  });

  it("formats Chinese single-line copy cleanly as 'Gemini 剩 56%'", async () => {
    using _theme = quotaTheme(null);
    using _locale = testUiLocale("zh-CN");
    await page.viewport(1440, 900);
    const gemini56: QuotaAccount = {
      ...accounts[2]!,
      id: "agy-56",
      label: "Antigravity",
      title: "Antigravity",
      limits: {
        checkedAt: new Date(now).toISOString(),
        windows: [
          {
            id: "gemini-weekly",
            kind: "weekly",
            label: "Gemini · Weekly",
            usedPercent: 44,
            resetsAt: new Date(now + 86_400_000).toISOString(),
          },
        ],
      },
    };
    await using screen = await render(
      <Harness
        fresh={[accounts[0]!, accounts[1]!, gemini56]}
        current={{ environmentId: "env", instanceId: "inst-2" }}
      />,
    );
    const trigger = screen.container.querySelector<HTMLButtonElement>('[data-quota-id="agy-56"]')!;
    expect(trigger.textContent?.replace(/\s+/g, " ").trim()).toBe("Gemini 剩 56%");
  });

  it("shows each window's reset time exactly once inside the popover", async () => {
    using _theme = quotaTheme(null);
    await page.viewport(1440, 900);
    await using screen = await render(<Harness />);
    screen.container.querySelector<HTMLButtonElement>("[data-quota-id]")!.click();
    const claude = await vi.waitFor(() => {
      const node = document.querySelector('[role="group"][aria-label="Claude · 1 quota"]');
      expect(node).not.toBeNull();
      return node!;
    });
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
    const cached = screen.container.querySelector<HTMLButtonElement>('[data-quota-id="0"]')!;
    expect(cached.textContent).toContain("62%");
    expect(cached.textContent).not.toMatch(/Readings expired/);
    expect(cached.hasAttribute("data-stale")).toBe(true);
    expect(cached.getAttribute("aria-label")).toMatch(/Cached \d{1,2}:\d{2}.* 62%/);
    cached.click();
    await page.getByRole("button", { name: "All 5 sources" }).click();
    await expect
      .element(page.getByRole("group", { name: "Claude · 1 quota" }))
      .toMatchTextContent(/unavailable/i);
    await expect
      .element(page.getByRole("group", { name: "Claude · 1 quota" }))
      .not.toMatchTextContent(/0%/);
  });

  it("supports customizing windows, pin ordering, 4-pin cap, hiding names, and empty pin fallback", async () => {
    using _theme = quotaTheme(null);
    await page.viewport(1440, 900);
    await using screen = await render(<Harness />);
    screen.container.querySelector<HTMLButtonElement>("[data-quota-id]")!.click();
    await page.getByRole("button", { name: "Customize", exact: true }).click();

    const shortWindow = page
      .getByRole("group", { name: "Quota window Codex · 1" })
      .getByRole("button", { name: "5h · 72%", exact: true });
    await shortWindow.click();
    await expect.element(shortWindow).toHaveAttribute("aria-pressed", "true");
    // Now Claude (62%) is tighter than Codex (72%), so automatic mode picks Claude in the slim line.
    await vi.waitFor(() =>
      expect(screen.container.querySelector('[data-quota-id="1"]')?.textContent).toContain("62%"),
    );

    await page.getByRole("button", { name: "Move up Claude · 1" }).click();
    await expect
      .element(page.getByRole("switch", { name: "Sort by remaining quota" }))
      .not.toBeChecked();
    expect(screen.container.querySelector("[data-quota-id]")?.getAttribute("data-quota-id")).toBe(
      "1",
    );

    await page.getByRole("checkbox", { name: /Pin Cursor.*Account 1/ }).click();
    await page.getByRole("checkbox", { name: /Pin Grok.*Account 1/ }).click();
    await expect
      .element(page.getByRole("status"))
      .toHaveTextContent("Unpin an item before adding a fifth.");

    await page.getByRole("switch", { name: "Show provider names" }).click();
    expect(screen.container.querySelectorAll("[data-quota-name]").length).toBe(0);

    for (const label of ["Codex", "Claude", "Gemini", "Cursor"]) {
      await page.getByRole("checkbox", { name: new RegExp(`Pin ${label}.*Account 1`) }).click();
    }
    await page.getByRole("button", { name: "Finish setup", exact: true }).click();
    expect(screen.container.querySelectorAll("[data-quota-id]").length).toBe(0);
    await expect.element(screen.getByRole("button", { name: "View quotas" })).toBeVisible();
  });

  it("persists selected window and pin preferences across remount", async () => {
    using _theme = quotaTheme(null);
    localStorage.removeItem(QUOTA_PREFERENCES_KEY);
    try {
      await using screen = await render(<Persisted />);
      screen.container.querySelector<HTMLButtonElement>("[data-quota-id]")!.click();
      await page.getByRole("button", { name: "Customize", exact: true }).click();
      const shortWindow = page
        .getByRole("group", { name: "Quota window Codex · 1" })
        .getByRole("button", { name: "5h · 72%", exact: true });
      await shortWindow.click();
      await expect.element(shortWindow).toHaveAttribute("aria-pressed", "true");
      await page.getByRole("checkbox", { name: /Pin Claude.*Account 1/ }).click();
      await page.getByRole("checkbox", { name: /Pin Gemini.*Account 1/ }).click();
      await screen.rerender(<div />);
      await screen.rerender(<Persisted />);
      expect(screen.container.querySelector('[data-quota-id="0"]')?.textContent).toContain("72%");
    } finally {
      localStorage.removeItem(QUOTA_PREFERENCES_KEY);
    }
  });

  it("keeps the popover open across repeated snapshot rerenders", async () => {
    using _theme = quotaTheme(null);
    await using screen = await render(<Harness />);
    screen.container.querySelector<HTMLButtonElement>("[data-quota-id]")!.click();
    for (let i = 0; i < 12; i++) {
      await screen.rerender(
        <Harness
          fresh={accounts.map((a) => ({
            ...a,
            limits: { ...a.limits!, windows: [...a.limits!.windows] },
          }))}
        />,
      );
    }
    await expect.element(page.getByText("Remaining · resets")).toBeVisible();
    await page.getByRole("button", { name: "All 5 sources" }).click();
    await expect.element(page.getByRole("group", { name: "Grok · 1 quota" })).toBeVisible();
  });

  it.each([390, 1440])(
    "fits viewport %i without horizontal overflow and opens full usage",
    async (width) => {
      using _theme = quotaTheme(null);
      await page.viewport(width, 900);
      const refresh = vi.fn();
      const usage = vi.fn();
      await using screen = await render(<Harness refresh={refresh} usage={usage} />);
      expect(refresh).not.toHaveBeenCalled();
      expect(screen.container.scrollWidth).toBeLessThanOrEqual(screen.container.clientWidth);
      screen.container.querySelector<HTMLButtonElement>("[data-quota-id]")!.click();
      await vi.waitFor(() => expect(refresh).toHaveBeenCalledWith(true));
      const rect = document.querySelector('[data-slot="popover-popup"]')!.getBoundingClientRect();
      expect(rect.right).toBeLessThanOrEqual(width);
      expect(rect.left).toBeGreaterThanOrEqual(0);
      const list = document.querySelector<HTMLElement>("[data-quota-list]")!;
      expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth);
      expect(getComputedStyle(list).overflowX).toBe("hidden");
      await page.getByRole("button", { name: "Full usage and costs" }).click();
      expect(usage).toHaveBeenCalledOnce();
    },
  );

  it("marks critical alert only when remaining quota is at or below 15%", async () => {
    using _theme = quotaTheme("stardust");
    await page.viewport(1280, 720);
    const makeSingle = (usedPercent: number): readonly QuotaAccount[] => [
      {
        ...accounts[0]!,
        id: "codex-crit",
        limits: {
          checkedAt: new Date(now).toISOString(),
          windows: [
            {
              id: "week",
              kind: "weekly",
              label: "Weekly",
              usedPercent,
              resetsAt: new Date(now + 86_400_000).toISOString(),
            },
          ],
        },
      },
    ];
    await using screen = await render(<Harness fresh={makeSingle(84)} />);
    const at16 = screen.container.querySelector<HTMLButtonElement>('[data-quota-id="codex-crit"]')!;
    expect(at16.textContent).toContain("16%");
    expect(at16.hasAttribute("data-critical")).toBe(false);

    await screen.rerender(<Harness fresh={makeSingle(85)} />);
    const at15 = screen.container.querySelector<HTMLButtonElement>('[data-quota-id="codex-crit"]')!;
    expect(at15.hasAttribute("data-critical")).toBe(true);
    await vi.waitFor(() => expect(at15.textContent).toContain("15%"));
  });

  it("follows the open thread's login in the single topbar line and falls back to the pinned account", async () => {
    using _theme = quotaTheme(null);
    await page.viewport(1440, 900);
    await using screen = await render(<Following current={null} />);
    const chip = () => screen.container.querySelector<HTMLButtonElement>("[data-quota-id]")!;

    expect(chip().getAttribute("data-quota-id")).toBe("pro2");
    expect(chip().getAttribute("aria-label")).toContain("Claude 小号 Pro 的一个特别长");
    expect(chip().hasAttribute("data-current")).toBe(false);
    const name = chip().querySelector<HTMLElement>("[data-quota-name]")!;
    expect(name.scrollWidth).toBeGreaterThan(name.clientWidth);

    await screen.rerender(<Following current={{ environmentId: "env", instanceId: "pro3" }} />);
    expect(screen.container.querySelectorAll("[data-quota-id]")).toHaveLength(1);
    expect(chip().getAttribute("data-quota-id")).toBe("pro3");
    expect(chip().hasAttribute("data-current")).toBe(true);
    expect(chip().textContent).toContain("40%");

    await screen.rerender(<Following current={{ environmentId: "env", instanceId: "pro2" }} />);
    expect(chip().getAttribute("data-quota-id")).toBe("pro2");
    expect(chip().hasAttribute("data-current")).toBe(true);

    await screen.rerender(<Following current={{ environmentId: "env", instanceId: "gone" }} />);
    expect(chip().getAttribute("data-quota-id")).toBe("pro2");
    expect(chip().hasAttribute("data-current")).toBe(false);

    await screen.rerender(<Following current={{ environmentId: "env", instanceId: "pro3" }} />);
    chip().click();
    await page.getByRole("button", { name: "Customize", exact: true }).click();
    await page.getByRole("switch", { name: "Follow the open thread's account" }).click();
    expect(chip().getAttribute("data-quota-id")).toBe("pro2");
  });

  it("shows the single Codex pool line and expands all pool accounts plus other providers in the popover", async () => {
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
    const pool = codexQuotaPool(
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
          accounts={[pool.account, accounts[1]!]}
          codexPool={pool}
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
    const trigger = screen.getByRole("button", {
      name: /Codex smart account pool · 5 hours 72% · This week 62%/,
    });
    expect(
      screen.container.querySelectorAll(`[data-quota-id="${CODEX_QUOTA_POOL_ID}"]`),
    ).toHaveLength(1);
    await trigger.click();
    await expect.element(page.getByText("Codex smart account pool", { exact: true })).toBeVisible();
    await expect.element(page.getByRole("group", { name: "Claude · 1 quota" })).toBeVisible();
    const toggle = page.getByRole("button", { name: "Show 2 accounts", exact: true });
    await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
    await expect.element(screen.getByText("Codex Plus", { exact: true })).not.toBeInTheDocument();
    await toggle.click();
    await expect.element(page.getByText("Primary account", { exact: true })).toBeVisible();
    await expect.element(page.getByText("Codex Plus", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Hide 2 accounts", exact: true }).click();
    await expect.element(page.getByText("Codex Plus", { exact: true })).not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await screen.rerender(view(320));
    await expect.element(trigger).toBeVisible();
  });

  it("shows Antigravity Gemini quota instead of exhausted third-party shared quota in the slim topbar", async () => {
    using _theme = quotaTheme(null);
    await page.viewport(1440, 900);
    const agyAccount: QuotaAccount = {
      ...accounts[2]!,
      id: "agy",
      label: "Antigravity",
      title: "Antigravity",
      driver: ProviderDriverKind.make("antigravity"),
      instances: [{ environmentId: "env" as never, instanceId: "agy-inst" as never }],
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
    await using screen = await render(
      <Harness
        fresh={[agyAccount, accounts[1]!]}
        current={{ environmentId: "env", instanceId: "agy-inst" }}
      />,
    );
    const agyTrigger = screen.container.querySelector<HTMLButtonElement>('[data-quota-id="agy"]')!;
    expect(agyTrigger.textContent).toContain("Gemini");
    expect(agyTrigger.textContent).toContain("81%");
    expect(agyTrigger.textContent).not.toContain("Claude/GPT");
    expect(agyTrigger.hasAttribute("data-critical")).toBe(false);
  });

  it("keeps the slim topbar percentage visible in Apple and Stardust themes", async () => {
    await page.viewport(1280, 720);
    const root = document.documentElement;
    const before = root.getAttribute("data-theme-id");
    const beforeStyle = root.getAttribute("style");
    try {
      applyThemePalette("apple", "light");
      await using screen = await render(
        <Harness current={{ environmentId: "env", instanceId: "inst-0" }} />,
      );
      const trigger = screen.container.querySelector<HTMLButtonElement>('[data-quota-id="0"]')!;
      const value = trigger.querySelector<HTMLElement>("b")!;
      expect(getComputedStyle(value).display).not.toBe("none");
      expect(value.textContent).toBe("62%");
    } finally {
      if (beforeStyle === null) root.removeAttribute("style");
      else root.setAttribute("style", beforeStyle);
      if (before === null) root.removeAttribute("data-theme-id");
      else root.setAttribute("data-theme-id", before);
    }
  });
});

describe("sidebar flush minimal quota summary", () => {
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

  it("renders frameless 3-line progress bars, flags only <= 15% as hot, persists collapse, and opens details on click", async () => {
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
            usedPercent: 93,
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
    const claudeModerate: QuotaAccount = {
      ...accounts[1]!,
      id: "claude-mod",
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
          freshAccounts={[pool.account, claudeModerate, geminiFull]}
          codexPool={pool}
          onRefresh={onRefresh}
          onOpenUsage={onOpenUsage}
        />,
      );

      const summary = screen.container.querySelector<HTMLElement>("[data-sidebar-quota-summary]")!;
      expect(summary.getAttribute("data-collapsed")).toBe("false");
      expect(summary.querySelectorAll("[data-sidebar-quota-row]")).toHaveLength(3);
      expect(summary.querySelector('[data-sidebar-quota-alert="critical"]')).not.toBeNull();

      // Only Codex (7% left <= 15%) is marked hot; Claude (21% left) and Gemini (100% left) stay restrained.
      expect(
        summary.querySelector('[data-sidebar-quota-row="codex-pool"]')?.hasAttribute("data-hot"),
      ).toBe(true);
      expect(
        summary.querySelector('[data-sidebar-quota-row="claude-mod"]')?.hasAttribute("data-hot"),
      ).toBe(false);
      expect(
        summary.querySelector('[data-sidebar-quota-row="agy-full"]')?.hasAttribute("data-hot"),
      ).toBe(false);

      expect(
        summary.querySelector('[data-sidebar-quota-row="codex-pool"] [data-sidebar-quota-count]')
          ?.textContent,
      ).toBe("2");
      expect(
        summary.querySelector('[data-sidebar-quota-row="codex-pool"] [data-sidebar-quota-value]')
          ?.textContent,
      ).toBe("7%");
      expect(
        summary.querySelector('[data-sidebar-quota-row="claude-mod"] [data-sidebar-quota-value]')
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
          freshAccounts={[pool.account, claudeModerate, geminiFull]}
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

      // Clicking opens the full detail popover with Codex accounts and usage link.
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

  it("shows third-party API balance section inside the popover and renders checked balance inline", async () => {
    using _theme = quotaTheme(null);
    await page.viewport(1440, 900);
    const envId = EnvironmentId.make("env");
    sessionMocks.readPreparedConnection.mockReturnValue({
      environmentId: envId,
      label: "Test Host",
      httpBaseUrl: window.location.origin,
      socketUrl: "ws://127.0.0.1:3773/ws",
      httpAuthorization: null,
      target: new PrimaryConnectionTarget({
        environmentId: envId,
        label: "Test Host",
        httpBaseUrl: window.location.origin,
        wsBaseUrl: "ws://127.0.0.1:3773",
      }),
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      Response.json({
        ok: true,
        checkedAt: new Date(now).toISOString(),
        providerType: "sub2api",
        endpoint: "https://bb.example.test",
        currency: "USD",
        unlimited: false,
        planName: "BB Pro",
        remaining: 12.34,
        todayCost: 0.56,
      }),
    );
    try {
      const customProviders = [
        {
          environmentId: envId,
          instanceId: ProviderInstanceId.make("bb-codex"),
          driver: ProviderDriverKind.make("codex"),
          displayName: "ChatGPT - BB",
        },
      ] as const;

      await using screen = await render(
        <div style={{ containerType: "inline-size", containerName: "quota-header", width: "100%" }}>
          <QuotaTopbarView
            accounts={accounts}
            customApiBalanceProviders={customProviders}
            now={now}
            preferences={DEFAULT_QUOTA_PREFERENCES}
            onPreferences={noop}
            onRefresh={noop}
            onUsage={noop}
          />
        </div>,
      );

      // Outer topbar still shows only a single provider trigger with no extra permanent element.
      expect(screen.container.querySelectorAll("[data-quota-id]")).toHaveLength(1);
      expect(screen.container.querySelector("[data-custom-api-balance-section]")).toBeNull();

      screen.container.querySelector<HTMLButtonElement>("[data-quota-id]")!.click();
      await expect
        .element(page.getByText("Third-party API balances", { exact: true }))
        .toBeVisible();
      await expect.element(page.getByText("ChatGPT - BB", { exact: true })).toBeVisible();

      await page.getByRole("button", { name: "Check balance", exact: true }).click();
      await expect.element(page.getByText("$12.34", { exact: true })).toBeVisible();
      await expect.element(page.getByText("BB Pro", { exact: true })).toBeVisible();
      await expect
        .element(page.getByRole("button", { name: "Refresh balance", exact: true }))
        .toBeVisible();
    } finally {
      fetchSpy.mockRestore();
      sessionMocks.readPreparedConnection.mockReset();
    }
  });
});
