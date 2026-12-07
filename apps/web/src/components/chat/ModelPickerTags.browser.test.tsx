import { createRef } from "react";
import { expect, it, vi } from "vite-plus/test";
import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  USAGE_CONTRACT_VERSION,
  UsageDay,
  type ServerProvider,
  type ServerProviderModel,
} from "@t3tools/contracts";
import { createModelCapabilities } from "@t3tools/shared/model";
import { mergeUsage } from "@t3tools/shared/usageMerge";
import { render } from "../../../test/render";
import { testUiLocale } from "../../../test/uiLocale";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { useUsage } from "../../state/usage";
import { ModelPickerContent } from "./ModelPickerContent";

vi.mock(import("../../state/usage"), async (original) => ({
  ...(await original()),
  useUsage: vi.fn(),
}));

function makeReasoningModel(slug: string, name: string, levels: number): ServerProviderModel {
  const options = Array.from({ length: levels }, (_, index) => ({
    id: `level-${index}`,
    label: `L${index + 1}`,
  }));
  return {
    slug,
    name,
    isCustom: false,
    capabilities: createModelCapabilities({
      optionDescriptors: [
        {
          id: "reasoningEffort",
          label: "Reasoning",
          type: "select",
          role: "reasoning",
          currentValue: options[0]!.id,
          options,
        },
      ],
    }),
  };
}

const FIXED_NOW_MS = Date.parse("2026-11-16T16:00:00Z");

function makeInstanceEntry(input: {
  readonly id: string;
  readonly driver: string;
  readonly displayName: string;
  readonly models: readonly ServerProviderModel[];
  readonly usedPercent: number;
}): ProviderInstanceEntry {
  const instanceId = ProviderInstanceId.make(input.id);
  const driverKind = ProviderDriverKind.make(input.driver);
  const nowIso = "2026-11-16T16:00:00.000Z";
  const resetsAt = "2026-11-17T16:00:00.000Z";
  const snapshot: ServerProvider = {
    instanceId,
    driver: driverKind,
    displayName: input.displayName,
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: nowIso,
    models: input.models,
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt: nowIso,
      windows: [
        {
          id: "weekly",
          kind: "weekly",
          label: "Week",
          usedPercent: input.usedPercent,
          resetsAt,
        },
      ],
    },
  };
  return {
    instanceId,
    driverKind,
    displayName: input.displayName,
    enabled: true,
    installed: true,
    status: "ready",
    isDefault: true,
    isAvailable: true,
    snapshot,
    models: input.models,
  };
}

