import { PrimaryConnectionTarget } from "@t3tools/client-runtime/connection";
import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  UsageLimitSourceId,
} from "@t3tools/contracts";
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
import { clearCustomApiBalanceCache } from "../../custom/customApiBalanceClient";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import "~/index.css";
import { applyThemePalette } from "~/themePalette";
import { QuotaTopbarView, SidebarQuotaSummaryCardView } from "./QuotaTopbar";
import {
  CODEX_QUOTA_POOL_ID,
  DEFAULT_QUOTA_PREFERENCES,
  QUOTA_PREFERENCES_KEY,
  QuotaPreferencesSchema,
  buildSidebarHttpQuotaCards,
  buildSidebarQuotaCards,
  buildSidebarQuotaSummaryRows,
  codexQuotaPool,
  type CustomApiBalanceProviderEntry,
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
  customApiBalanceProviders = [],
  at = now,
  initialPreferences = DEFAULT_QUOTA_PREFERENCES,
}: {
  readonly at?: number;
  readonly initialPreferences?: QuotaPreferences;
  readonly refresh?: (automatic: boolean) => void;
  readonly usage?: () => void;
  readonly fresh?: readonly QuotaAccount[];
  readonly current?: { readonly environmentId: string; readonly instanceId: string } | null;
  readonly customApiBalanceProviders?: readonly CustomApiBalanceProviderEntry[];
}) {
  const [prefs, set] = useState(initialPreferences);
  return (
    <div style={{ containerType: "inline-size", containerName: "quota-header", width: "100%" }}>
      <QuotaTopbarView
        accounts={fresh}
        current={current}
        customApiBalanceProviders={customApiBalanceProviders}
        now={at}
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

describe("quota topbar Cobalt B ring capsule & HUD popover", () => {
  it("renders up to 3 hollow ring gauges (Claude, Codex, Gemini) in a 26px capsule and opens the HUD popover", async () => {
    using _theme = quotaTheme("stardust");
    await page.viewport(1440, 900);
    await using screen = await render(
      <Harness current={{ environmentId: "env", instanceId: "inst-2" }} />,
    );

    const capsuleBtn = screen.container.querySelector<HTMLButtonElement>(
      "[data-quota-capsule-trigger]",
    )!;
    expect(Math.round(capsuleBtn.getBoundingClientRect().height)).toBe(26);

    const items = [...screen.container.querySelectorAll<HTMLElement>("[data-quota-id]")];
    expect(items.map((el) => el.getAttribute("data-quota-driver"))).toEqual([
      "claudeAgent",
      "codex",
      "antigravity",
    ]);
    expect(items[2]?.hasAttribute("data-current")).toBe(true);
    expect(items.every((el) => el.querySelector("[data-quota-ring]") !== null)).toBe(true);
    expect(items.every((el) => el.querySelector("[data-quota-capsule-icon]") !== null)).toBe(true);
    expect(
      items.map((el) => el.querySelector("[data-quota-capsule-label]")?.textContent?.trim()),
    ).toEqual(["Claude", "Codex", "Gemini"]);
    expect(items.map((el) => el.querySelector("span[data-tone]")?.textContent?.trim())).toEqual([
      "62%",
      "62%",
      "62%",
    ]);

    expect(items.map((el) => el.querySelector("[data-quota-capsule-window]")?.textContent)).toEqual(
      ["Weekly", "Weekly", "Weekly"],
    );

    capsuleBtn.click();
    const popup = await vi.waitFor(() => {
      const node = document.querySelector<HTMLElement>("[data-liquid-quota-popup]");
      expect(node?.hasAttribute("data-open")).toBe(true);
      return node!;
    });

    await expect.element(page.getByText("Live quota & reset countdown")).toBeVisible();
    await expect.element(page.getByText("Just updated")).toBeVisible();
    expect(popup.querySelector('[role="group"][aria-label="Codex · 1 quota"]')).not.toBeNull();
    expect(popup.querySelector('[role="group"][aria-label="Claude · 1 quota"]')).not.toBeNull();
    expect(popup.querySelector('[role="group"][aria-label="Gemini · 1 quota"]')).not.toBeNull();
    expect(popup.querySelector("[data-focused]")?.getAttribute("aria-label")).toContain("Gemini");

    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => {
      expect(popup.hasAttribute("data-open")).toBe(false);
    });
  });

  it("shows primary 5h window and secondary weekly window inside the HUD popover", async () => {
    using _theme = quotaTheme("stardust");
    await page.viewport(1440, 900);
    await using screen = await render(<Harness />);
    screen.container.querySelector<HTMLButtonElement>("[data-quota-capsule-trigger]")!.click();
    const claude = await vi.waitFor(() => {
      const node = document.querySelector('[role="group"][aria-label="Claude · 1 quota"]');
      expect(node).not.toBeNull();
      return node!;
    });
    expect(claude.querySelectorAll("[data-quota-window]")).toHaveLength(2);
    expect(claude.textContent).toContain("Claude · 5h window");
    expect(claude.textContent).toContain("72%");
    expect(claude.textContent).toContain("62%");
  });
  it("keeps the pinned Claude reading through a weekly reset until a new reading arrives", async () => {
    await page.viewport(1440, 900);
    const account = twoClaude[1]!;
    const weekly = account.limits!.windows.find((window) => window.kind === "weekly")!;
    const resetAt = Date.parse(weekly.resetsAt!);
    const preferences = {
      ...DEFAULT_QUOTA_PREFERENCES,
      pinsEdited: true,
      pins: [account.id],
      windows: { [account.id]: `weekly:${weekly.id}` },
    };
    const view = (at: number, reading: QuotaAccount) => (
      <Harness at={at} fresh={[reading]} initialPreferences={preferences} />
    );
    await using screen = await render(view(now, account));
    const chip = screen.container.querySelector<HTMLElement>(`[data-quota-id="${account.id}"]`)!;
    expect(chip.textContent).toContain("40%");
    await screen.rerender(view(resetAt, account));
    expect(chip.dataset.stale).toBe("true");
    expect(chip.textContent).toContain("40%");
    expect(chip.textContent).not.toMatch(/Refresh due|Quota unavailable/i);

    await screen.rerender(
      view(resetAt, {
        ...account,
        limits: {
          checkedAt: new Date(resetAt).toISOString(),
          windows: [
            {
              ...weekly,
              resetsAt: new Date(resetAt + 7 * 86_400_000).toISOString(),
              usedPercent: 2,
            },
          ],
        },
      }),
    );
    expect(chip.textContent).toContain("98%");
    expect(chip.hasAttribute("data-stale")).toBe(false);
  });

  it("keeps unavailable distinct from zero and shows cached status without inventing percentages", async () => {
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
    const cachedItem = screen.container.querySelector<HTMLElement>('[data-quota-id="0"]')!;
    expect(cachedItem.textContent).toContain("62%");
    expect(cachedItem.hasAttribute("data-stale")).toBe(true);
    const capsuleBtn = screen.container.querySelector<HTMLButtonElement>(
      "[data-quota-capsule-trigger]",
    )!;
    expect(capsuleBtn.getAttribute("aria-label")).toMatch(/Cached \d{1,2}:\d{2}.* 62%/);
    capsuleBtn.click();
    await page.getByRole("button", { name: "All 5 sources" }).click();
    await expect
      .element(page.getByRole("group", { name: "Claude · 1 quota" }))
      .toMatchTextContent(/unavailable/i);
    await expect
      .element(page.getByRole("group", { name: "Claude · 1 quota" }))
      .not.toMatchTextContent(/0%/);
  });

  it("supports customizing windows, pin ordering, 4-pin cap, and empty pin fallback", async () => {
    using _theme = quotaTheme(null);
    await page.viewport(1440, 900);
    await using screen = await render(<Harness />);
    screen.container.querySelector<HTMLButtonElement>("[data-quota-capsule-trigger]")!.click();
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
      screen.container.querySelector<HTMLButtonElement>("[data-quota-capsule-trigger]")!.click();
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
      screen.container.querySelector<HTMLButtonElement>("[data-quota-capsule-trigger]")!.click();
      await page.getByRole("button", { name: "Customize", exact: true }).click();
      await expect.element(shortWindow).toHaveAttribute("aria-pressed", "true");
    } finally {
      localStorage.removeItem(QUOTA_PREFERENCES_KEY);
    }
  });

  it("keeps the popover open across repeated snapshot rerenders", async () => {
    using _theme = quotaTheme(null);
    await using screen = await render(<Harness />);
    screen.container.querySelector<HTMLButtonElement>("[data-quota-capsule-trigger]")!.click();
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
    await expect.element(page.getByText("Live quota & reset countdown")).toBeVisible();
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
      screen.container.querySelector<HTMLButtonElement>("[data-quota-capsule-trigger]")!.click();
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

  it("marks warning at <= 30% and critical at <= 15% on the ring gauge", async () => {
    using _theme = quotaTheme("stardust");
    await page.viewport(1280, 720);
    const makeSingle = (usedPercent: number): readonly QuotaAccount[] => [
      {
        ...accounts[0]!,
        id: "codex-tone",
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
    await using screen = await render(<Harness fresh={makeSingle(69)} />);
    const at31 = screen.container.querySelector<HTMLElement>('[data-quota-id="codex-tone"]')!;
    expect(at31.textContent).toContain("31%");
    expect(at31.hasAttribute("data-low")).toBe(false);
    expect(at31.hasAttribute("data-critical")).toBe(false);

    await screen.rerender(<Harness fresh={makeSingle(74)} />);
    const at26 = screen.container.querySelector<HTMLElement>('[data-quota-id="codex-tone"]')!;
    expect(at26.hasAttribute("data-low")).toBe(true);
    expect(at26.hasAttribute("data-critical")).toBe(false);
    await vi.waitFor(() => expect(at26.textContent).toContain("26%"));

    await screen.rerender(<Harness fresh={makeSingle(85)} />);
    const at15 = screen.container.querySelector<HTMLElement>('[data-quota-id="codex-tone"]')!;
    expect(at15.hasAttribute("data-critical")).toBe(true);
    await vi.waitFor(() => expect(at15.textContent).toContain("15%"));
  });

  it("follows the open thread's login in the topbar capsule and respects followSession toggle", async () => {
    using _theme = quotaTheme(null);
    await page.viewport(1440, 900);
    await using screen = await render(<Following current={null} />);
    const items = () => [...screen.container.querySelectorAll<HTMLElement>("[data-quota-id]")];

    expect(items().map((el) => el.getAttribute("data-quota-id"))).toEqual(["pro2"]);
    expect(items()[0]?.hasAttribute("data-current")).toBe(false);

    await screen.rerender(<Following current={{ environmentId: "env", instanceId: "pro3" }} />);
    expect(items().map((el) => el.getAttribute("data-quota-id"))).toEqual(["pro3", "pro2"]);
    expect(items()[0]?.hasAttribute("data-current")).toBe(true);
    expect(items()[0]?.textContent).toContain("40%");

    await screen.rerender(<Following current={{ environmentId: "env", instanceId: "gone" }} />);
    expect(items().map((el) => el.getAttribute("data-quota-id"))).toEqual(["pro2"]);

    await screen.rerender(<Following current={{ environmentId: "env", instanceId: "pro3" }} />);
    screen.container.querySelector<HTMLButtonElement>("[data-quota-capsule-trigger]")!.click();
    await page.getByRole("button", { name: "Customize", exact: true }).click();
    await page.getByRole("switch", { name: "Follow the open thread's account" }).click();
    expect(items().map((el) => el.getAttribute("data-quota-id"))).toEqual(["pro2"]);
  });

  it("renders Codex pool in the capsule and expands multi-account pool details in the HUD popover", async () => {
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
    const trigger = screen.container.querySelector<HTMLButtonElement>(
      "[data-quota-capsule-trigger]",
    )!;
    expect(
      screen.container.querySelectorAll(`[data-quota-id="${CODEX_QUOTA_POOL_ID}"]`),
    ).toHaveLength(1);
    trigger.click();
    await expect.element(page.getByText("Codex pool (2 accounts)", { exact: true })).toBeVisible();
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
    expect(getComputedStyle(trigger).display).not.toBe("none");
  });

  it("prioritizes Antigravity Gemini quota over exhausted third-party shared bucket", async () => {
    using _theme = quotaTheme("stardust");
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
    const agyItem = screen.container.querySelector<HTMLElement>('[data-quota-id="agy"]')!;
    expect(agyItem.textContent).toContain("81%");
    expect(agyItem.hasAttribute("data-critical")).toBe(false);
  });

  it("keeps topbar ring percentages visible in Apple and Stardust themes", async () => {
    await page.viewport(1280, 720);
    const root = document.documentElement;
    const before = root.getAttribute("data-theme-id");
    const beforeStyle = root.getAttribute("style");
    try {
      applyThemePalette("apple", "light");
      await using screen = await render(
        <Harness current={{ environmentId: "env", instanceId: "inst-0" }} />,
      );
      const item = screen.container.querySelector<HTMLElement>('[data-quota-id="0"]')!;
      expect(getComputedStyle(item).display).not.toBe("none");
      expect(item.querySelector("[data-quota-capsule-icon]")).not.toBeNull();
      expect(item.querySelector("[data-quota-capsule-label]")?.textContent).toBe("Codex");
      expect(item.querySelector("span[data-tone]")?.textContent).toBe("62%");
    } finally {
      if (beforeStyle === null) root.removeAttribute("style");
      else root.setAttribute("style", beforeStyle);
      if (before === null) root.removeAttribute("data-theme-id");
      else root.setAttribute("data-theme-id", before);
    }
  });

  it("identifies each provider with an icon and concise short label, and keeps the icon visible in narrow headers", async () => {
    using _theme = quotaTheme("stardust");
    await page.viewport(1440, 900);
    const multiAccounts: readonly QuotaAccount[] = [
      {
        ...accounts[1]!,
        id: "claude-relay",
        title: "Claude Code - Magpie",
        label: "Claude",
      },
      accounts[0]!,
      {
        ...accounts[2]!,
        id: "agy-main",
        title: "Antigravity",
        label: "Antigravity",
      },
    ];
    const view = (width: number) => (
      <div style={{ containerType: "inline-size", containerName: "quota-header", width }}>
        <QuotaTopbarView
          accounts={multiAccounts}
          now={now}
          preferences={DEFAULT_QUOTA_PREFERENCES}
          onPreferences={noop}
          onRefresh={noop}
          onUsage={noop}
        />
      </div>
    );
    await using screen = await render(view(900));

    const items = [...screen.container.querySelectorAll<HTMLElement>("[data-quota-id]")];
    expect(items).toHaveLength(3);
    expect(
      items.map((el) => el.querySelector("[data-quota-capsule-label]")?.textContent?.trim()),
    ).toEqual(["Magpie", "Codex", "Gemini"]);
    for (const el of items) {
      const icon = el.querySelector<HTMLElement>("[data-quota-capsule-icon]");
      const label = el.querySelector<HTMLElement>("[data-quota-capsule-label]");
      expect(icon).not.toBeNull();
      expect(icon!.querySelector("svg")).not.toBeNull();
      expect(getComputedStyle(icon!).display).not.toBe("none");
      expect(label).not.toBeNull();
      expect(getComputedStyle(label!).display).not.toBe("none");
    }

    await screen.rerender(view(320));
    const firstItem = screen.container.querySelector<HTMLElement>("[data-quota-id]")!;
    const narrowIcon = firstItem.querySelector<HTMLElement>("[data-quota-capsule-icon]")!;
    const narrowLabel = firstItem.querySelector<HTMLElement>("[data-quota-capsule-label]")!;
    expect(getComputedStyle(narrowLabel).display).toBe("none");
    expect(getComputedStyle(narrowIcon).display).not.toBe("none");
    expect(narrowIcon.getBoundingClientRect().width).toBeGreaterThanOrEqual(12);
  });
});

describe("sidebar quota card & auto-cached custom API relay balance", () => {
  function SidebarSummaryHarness({
    freshAccounts,
    codexPool = null,
    customApiBalanceProviders = [],
    loading = false,
    onRefresh = noop,
    onOpenUsage = noop,
  }: {
    readonly freshAccounts: readonly QuotaAccount[];
    readonly codexPool?: ReturnType<typeof codexQuotaPool>;
    readonly customApiBalanceProviders?: readonly CustomApiBalanceProviderEntry[];
    readonly loading?: boolean;
    readonly onRefresh?: (automatic: boolean) => void;
    readonly onOpenUsage?: () => void;
  }) {
    const [open, setOpen] = useState(false);
    const cards = buildSidebarQuotaCards({ accounts: freshAccounts, codexPool, now });
    const rows = buildSidebarQuotaSummaryRows({ accounts: freshAccounts, codexPool, now });
    return (
      <div style={{ width: 224, padding: 8 }}>
        <SidebarQuotaSummaryCardView
          rows={rows}
          cards={cards}
          customApiBalanceProviders={customApiBalanceProviders}
          now={now}
          loading={loading}
          open={open}
          onOpenChange={setOpen}
          onRefresh={onRefresh}
          onOpenUsage={onOpenUsage}
        />
      </div>
    );
  }

  it("shows the provider quotas in a compact footer and opens account details on click", async () => {
    using _theme = quotaTheme("stardust");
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

    await using screen = await render(
      <SidebarSummaryHarness
        freshAccounts={[pool.account, claudeModerate, geminiFull]}
        codexPool={pool}
        onRefresh={onRefresh}
        onOpenUsage={onOpenUsage}
      />,
    );

    const summary = screen.container.querySelector<HTMLElement>("[data-sidebar-quota-summary]")!;
    expect(summary.querySelectorAll("[data-sidebar-quota-row]")).toHaveLength(3);
    const trigger = summary.querySelector<HTMLButtonElement>("[data-sidebar-quota-trigger]")!;
    expect(trigger.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
    expect(trigger.getBoundingClientRect().height).toBeLessThanOrEqual(48);
    expect(getComputedStyle(trigger).fontSize).toBe("12px");
    expect(
      summary.querySelector('[data-sidebar-quota-row="codex-pool"]')?.getAttribute("data-health"),
    ).toBe("critical");
    expect(
      summary.querySelector('[data-sidebar-quota-row="claude-mod"]')?.getAttribute("data-health"),
    ).toBe("warning");
    expect(
      summary.querySelector('[data-sidebar-quota-row="agy-full"]')?.getAttribute("data-health"),
    ).toBe("healthy");

    // Full provider names are shown (never Cl/Cx/Ge abbreviations).
    expect(summary.querySelector('[data-sidebar-quota-row="codex-pool"]')?.textContent).toContain(
      "Codex",
    );
    expect(summary.querySelector('[data-sidebar-quota-row="claude-mod"]')?.textContent).toContain(
      "Claude",
    );
    expect(summary.querySelector('[data-sidebar-quota-row="agy-full"]')?.textContent).toContain(
      "Gemini",
    );

    expect(
      summary.querySelector('[data-sidebar-quota-row="codex-pool"] [data-sidebar-quota-value]')
        ?.textContent,
    ).toBe("7%");
    expect(
      summary.querySelector('[data-sidebar-quota-row="claude-mod"] [data-sidebar-quota-value]')
        ?.textContent,
    ).toBe("21%");
    expect(
      summary.querySelector('[data-sidebar-quota-row="agy-full"] [data-sidebar-quota-value]')
        ?.textContent,
    ).toBe("100%");

    expect(document.querySelector("[data-sidebar-quota-popup]")).toBeNull();
    expect(onRefresh).not.toHaveBeenCalled();
    trigger.click();
    await expect.element(page.getByRole("button", { name: "Full usage and costs" })).toBeVisible();
    expect(onRefresh).toHaveBeenCalledWith(true);
    await page.getByRole("button", { name: "Show 2 accounts", exact: true }).click();
    await expect.element(page.getByText("Codex Plus", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Full usage and costs" }).click();
    expect(onOpenUsage).toHaveBeenCalledOnce();
  });

  it("keeps an unreadable Gemini visible and renders Magpie as a compact pooled section from the desktop footer", async () => {
    await page.viewport(906, 812);
    const onOpenUsage = vi.fn();
    const gemini = {
      ...accounts[2]!,
      failed: true,
      limits: {
        checkedAt: new Date(now).toISOString(),
        windows: [],
        unavailable: { reason: "probeFailed" as const, message: "Upstream 503" },
      },
    };
    const presentations = new Map([
      [
        EnvironmentId.make("env"),
        {
          entry: { target: { label: "Local" } },
          connection: { phase: "connected" as const },
          serverConfig: {
            providers: [],
            usageLimitSources: [
              {
                id: UsageLimitSourceId.make("magpie"),
                kind: "http" as const,
                label: "Magpie",
                checkedAt: new Date(now).toISOString(),
                accounts: [],
                quotaAccounts: ["Work login", "Backup login"].map((label) => ({
                  id: label,
                  label,
                  windows: [
                    {
                      id: "weekly",
                      kind: "weekly" as const,
                      label: "7 days",
                      usedPercent: 10,
                      resetsAt: new Date(now + 2 * 3_600_000).toISOString(),
                    },
                  ],
                })),
              },
            ],
          },
        },
      ],
    ]);
    const rows = buildSidebarQuotaSummaryRows({
      accounts: [gemini],
      codexPool: null,
      presentations,
      now,
    });
    function DesktopFooter() {
      const [open, setOpen] = useState(false);
      return (
        <footer className="shell-status-bar">
          <SidebarQuotaSummaryCardView
            rows={rows}
            cards={[]}
            httpCards={buildSidebarHttpQuotaCards(presentations, now)}
            now={now}
            variant="shell"
            side="top"
            align="start"
            open={open}
            onOpenChange={setOpen}
            onRefresh={noop}
            onOpenUsage={onOpenUsage}
          />
        </footer>
      );
    }
    await using screen = await render(<DesktopFooter />);

    const trigger = screen.getByRole("button", { name: /Gemini.*Magpie/ });
    await expect.element(trigger.getByText("Quota read failed", { exact: true })).toBeVisible();
    await trigger.click();
    await expect.element(page.getByText("Upstream 503", { exact: true })).toBeVisible();
    const popup = document.querySelector<HTMLElement>("[data-sidebar-quota-popup]")!;
    const magpieCard = popup.querySelector<HTMLElement>(
      '[data-sidebar-quota-card="custom:env:magpie"]',
    )!;
    expect(magpieCard.getAttribute("data-sidebar-quota-layout")).toBe("compact");
    expect(popup.querySelector("[data-usage-card]")).toBeNull();
    expect(
      magpieCard.querySelector("[data-sidebar-quota-account-count]")?.textContent?.trim(),
    ).toBe("2 accounts");
    expect(magpieCard.querySelectorAll("[data-sidebar-quota-window]")).toHaveLength(1);
    expect(magpieCard.querySelector("[data-sidebar-quota-window-label]")?.textContent?.trim()).toBe(
      "Weekly",
    );
    expect(popup.textContent).not.toContain("Work login");
    await page.getByRole("button", { name: "Full usage and costs" }).click();
    expect(onOpenUsage).toHaveBeenCalledOnce();
  });

  it.each(["light", "dark"] as const)(
    "renders pooled HTTP quota with the same compact rows, bar tones, and untruncated Chinese labels as Claude and Antigravity (%s)",
    async (mode) => {
      using _locale = testUiLocale("zh-CN");
      using _theme = quotaTheme("stardust");
      const root = document.documentElement;
      const hadDark = root.classList.contains("dark");
      const beforeStyle = root.getAttribute("style");
      applyThemePalette("stardust", mode);
      root.classList.toggle("dark", mode === "dark");

      try {
        const claude1: QuotaAccount = {
          ...accounts[1]!,
          id: "claude-1",
          title: "Claude 1",
          label: "Claude",
          limits: {
            checkedAt: new Date(now).toISOString(),
            windows: [
              {
                id: "five_hour",
                kind: "session",
                label: "Session",
                usedPercent: 10,
                windowDurationMins: 300,
                resetsAt: new Date(now + (3 * 60 + 3) * 60_000).toISOString(),
              },
              {
                id: "seven_day",
                kind: "weekly",
                label: "Weekly",
                usedPercent: 72,
                windowDurationMins: 10080,
                resetsAt: new Date(now + (3 * 24 + 12) * 3_600_000).toISOString(),
              },
            ],
          },
        };
        const agy: QuotaAccount = {
          ...accounts[2]!,
          id: "agy-1",
          title: "Antigravity",
          label: "Antigravity",
          driver: ProviderDriverKind.make("antigravity"),
          limits: {
            checkedAt: new Date(now).toISOString(),
            windows: [
              {
                id: "gemini-5h",
                kind: "session",
                label: "Gemini · 5-hour",
                usedPercent: 0,
                windowDurationMins: 300,
                resetsAt: new Date(now + 4 * 3_600_000).toISOString(),
              },
              {
                id: "gemini-weekly",
                kind: "weekly",
                label: "Gemini · Weekly",
                usedPercent: 0,
                windowDurationMins: 10080,
                resetsAt: new Date(now + 6 * 86_400_000).toISOString(),
              },
            ],
          },
        };
        const presentations = new Map([
          [
            EnvironmentId.make("env"),
            {
              entry: { target: { label: "Local" } },
              connection: { phase: "connected" as const },
              serverConfig: {
                providers: [],
                usageLimitSources: [
                  {
                    id: UsageLimitSourceId.make("magpie-codex-pool"),
                    kind: "http" as const,
                    label: "Magpie Codex 总池",
                    checkedAt: new Date(now).toISOString(),
                    accounts: [],
                    quotaAccounts: Array.from({ length: 8 }, (_, index) => ({
                      id: `codex-${index + 1}`,
                      label: `账号 ${index + 1}`,
                      windows: [
                        {
                          id: "primary",
                          kind: "session" as const,
                          label: "5 hours",
                          usedPercent: 8,
                          resetsAt: new Date(now + (2 * 60 + 19) * 60_000).toISOString(),
                        },
                        {
                          id: "secondary",
                          kind: "weekly" as const,
                          label: "7 days",
                          usedPercent: 39,
                          resetsAt: new Date(now + (4 * 24 + 5) * 3_600_000).toISOString(),
                        },
                      ],
                    })),
                  },
                ],
              },
            },
          ],
        ]);
        const cards = buildSidebarQuotaCards({
          accounts: [claude1, agy],
          codexPool: null,
          now,
        });
        const httpCards = buildSidebarHttpQuotaCards(presentations, now);
        const rows = buildSidebarQuotaSummaryRows({
          accounts: [claude1, agy],
          codexPool: null,
          presentations,
          now,
        });

        function DesktopFooter() {
          const [open, setOpen] = useState(false);
          return (
            <footer className="shell-status-bar">
              <SidebarQuotaSummaryCardView
                rows={rows}
                cards={cards}
                httpCards={httpCards}
                now={now}
                variant="shell"
                side="top"
                align="start"
                open={open}
                onOpenChange={setOpen}
                onRefresh={noop}
                onOpenUsage={noop}
              />
              <span style={{ width: 210 }}>CPU 18% · 内存 62%</span>
            </footer>
          );
        }

        await page.viewport(1280, 812);
        await using screen = await render(<DesktopFooter />);

        const trigger = screen.container.querySelector<HTMLButtonElement>(
          "[data-sidebar-quota-trigger]",
        )!;
        for (const width of [1280, 1100, 906, 760]) {
          await page.viewport(width, 812);
          await vi.waitFor(() => {
            expect(trigger.scrollWidth).toBeLessThanOrEqual(trigger.clientWidth + 1);
          });
        }

        await page.viewport(1280, 812);
        trigger.click();
        const popup = await vi.waitFor(() => {
          const node = document.querySelector<HTMLElement>("[data-sidebar-quota-popup]");
          expect(node).not.toBeNull();
          return node!;
        });

        expect(popup.offsetWidth).toBe(348);
        expect(popup.querySelector("[data-usage-card]")).toBeNull();

        const providerCards = [...popup.querySelectorAll<HTMLElement>("[data-sidebar-quota-card]")];
        expect(providerCards).toHaveLength(3);
        for (const card of providerCards) {
          expect(card.getAttribute("data-sidebar-quota-layout")).toBe("compact");
          const windowRows = [...card.querySelectorAll<HTMLElement>("[data-sidebar-quota-window]")];
          expect(windowRows).toHaveLength(2);
          const labels = windowRows.map((row) =>
            row.querySelector<HTMLElement>("[data-sidebar-quota-window-label]")!,
          );
          expect(labels.map((el) => el.textContent?.trim())).toEqual(["5 小时", "本周"]);
          for (const label of labels) {
            expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth);
          }
        }

        const poolCard = popup.querySelector<HTMLElement>(
          '[data-sidebar-quota-card="custom:env:magpie-codex-pool"]',
        )!;
        expect(
          poolCard.querySelector("[data-sidebar-quota-account-count]")?.textContent?.trim(),
        ).toBe("8 个账号");
        expect(poolCard.textContent).toContain("92%");
        expect(poolCard.textContent).toContain("61%");
        expect(poolCard.textContent).toContain("2 小时 19 分后");
        expect(poolCard.textContent).not.toContain("7 天");
        expect(poolCard.textContent).not.toContain("账号 1");

        const claudeHealthyFill = popup.querySelector<HTMLElement>(
          '[data-sidebar-quota-card="claude-1"] [data-driver="claudeAgent"][data-tone="healthy"]',
        )!;
        const poolHealthyFill = popup.querySelector<HTMLElement>(
          '[data-sidebar-quota-card="custom:env:magpie-codex-pool"] [data-driver="custom"][data-tone="healthy"]',
        )!;
        expect(getComputedStyle(poolHealthyFill).backgroundColor).toBe(
          getComputedStyle(claudeHealthyFill).backgroundColor,
        );

        const claudeWarningFill = popup.querySelector<HTMLElement>(
          '[data-sidebar-quota-card="claude-1"] [data-tone="warning"]',
        );
        expect(claudeWarningFill).not.toBeNull();
      } finally {
        root.classList.toggle("dark", hadDark);
        if (beforeStyle === null) root.removeAttribute("style");
        else root.setAttribute("style", beforeStyle);
      }
    },
  );

  it("keeps both cached Magpie windows visible beside other providers and lets the user retry", async () => {
    using _locale = testUiLocale("zh-CN");
    const onRefresh = vi.fn();
    const checkedAt = new Date(now - 60000).toISOString();
    const presentations = new Map([
      [
        EnvironmentId.make("mac"),
        {
          entry: { target: { label: "Mac" } },
          connection: { phase: "connected" },
          serverConfig: {
            providers: [],
            usageLimitSources: [
              {
                id: UsageLimitSourceId.make("codex"),
                kind: "http" as const,
                label: "Long gateway name ".repeat(20),
                checkedAt,
                error: "offline",
                accounts: [],
                quotaAccounts: [
                  {
                    id: "magpie-codex",
                    providerInstanceId: ProviderInstanceId.make("codex"),
                    label: "Magpie 智能换号 · 4/8 个账号有额度 · 2 个未更新",
                    windows: accounts[0]!.limits!.windows,
                  },
                ],
              },
            ],
          },
        },
      ],
    ]);
    const httpCards = buildSidebarHttpQuotaCards(presentations, now);
    const input = { accounts: accounts.slice(1, 3), now, codexPool: null, httpCards };
    const rows = buildSidebarQuotaSummaryRows(input);
    const cards = buildSidebarQuotaCards(input);
    function Footer() {
      const [open, setOpen] = useState(false);
      return (
        <footer className="shell-status-bar">
          <SidebarQuotaSummaryCardView
            rows={rows}
            cards={cards}
            httpCards={httpCards}
            now={now}
            variant="shell"
            side="top"
            align="start"
            open={open}
            onOpenChange={setOpen}
            onRefresh={onRefresh}
            onOpenUsage={noop}
          />
          <span>
            <span aria-hidden className="size-1.5" />
            <span>Host</span>
            <span data-slot="sidebar-host-metrics">CPU 24% · Memory 90%</span>
          </span>
        </footer>
      );
    }
    await page.viewport(360, 700);
    await using screen = await render(<Footer />);
    const trigger = screen.container.querySelector<HTMLButtonElement>(
      "[data-sidebar-quota-trigger]",
    )!;
    const first = trigger.querySelector<HTMLElement>("[data-shell-quota-service]")!;
    expect(first.innerText).toContain("Codex 账号池");
    expect(first.innerText).toContain("上次");
    expect(first.innerText).toContain("72%");
    expect(first.innerText).toContain("62%");
    expect(trigger.scrollWidth).toBeLessThanOrEqual(trigger.clientWidth + 1);
    trigger.click();
    await expect.element(page.getByText("4/8 个账号有额度 · 2 个未更新")).toBeVisible();
    expect(
      document.querySelector("[data-sidebar-quota-popup] time")?.getAttribute("datetime"),
    ).toBe(checkedAt);
    await page.getByRole("button", { name: "重试" }).click();
    expect(onRefresh).toHaveBeenLastCalledWith(false);
  });

  it("renders HTTP quota pools as compact rows inside the topbar HUD popover", async () => {
    using _locale = testUiLocale("zh-CN");
    using _theme = quotaTheme("stardust");
    await page.viewport(1280, 800);
    const presentations = new Map([
      [
        EnvironmentId.make("env"),
        {
          entry: { target: { label: "Local" } },
          connection: { phase: "connected" as const },
          serverConfig: {
            providers: [],
            usageLimitSources: [
              {
                id: UsageLimitSourceId.make("magpie-codex-pool"),
                kind: "http" as const,
                label: "Magpie Codex 总池",
                checkedAt: new Date(now).toISOString(),
                accounts: [],
                quotaAccounts: ["A", "B"].map((name) => ({
                  id: name,
                  label: name,
                  windows: [
                    {
                      id: "primary",
                      kind: "session" as const,
                      label: "5 hours",
                      usedPercent: 8,
                      resetsAt: new Date(now + 3_600_000).toISOString(),
                    },
                    {
                      id: "secondary",
                      kind: "weekly" as const,
                      label: "7 days",
                      usedPercent: 39,
                      resetsAt: new Date(now + 2 * 86_400_000).toISOString(),
                    },
                  ],
                })),
              },
            ],
          },
        },
      ],
    ]);
    await using screen = await render(
      <QuotaTopbarView
        accounts={[accounts[1]!]}
        httpCards={buildSidebarHttpQuotaCards(presentations, now)}
        now={now}
        preferences={DEFAULT_QUOTA_PREFERENCES}
        onPreferences={noop}
        onRefresh={noop}
        onUsage={noop}
      />,
    );
    screen.container.querySelector<HTMLButtonElement>("[data-quota-capsule-trigger]")!.click();
    const popup = await vi.waitFor(() => {
      const node = document.querySelector<HTMLElement>("[data-liquid-quota-popup]");
      expect(node?.hasAttribute("data-open")).toBe(true);
      return node!;
    });
    expect(popup.querySelector("[data-usage-card]")).toBeNull();
    const poolGroup = popup.querySelector<HTMLElement>(
      '[role="group"][aria-label="Magpie Codex 总池"]',
    )!;
    expect(poolGroup.textContent).toContain("2 个账号");
    expect(poolGroup.textContent).toContain("92%");
    expect(poolGroup.textContent).toContain("本周");
    expect(poolGroup.textContent).not.toContain("7 天");
  });

  it("renders a compact loading row and empty usage link", async () => {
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

  it("deduplicates bridged relay instances on one site, shows site name with single balance, and supports manual refresh", async () => {
    using _theme = quotaTheme("stardust");
    clearCustomApiBalanceCache();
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
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        Response.json({
          ok: true,
          checkedAt: new Date(now).toISOString(),
          providerType: "sub2api",
          endpoint: "https://bb.example.test",
          currency: "USD",
          unlimited: false,
          planName: "BB Pro",
          remaining: 18.4,
          todayCost: 0.56,
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          ok: true,
          checkedAt: new Date(now + 1000).toISOString(),
          providerType: "sub2api",
          endpoint: "https://bb.example.test",
          currency: "USD",
          unlimited: false,
          planName: "BB Pro",
          remaining: 15.25,
          todayCost: 0.8,
        }),
      );
    try {
      const customProviders: readonly CustomApiBalanceProviderEntry[] = [
        {
          environmentId: envId,
          instanceId: ProviderInstanceId.make("bb-custom"),
          driver: ProviderDriverKind.make("customApi"),
          displayName: "BB",
          baseUrl: "https://bb.example.test/v1",
        },
        {
          environmentId: envId,
          instanceId: ProviderInstanceId.make("bb-claude"),
          driver: ProviderDriverKind.make("claudeAgent"),
          displayName: "Claude Code - BB",
          baseUrl: "https://bb.example.test/",
        },
        {
          environmentId: envId,
          instanceId: ProviderInstanceId.make("bb-codex"),
          driver: ProviderDriverKind.make("codex"),
          displayName: "ChatGPT - BB",
          baseUrl: "https://bb.example.test/v1/responses",
        },
      ];

      await using screen = await render(
        <div className="flex flex-col gap-4">
          <div
            style={{ containerType: "inline-size", containerName: "quota-header", width: "100%" }}
          >
            <QuotaTopbarView
              accounts={accounts}
              customApiBalanceProviders={customProviders}
              now={now}
              preferences={DEFAULT_QUOTA_PREFERENCES}
              onPreferences={noop}
              onRefresh={noop}
              onUsage={noop}
            />
          </div>
          <SidebarSummaryHarness
            freshAccounts={accounts}
            customApiBalanceProviders={customProviders}
          />
        </div>,
      );

      // Bridged instances sharing one relay site trigger one deduplicated fetch and show site name + single balance.
      await vi.waitFor(() => {
        expect(screen.container.querySelector("[data-sidebar-quota-balance]")?.textContent).toBe(
          "BB $18.40",
        );
      });
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      // Open the topbar HUD popover -> relay footer shows site name BB and $18.40, expanding to 1 deduplicated item.
      screen.container.querySelector<HTMLButtonElement>("[data-quota-capsule-trigger]")!.click();
      await expect.element(page.getByRole("button", { name: /^BB\s*\$18\.40$/ })).toBeVisible();
      expect(document.querySelector("[data-quota-relay-total]")?.textContent).toBe("$18.40");

      await page.getByRole("button", { name: /^BB\s*\$18\.40$/ }).click();
      expect(document.querySelectorAll("[data-custom-api-balance-item]")).toHaveLength(1);
      await expect.element(page.getByText("BB Pro", { exact: true })).toBeVisible();

      // Manual refresh bypasses TTL cache and updates both HUD & sidebar card reactively.
      await page.getByRole("button", { name: "Refresh balance", exact: true }).click();
      await vi.waitFor(() => {
        expect(fetchSpy).toHaveBeenCalledTimes(2);
        expect(document.querySelector("[data-quota-relay-total]")?.textContent).toBe("$15.25");
        expect(screen.container.querySelector("[data-sidebar-quota-balance]")?.textContent).toBe(
          "BB $15.25",
        );
      });
    } finally {
      clearCustomApiBalanceCache();
      fetchSpy.mockRestore();
      sessionMocks.readPreparedConnection.mockReset();
    }
  });

  it.each(["stardust", "apple"])(
    "expands cleanly on Windows desktop without crushing rings or overlapping adjacent controls (%s)",
    async (themeId) => {
      const root = document.documentElement;
      const previous = {
        platform: root.dataset.platform,
        interfaceStyle: root.dataset.interfaceStyle,
        themeId: root.dataset.themeId,
      };
      root.dataset.platform = "windows";
      root.dataset.interfaceStyle = "windows";
      root.dataset.themeId = themeId;

      try {
        await page.viewport(1280, 800);
        await using screen = await render(
          <div className="flex items-center gap-2" style={{ width: "100%" }}>
            <div
              style={{
                containerType: "inline-size",
                containerName: "quota-header",
                display: "flex",
                alignItems: "center",
                gap: "8px",
                width: "100%",
              }}
            >
              <QuotaTopbarView
                accounts={accounts}
                now={now}
                preferences={DEFAULT_QUOTA_PREFERENCES}
                onPreferences={noop}
                onRefresh={noop}
                onUsage={noop}
              />
              <button
                type="button"
                data-sibling-control=""
                style={{ width: 28, height: 28, flex: "none" }}
              >
                Next
              </button>
            </div>
          </div>,
        );

        const topbar = screen.container.querySelector<HTMLElement>("[data-quota-topbar]")!;
        const trigger = screen.container.querySelector<HTMLButtonElement>(
          "[data-quota-capsule-trigger]",
        )!;
        const sibling =
          screen.container.querySelector<HTMLButtonElement>("[data-sibling-control]")!;
        const items = [...screen.container.querySelectorAll<HTMLElement>("[data-quota-id]")];

        expect(items.length).toBeGreaterThanOrEqual(2);
        const triggerRect = trigger.getBoundingClientRect();
        const siblingRect = sibling.getBoundingClientRect();

        // Trigger must fit all ring items without collapsing to a 28px square or overflowing onto siblings.
        expect(Math.round(triggerRect.height)).toBe(26);
        expect(triggerRect.width).toBeGreaterThan(80);
        expect(trigger.scrollWidth).toBeLessThanOrEqual(Math.ceil(triggerRect.width) + 1);
        expect(triggerRect.right).toBeLessThanOrEqual(siblingRect.left + 0.5);
        expect(getComputedStyle(topbar).borderTopWidth).toBe("0px");

        for (let i = 0; i < items.length; i += 1) {
          const itemRect = items[i]!.getBoundingClientRect();
          expect(itemRect.left).toBeGreaterThanOrEqual(triggerRect.left - 0.5);
          expect(itemRect.right).toBeLessThanOrEqual(triggerRect.right + 0.5);
          if (i > 0) {
            const prevRect = items[i - 1]!.getBoundingClientRect();
            expect(itemRect.left).toBeGreaterThanOrEqual(prevRect.right - 0.5);
          }
        }
      } finally {
        for (const key of ["platform", "interfaceStyle", "themeId"] as const) {
          if (previous[key] === undefined) delete root.dataset[key];
          else root.dataset[key] = previous[key];
        }
      }
    },
  );

  it("wraps HUD popover footer actions cleanly inside 356px without clipping and avoids hardcoded cobalt/warning colors on non-stardust themes", async () => {
    const root = document.documentElement;
    const previousStyle = root.getAttribute("style");
    const previousThemeId = root.getAttribute("data-theme-id");
    const hadDark = root.classList.contains("dark");
    root.classList.add("dark");
    applyThemePalette("grove", "dark");
    await page.viewport(1440, 900);
    const sixAccounts: readonly QuotaAccount[] = [
      ...accounts,
      { ...accounts[0]!, id: "claude-extra-1", alias: "2", limits: undefined },
      { ...accounts[1]!, id: "codex-extra-1", alias: "2", limits: undefined },
      { ...accounts[2]!, id: "gemini-extra-1", alias: "2", limits: undefined },
    ];
    try {
      await using screen = await render(
        <QuotaTopbarView
          accounts={sixAccounts}
          now={now}
          preferences={{
            ...DEFAULT_QUOTA_PREFERENCES,
            pinsEdited: true,
            pins: [accounts[0]!.id, accounts[1]!.id],
          }}
          onPreferences={noop}
          onRefresh={noop}
          onUsage={noop}
        />,
      );
      screen.container.querySelector<HTMLButtonElement>("[data-quota-capsule-trigger]")!.click();
      const popup = await vi.waitFor(() => {
        const node = document.querySelector<HTMLElement>("[data-liquid-quota-popup]");
        expect(node?.hasAttribute("data-open")).toBe(true);
        return node!;
      });

      const footerButtons = [...popup.querySelectorAll<HTMLButtonElement>("button")].filter((btn) =>
        /Customize|All \d+ sources|Full usage|常显设置|全部 \d+ 个来源|完整用量/.test(
          btn.textContent ?? "",
        ),
      );
      expect(footerButtons.length).toBeGreaterThanOrEqual(3);
      const popupRect = popup.getBoundingClientRect();
      expect(popup.scrollWidth).toBeLessThanOrEqual(popup.clientWidth + 1);
      for (const btn of footerButtons) {
        const btnRect = btn.getBoundingClientRect();
        expect(btnRect.left).toBeGreaterThanOrEqual(popupRect.left - 0.5);
        expect(btnRect.right).toBeLessThanOrEqual(popupRect.right + 0.5);
      }

      const cobaltText = getComputedStyle(popup)
        .getPropertyValue("--q-cobalt-text")
        .trim()
        .toLowerCase();
      expect(cobaltText).not.toBe("#66b3ff");
      expect(cobaltText).not.toBe("#005bb5");

      const warnText = getComputedStyle(popup)
        .getPropertyValue("--q-warn-text")
        .trim()
        .toLowerCase();
      expect(warnText).not.toBe("#fbbf24");
      expect(warnText).not.toBe("#9a4306");

      expect(popup.querySelectorAll("[data-usage-pace]").length).toBeGreaterThan(0);

      const claudeRing = screen.container.querySelector<SVGSVGElement>(
        '[data-quota-capsule-trigger] svg[data-driver="claudeAgent"]',
      );
      expect(claudeRing).not.toBeNull();
      const ringColor = getComputedStyle(claudeRing!).getPropertyValue("--qs-ring-color").trim();
      const healthyColor = getComputedStyle(popup).getPropertyValue("--q-ok").trim();
      expect(ringColor).toBe(healthyColor);
    } finally {
      root.classList.toggle("dark", hadDark);
      if (previousStyle === null) root.removeAttribute("style");
      else root.setAttribute("style", previousStyle);
      if (previousThemeId === null) root.removeAttribute("data-theme-id");
      else root.setAttribute("data-theme-id", previousThemeId);
    }
  });

  it("renders bottom status bar quota popover with full-width progress bars, non-duplicated updated label, and customize/all-sources controls", async () => {
    using _locale = testUiLocale("zh-CN");
    await page.viewport(1280, 812);
    const unavailableAccount: QuotaAccount = {
      ...accounts[3]!,
      id: "cursor-none",
      limits: undefined,
    };
    const allAccounts = [accounts[0]!, accounts[1]!, unavailableAccount];
    const cards = buildSidebarQuotaCards({ accounts: allAccounts, codexPool: null, now });
    const rows = buildSidebarQuotaSummaryRows({ accounts: allAccounts, codexPool: null, now });

    function ShellQuotaPopoverHarness() {
      const [open, setOpen] = useState(false);
      const [prefs, setPrefs] = useState(DEFAULT_QUOTA_PREFERENCES);
      return (
        <footer className="shell-status-bar">
          <SidebarQuotaSummaryCardView
            rows={rows}
            cards={cards}
            accounts={allAccounts}
            preferences={prefs}
            onPreferences={setPrefs}
            now={now}
            variant="shell"
            side="top"
            align="start"
            open={open}
            onOpenChange={setOpen}
            onRefresh={noop}
            onOpenUsage={noop}
            updatedLabel="刚刚更新"
          />
        </footer>
      );
    }

    await using screen = await render(<ShellQuotaPopoverHarness />);
    screen.container.querySelector<HTMLButtonElement>("[data-sidebar-quota-trigger]")!.click();
    const popup = await vi.waitFor(() => {
      const node = document.querySelector<HTMLElement>("[data-sidebar-quota-popup]");
      expect(node).not.toBeNull();
      return node!;
    });

    expect(popup.textContent).toContain("刚刚更新");
    expect(popup.textContent).not.toContain("更新于 刚刚更新");
    expect(popup.scrollWidth).toBeLessThanOrEqual(popup.clientWidth + 1);

    const progressBar = popup.querySelector<HTMLElement>('[role="progressbar"]')!;
    expect(progressBar.getBoundingClientRect().width).toBeGreaterThan(240);

    await page.getByRole("button", { name: "全部 3 个来源" }).click();
    expect(popup.querySelector('[data-sidebar-quota-card="cursor-none"]')).not.toBeNull();

    await page.getByRole("button", { name: "常显设置" }).click();
    await expect.element(page.getByRole("heading", { name: "常显设置" })).toBeVisible();
  });
});
