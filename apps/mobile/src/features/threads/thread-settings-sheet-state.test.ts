import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";

import { ProviderInstanceId, type ProviderOptionSelection } from "@t3tools/contracts";
import { getProviderOptionDescriptors } from "@t3tools/shared/model";

import { CODEX_QUOTA_POOL_GROUP_KEY } from "../../custom/codexQuotaPool";
import type { ModelOption } from "../../lib/modelOptions";
import { appAtomRegistry } from "../../state/atom-registry";
import { modelOptionMemoryAtom } from "../../state/use-composer-drafts";
import {
  rememberModelOptions,
  withRememberedModelOptions,
} from "../../state/use-model-option-memory";
import {
  canCommitPendingModel,
  pendingModelAfterPress,
  quickModelOptions,
  singleAvailableThreadModelAgent,
  threadModelAgents,
  visibleCatalogModels,
} from "./thread-settings-sheet-state";

function modelOption(
  model: string,
  options: ReadonlyArray<ProviderOptionSelection> = [],
): ModelOption {
  return {
    key: `codex:${model}`,
    label: model,
    subtitle: "",
    providerKey: "codex",
    providerLabel: "Codex",
    providerDriver: "codex",
    isDefault: false,
    isLegacy: false,
    capabilities: {
      optionDescriptors: [
        {
          id: "effort",
          label: "Reasoning",
          type: "select",
          options: [
            { id: "medium", label: "Medium", isDefault: true },
            { id: "high", label: "High" },
          ],
          currentValue: "medium",
        },
        {
          id: "serviceTier",
          label: "Service Tier",
          type: "select",
          options: [
            { id: "default", label: "Standard", isDefault: true },
            { id: "priority", label: "Fast" },
          ],
          currentValue: "default",
        },
      ],
    },
    selection: {
      instanceId: ProviderInstanceId.make("codex"),
      model,
      options,
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  appAtomRegistry.set(modelOptionMemoryAtom, {});
});

describe("thread settings sheet state", () => {
  it("lists the active channel first and retains all pooled Codex models in one agent", () => {
    const poolModels = [modelOption("gpt-primary"), modelOption("gpt-backup")];
    const active = { ...modelOption("second-model"), subtitle: "Second" };
    const groups = [
      { providerKey: CODEX_QUOTA_POOL_GROUP_KEY, providerLabel: "Codex", models: poolModels },
      {
        providerKey: "other",
        providerLabel: "Other",
        models: [active],
        subProviders: [{ name: "First", unavailableReason: "Sign in" }, { name: "Second" }],
      },
    ];
    const agents = threadModelAgents(groups, (option) => option === active);
    expect(agents.map(({ label, selected, disabled }) => [label, selected, disabled])).toEqual([
      ["Other · Second", true, false],
      ["Codex", false, false],
      ["Other · First", false, true],
    ]);
    expect(agents[1]?.group.models).toEqual(poolModels);
    expect(singleAvailableThreadModelAgent(agents)).toBeUndefined();
    expect(
      singleAvailableThreadModelAgent(threadModelAgents(groups.slice(1), () => false))?.model,
    ).toBe(active);
  });

  it("keeps the displayed model ahead of favorites without truncating the favorites page", () => {
    const models = Array.from({ length: 8 }, (_, i) => modelOption(String(i)));
    const current = models[7]!;
    const catalog = {
      models,
      providerLabel: "Codex",
      isDisplayed: (model: ModelOption) => model === current,
      favoriteKeys: new Set(models.slice(0, 7).map((model) => model.key)),
      query: "",
      showLegacy: false,
    };
    const agents = threadModelAgents(
      [{ providerKey: "codex", providerLabel: "Codex", models }],
      catalog.isDisplayed,
    );
    expect(visibleCatalogModels({ ...catalog, favoritesOnly: false })[0]).toBe(current);
    expect(quickModelOptions(agents, catalog.favoriteKeys)).toEqual([
      current,
      ...models.slice(0, 5),
    ]);
    expect(visibleCatalogModels({ ...catalog, favoritesOnly: true })).toEqual(models.slice(0, 7));
  });

  it("fills quick picks from usable channels without repeating current or favorite models", () => {
    const current = modelOption("current");
    const alternative = modelOption("alternative");
    const favorite = { ...modelOption("favorite"), isLegacy: true };
    const blocked = { ...modelOption("blocked"), subtitle: "Offline" };
    const hidden = { ...modelOption("hidden"), isHidden: true };
    const unavailable = { ...modelOption("missing"), isUnavailable: true };
    const other = modelOption("other");
    const agents = threadModelAgents(
      [
        {
          providerKey: "other",
          providerLabel: "Other",
          models: [other, blocked],
          subProviders: [{ name: "Offline", unavailableReason: "Sign in" }],
        },
        {
          providerKey: "codex",
          providerLabel: "Codex",
          models: [hidden, unavailable, alternative, favorite, current],
        },
      ],
      (model) => model === current,
    );
    const favorites = new Set(
      [current, favorite, hidden, unavailable, blocked, other].map((model) => model.key),
    );
    expect(quickModelOptions(agents, favorites)).toEqual([current, favorite, other, alternative]);
    expect(quickModelOptions(agents, new Set())).toEqual([current, alternative, other]);
  });

  it("preserves in-progress edits when the staged model is pressed again", () => {
    rememberModelOptions("codex", "gpt-next", [{ id: "effort", value: "medium" }]);
    const pending = modelOption("gpt-next", [{ id: "effort", value: "high" }]);

    expect(
      pendingModelAfterPress({
        current: pending,
        pressed: modelOption("gpt-next"),
        pressedIsApplied: false,
        restoreSelection: withRememberedModelOptions,
      })?.selection.options,
    ).toEqual([{ id: "effort", value: "high" }]);
  });

  it("previews remembered options before Save when switching models", () => {
    const remembered = [
      { id: "effort", value: "high" },
      { id: "serviceTier", value: "priority" },
    ];
    rememberModelOptions("codex", "gpt-other", remembered);
    const pressed = modelOption("gpt-other");

    const pending = pendingModelAfterPress({
      current: modelOption("gpt-next"),
      pressed,
      pressedIsApplied: false,
      restoreSelection: withRememberedModelOptions,
    });

    expect(pending?.selection).toEqual({ ...pressed.selection, options: remembered });
    const preview = getProviderOptionDescriptors({
      caps: pressed.capabilities!,
      selections: pending?.selection.options,
    });
    expect(preview.map(({ id, currentValue }) => ({ id, value: currentValue }))).toEqual(
      remembered,
    );
    expect(pending?.selection).toEqual(withRememberedModelOptions(pressed.selection));
  });

  it("keeps catalog defaults for scheduled-task picks even when options are remembered", () => {
    rememberModelOptions("codex", "gpt-other", [
      { id: "effort", value: "high" },
      { id: "serviceTier", value: "priority" },
    ]);
    const pressed = modelOption("gpt-other");

    const pending = pendingModelAfterPress({
      current: modelOption("gpt-next"),
      pressed,
      pressedIsApplied: false,
    });

    expect(pending?.selection).toEqual(pressed.selection);
    const preview = getProviderOptionDescriptors({
      caps: pressed.capabilities!,
      selections: pending?.selection.options,
    });
    expect(preview.map(({ id, currentValue }) => ({ id, value: currentValue }))).toEqual([
      { id: "effort", value: "medium" },
      { id: "serviceTier", value: "default" },
    ]);
  });

  // regression: #16816 sync model favorites and visibility across clients
  it("cannot select a hidden model exposed only for visibility management", () => {
    const pending = modelOption("gpt-next");
    expect(
      canCommitPendingModel(pending, [
        { providerKey: "codex", providerLabel: "Codex", models: [{ ...pending, isHidden: true }] },
      ]),
    ).toBe(false);
  });

  it("cannot save a staged model after sign-out removes it from the catalog", () => {
    const pending = modelOption("gemini-native");
    const group = { providerKey: "codex", providerLabel: "Codex", models: [pending] };

    expect(canCommitPendingModel(pending, [group])).toBe(true);
    expect(canCommitPendingModel(pending, [])).toBe(false);
    expect(
      canCommitPendingModel(pending, [
        {
          ...group,
          models: [{ ...pending, isUnavailable: true }],
        },
      ]),
    ).toBe(false);
  });

  it("finds legacy models by search without enabling Show legacy models", () => {
    const current = modelOption("gpt-next");
    const legacy = { ...modelOption("claude-opus-4-8"), label: "Claude Opus 4.8", isLegacy: true };
    const visible = (query: string) =>
      visibleCatalogModels({
        models: [current, legacy],
        providerLabel: "Codex",
        query,
        favoriteKeys: new Set(),
        favoritesOnly: false,
        showLegacy: false,
        isDisplayed: () => false,
      }).map((model) => model.label);

    expect(visible("")).toEqual(["gpt-next"]);
    expect(visible("   ")).toEqual(["gpt-next"]);
    expect(visible("Claude Opus 4.8")).toEqual(["Claude Opus 4.8"]);
  });
});