it("renders real-data speed/price tags and respects low-quota priority in ModelPickerContent", async () => {
  using _locale = testUiLocale("zh-CN");
  const nowSpy = vi.spyOn(Date, "now").mockReturnValue(FIXED_NOW_MS);
  const envId = EnvironmentId.make("env-local");
  const merged = mergeUsage(
    [
      {
        environmentId: envId,
        label: "Local",
        summary: {
          contractVersion: USAGE_CONTRACT_VERSION,
          readAt: "2026-11-16T16:00:00Z",
          timeZone: "UTC",
          sinceDay: UsageDay.make("2026-10-18"),
          untilDay: UsageDay.make("2026-11-16"),
          buckets: [],
          sources: [],
          pricing: {
            status: "fresh",
            source: "litellm",
            fetchedAt: null,
            knownModels: 4,
            modelUnitPrices: {
              "gemini-4-neon": 0.00000725,
              "gemini-3.8-flash": 0.00000145,
              "gpt-6-astra": 0.000015,
              "gpt-5.4-mini": 0.000002,
            },
          },
          throughput: [
            {
              provider: "antigravity",
              model: "gemini-3.8-flash",
              outputTokens: 7000,
              modelMs: 50_000,
              turns: 8,
            },
            {
              provider: "codex",
              model: "gpt-5.4-mini",
              outputTokens: 4000,
              modelMs: 50_000,
              turns: 6,
            },
          ],
          scanDurationMs: 1,
        },
      },
    ],
    USAGE_CONTRACT_VERSION,
  );
  vi.mocked(useUsage).mockReturnValue({
    merged,
    environments: [],
    selectedEnvironments: [],
    isPending: false,
    isPartial: false,
    shown: null,
    refresh: vi.fn(async () => {}),
  });

  const agModels = [
    makeReasoningModel("gemini-4-neon", "Gemini 4 Neon", 4),
    makeReasoningModel("gemini-3.8-flash", "Gemini 3.8 Flash", 3),
  ];
  const codexModels = [
    makeReasoningModel("gpt-6-astra", "GPT-6 Astra", 4),
    makeReasoningModel("gpt-5.4-mini", "GPT-5.4 Mini", 3),
  ];
  const agEntry = makeInstanceEntry({
    id: "antigravity",
    driver: "antigravity",
    displayName: "Gemini",
    models: agModels,
    usedPercent: 2,
  });
  const codexEntry = makeInstanceEntry({
    id: "codex",
    driver: "codex",
    displayName: "Codex",
    models: codexModels,
    usedPercent: 95,
  });

  try {
    await using screen = await render(
      <ModelPickerContent
        environmentId={envId}
        activeInstanceId={agEntry.instanceId}
        model="gemini-4-neon"
        lockedProvider={null}
        instanceEntries={[agEntry, codexEntry]}
        modelOptionsByInstance={
          new Map([
            [agEntry.instanceId, agModels],
            [codexEntry.instanceId, codexModels],
          ])
        }
        terminalOpen={false}
        onInstanceModelChange={() => {}}
        searchInputRef={createRef<HTMLInputElement>()}
      />,
      { router: false },
    );

    await screen.getByRole("button", { name: "Gemini" }).click();

    // Antigravity: Neon shows 剩 98%, Flash shows Fast & Low-cost (quota 98% > 20%).
    const metas = [...screen.container.querySelectorAll<HTMLElement>("[data-v9-mp-meta]")].map(
      (node) => node.textContent,
    );
    expect(metas).toEqual(["4 档 · 剩 98%", "3 档 · 极速低价"]);
    const selected = screen.getByRole("option", { name: /Gemini 4 Neon/ }).element();
    const other = screen.getByRole("option", { name: /Gemini 3.8 Flash/ }).element();
    expect(selected.querySelectorAll("[data-v9-mp-check]")).toHaveLength(1);
    expect(other.querySelector("[data-v9-mp-check]")).toBeNull();

    // V9 Spotlight search box with its icon, Chinese placeholder, and shortcut hint.
    const search = document.querySelector("[data-v9-mp-search]");
    expect(search?.querySelector("[data-v9-mp-search-icon]")).not.toBeNull();
    expect(search?.querySelector("input")?.getAttribute("placeholder")).toBe("搜索模型…");
    expect(search?.querySelector("[data-v9-mp-search-kbd]")?.textContent).toBeTruthy();

    // Codex tab: quota is 5% (<= 20%), so even Low-cost gpt-5.4-mini MUST show 剩 5% with data-low.
    await screen.getByRole("button", { name: "返回智能体" }).click();
    const codexTab = screen.getByRole("button", { name: "Codex" });
    await codexTab.click();
    const codexMetaEls = [...screen.container.querySelectorAll<HTMLElement>("[data-v9-mp-meta]")];
    expect(codexMetaEls.map((node) => node.textContent)).toEqual(["4 档 · 剩 5%", "3 档 · 剩 5%"]);
    expect(codexMetaEls.every((node) => node.getAttribute("data-low") === "true")).toBe(true);
    // Undocked pickers (settings/assistant dialogs) must not render the deprecated side cascading effort column
    // or jump the popup width from 416px to 544px.
    expect(screen.container.querySelector("[data-cascading-effort-column]")).toBeNull();
  } finally {
    nowSpy.mockRestore();
    vi.mocked(useUsage).mockReset();
  }
});

it("omits the side cascading effort column when docked so model names never crush beside the cosmic slider", async () => {
  const envId = EnvironmentId.make("env-local");
  const agModels = [makeReasoningModel("gemini-4-neon", "Gemini 4 Neon", 4)];
  const codexModels = [makeReasoningModel("gpt-5.4", "GPT-5.4 Very Long Model Name", 4)];
  const agEntry = makeInstanceEntry({
    id: "antigravity-main",
    driver: "antigravity",
    displayName: "Gemini",
    models: agModels,
    usedPercent: 10,
  });
  const codexEntry = makeInstanceEntry({
    id: "codex-main",
    driver: "codex",
    displayName: "Codex",
    models: codexModels,
    usedPercent: 10,
  });
  vi.mocked(useUsage).mockReturnValue({
    merged: mergeUsage([], USAGE_CONTRACT_VERSION),
    environments: [],
    selectedEnvironments: [],
    isPending: false,
    isPartial: false,
    shown: null,
    refresh: vi.fn(async () => {}),
    lastError: null,
  } as unknown as ReturnType<typeof useUsage>);

  try {
    await using screen = await render(
      <ModelPickerContent
        environmentId={envId}
        activeInstanceId={agEntry.instanceId}
        model="gemini-4-neon"
        lockedProvider={null}
        instanceEntries={[agEntry, codexEntry]}
        modelOptionsByInstance={
          new Map([
            [agEntry.instanceId, agModels],
            [codexEntry.instanceId, codexModels],
          ])
        }
        terminalOpen={false}
        docked
        onInstanceModelChange={() => {}}
        searchInputRef={createRef<HTMLInputElement>()}
      />,
      { router: false },
    );

    await screen.getByRole("button", { name: "Codex" }).click();
    expect(screen.container.querySelector("[data-cascading-effort-column]")).toBeNull();
    expect(screen.container.textContent).toContain("GPT-5.4 Very Long Model Name");
  } finally {
    vi.mocked(useUsage).mockReset();
  }
});

it("keeps undocked popups at 416px without a cascading effort column and formats sub-provider labels with middle dot", async () => {
  const envId = EnvironmentId.make("env-local");
  const baseEntry = makeInstanceEntry({
    id: "antigravity-sub",
    driver: "antigravity",
    displayName: "Gemini",
    models: [
      {
        ...makeReasoningModel("gemini-4-neon", "Gemini 4 Neon", 4),
        subProvider: "Vertex",
      },
    ],
    usedPercent: 10,
  });
  const subEntry: ProviderInstanceEntry = {
    ...baseEntry,
    snapshot: {
      ...baseEntry.snapshot,
      subProviders: [{ name: "Vertex" }],
    },
  };
  vi.mocked(useUsage).mockReturnValue({
    merged: mergeUsage([], USAGE_CONTRACT_VERSION),
    environments: [],
    selectedEnvironments: [],
    isPending: false,
    isPartial: false,
    shown: null,
    refresh: vi.fn(async () => {}),
  });

  try {
    await using screen = await render(
      <div data-v9-model-picker-popup="" style={{ width: "416px" }}>
        <ModelPickerContent
          environmentId={envId}
          activeInstanceId={subEntry.instanceId}
          model="gemini-4-neon"
          lockedProvider={null}
          instanceEntries={[subEntry]}
          modelOptionsByInstance={new Map([[subEntry.instanceId, subEntry.models]])}
          terminalOpen={false}
          onInstanceModelChange={() => {}}
          searchInputRef={createRef<HTMLInputElement>()}
        />
      </div>,
      { router: false },
    );

    const popup = screen.container.querySelector<HTMLElement>("[data-v9-model-picker-popup]")!;
    expect(popup.style.width).toBe("416px");
    expect(screen.container.querySelector("[data-cascading-effort-column]")).toBeNull();
    expect(screen.container.textContent).toContain("Gemini · Vertex");
    expect(screen.container.textContent).not.toContain("Gemini ? Vertex");
  } finally {
    vi.mocked(useUsage).mockReset();
  }
});

it("keeps a single vertically scrollable container for both short and virtualized (>48) model lists", async () => {
  const envId = EnvironmentId.make("env-local");
  vi.mocked(useUsage).mockReturnValue({
    merged: mergeUsage([], USAGE_CONTRACT_VERSION),
    environments: [],
    selectedEnvironments: [],
    isPending: false,
    isPartial: false,
    shown: null,
    refresh: vi.fn(async () => {}),
  });

  const makeModels = (count: number) =>
    Array.from({ length: count }, (_, index) =>
      makeReasoningModel(`devin-model-${index + 1}`, `Devin Model ${index + 1}`, 3),
    );

  const countScrollableNodes = (root: HTMLElement): HTMLElement[] =>
    [root, ...Array.from(root.querySelectorAll<HTMLElement>("*"))].filter((node) => {
      const overflowY = getComputedStyle(node).overflowY;
      return (
        (overflowY === "auto" || overflowY === "scroll") &&
        node.scrollHeight > node.clientHeight + 2
      );
    });

  try {
    for (const [count, expectVirtualized] of [
      [15, false],
      [60, true],
    ] as const) {
      const models = makeModels(count);
      const entry = makeInstanceEntry({
        id: `devin-${count}`,
        driver: "acpRegistry",
        displayName: "Devin",
        models,
        usedPercent: 10,
      });

      await using screen = await render(
        <div data-v9-model-picker-popup="" style={{ width: "416px" }}>
          <ModelPickerContent
            environmentId={envId}
            activeInstanceId={entry.instanceId}
            model={models[0]!.slug}
            lockedProvider={null}
            instanceEntries={[entry]}
            modelOptionsByInstance={new Map([[entry.instanceId, models]])}
            terminalOpen={false}
            docked
            onInstanceModelChange={() => {}}
            searchInputRef={createRef<HTMLInputElement>()}
          />
        </div>,
        { router: false },
      );

      await vi.waitFor(() => {
        const wrap = screen.container.querySelector<HTMLElement>("[data-v9-mp-list-wrap]")!;
        expect(wrap).not.toBeNull();
        expect(wrap.getAttribute("data-v9-virtualized") === "true").toBe(expectVirtualized);
        const scrollables = countScrollableNodes(wrap);
        expect(scrollables).toHaveLength(1);
        const scroller = scrollables[0]!;
        if (expectVirtualized) {
          expect(getComputedStyle(wrap).overflowY).toBe("hidden");
          expect(scroller).not.toBe(wrap);
        } else {
          expect(scroller).toBe(wrap);
        }
        expect(scroller.clientHeight).toBeGreaterThan(150);
        expect(scroller.clientHeight).toBeLessThanOrEqual(216);
        expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight + 100);
        scroller.scrollTop = 120;
        expect(scroller.scrollTop).toBeGreaterThan(0);
      });
    }
  } finally {
    vi.mocked(useUsage).mockReset();
  }
});
