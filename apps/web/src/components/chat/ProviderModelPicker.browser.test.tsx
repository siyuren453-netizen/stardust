import {
  DEFAULT_CLIENT_SETTINGS,
  ProviderDriverKind,
  ProviderInstanceId,
  type ModelSelection,
} from "@t3tools/contracts";
import { compileResolvedKeybindingsConfig } from "@t3tools/shared/keybindings";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";
import { __setClientSettingsForTests } from "../../hooks/useSettings";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { ProviderModelPicker } from "./ProviderModelPicker";

it("shows the saved model as unavailable without offering to select it from an empty catalog", async () => {
  const instanceId = ProviderInstanceId.make("acp-agent");
  const slug = "saved-model";
  const entries = deriveProviderInstanceEntries([
    {
      instanceId,
      driver: ProviderDriverKind.make("acpRegistry"),
      displayName: "Agent",
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [],
      slashCommands: [],
      skills: [],
    },
  ]);
  const onInstanceModelChange = vi.fn();
  await using screen = await render(
    <ProviderModelPicker
      environmentId={null}
      activeInstanceId={instanceId}
      model={slug}
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={new Map([[instanceId, [{ slug, name: slug, isUnavailable: true }]]])}
      triggerAriaLabel="Choose model"
      onInstanceModelChange={onInstanceModelChange}
    />,
  );
  await screen.getByRole("button", { name: "Choose model" }).click();
  const search = page.getByRole("combobox");
  await search.fill(slug);
  const row = page.getByRole("option", { name: /saved-model.*Unavailable/ });
  await expect.element(row).toHaveAttribute("aria-disabled", "true");
  await userEvent.keyboard("{ArrowDown}{Enter}");
  expect(onInstanceModelChange).not.toHaveBeenCalled();
});

it.each([false, true])(
  "opens on the active agent and supports keyboard navigation and returning (composer owned: %s)",
  async (isComposerOwned) => {
    const entries = deriveProviderInstanceEntries(
      Array.from({ length: 8 }, (_, index) => ({
        instanceId: ProviderInstanceId.make(`claude-${index}`),
        driver: ProviderDriverKind.make("claudeAgent"),
        displayName: `Claude account ${index + 1}`,
        enabled: true,
        installed: true,
        version: null,
        status: "ready" as const,
        auth: { status: "authenticated" as const },
        checkedAt: "2026-01-01T00:00:00.000Z",
        models: [],
        slashCommands: [],
        skills: [],
      })),
    );
    const modelOptions = new Map(
      entries.map((entry, index) => [
        entry.instanceId,
        [{ slug: `model-${index}`, name: `Model ${index + 1}` }],
      ]),
    );
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      favorites: [{ provider: entries[7]!.instanceId, model: "model-7" }],
    });
    using _settings = {
      [Symbol.dispose]: () => __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS),
    };
    await using screen = await render(
      <ProviderModelPicker
        environmentId={null}
        isComposerOwned={isComposerOwned}
        activeInstanceId={entries[0]!.instanceId}
        model="model-0"
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={modelOptions}
        triggerAriaLabel="Choose model"
        onInstanceModelChange={() => {}}
      />,
    );
    await screen.getByRole("button", { name: "Choose model" }).click();
    const toolbar = page.getByRole("toolbar", { name: "Agents" });
    const first = toolbar.getByRole("button", { name: "Claude account 1", exact: true });
    const last = toolbar.getByRole("button", { name: "Claude account 8", exact: true });
    await expect.element(first).toHaveFocus();
    await expect.element(first).toHaveAttribute("aria-pressed", "true");
    await expect.element(page.getByRole("option", { name: /Model 1/ })).not.toBeInTheDocument();

    await toolbar.getByRole("button", { name: "Frequent" }).click();
    await expect.element(page.getByRole("option", { name: /Model 8\b/ })).toBeVisible();
    await expect.element(page.getByRole("option", { name: /Model 1\b/ })).not.toBeInTheDocument();
    await userEvent.keyboard("{ArrowLeft}");
    await expect.element(first).toHaveFocus();

    const search = page.getByRole("combobox");
    await search.fill("Model");
    await expect.element(page.getByRole("option", { name: /Model 1\b/ })).toBeVisible();
    await expect.element(page.getByRole("option", { name: /Model 8\b/ })).toBeVisible();
    await search.fill("");
    await userEvent.keyboard("{ArrowDown}");
    await userEvent.keyboard("{ArrowDown}".repeat(7));
    await expect.element(last).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("option", { name: /Model 8\b/ })).toBeVisible();
    await expect.element(page.getByRole("option", { name: /Model 1\b/ })).not.toBeInTheDocument();
    await search.fill("Model 1");
    await expect.element(page.getByRole("option", { name: /Model 1\b/ })).not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await expect.element(first).toHaveFocus();

    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard("{Backspace}");
    await expect.element(first).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await page.getByRole("button", { name: "Back to agents" }).click();
    await expect.element(first).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(search).not.toBeInTheDocument();
  },
);

it("keeps a saved Codex favorite on the new catalog row when another model is selected", async () => {
  const id = ProviderInstanceId.make("codex");
  const models = ["gpt-6.3-astra", "gpt-6.2-sol"].map((slug) => ({
    slug,
    name: slug,
    isCustom: false,
    capabilities: null,
  }));
  const entries = deriveProviderInstanceEntries([
    {
      instanceId: id,
      driver: ProviderDriverKind.make("codex"),
      displayName: "Codex",
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models,
      slashCommands: [],
      skills: [],
    },
  ]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    favorites: [{ provider: id, model: "codex/gpt-6.3-astra" }],
  });
  using _settings = {
    [Symbol.dispose]: () => __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS),
  };
  await using screen = await render(
    <ProviderModelPicker
      environmentId={null}
      groupCodexAccounts
      activeInstanceId={id}
      model="gpt-6.2-sol"
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={new Map([[id, models]])}
      triggerAriaLabel="Choose model"
      onInstanceModelChange={() => {}}
    />,
  );
  await screen.getByRole("button", { name: "Choose model" }).click();
  const row = page.getByRole("option", { name: /6.3 Astra/i });
  await expect.element(row).toBeVisible();
  expect(row.element().querySelector("[data-v9-mp-fav-btn]")?.getAttribute("aria-label")).toBe(
    "Remove from favorites",
  );
});

it("groups Codex accounts and keeps shared and account-only models selectable", async () => {
  const [primary, backup] = deriveProviderInstanceEntries(
    ["Primary", "Backup"].map((label) => ({
      instanceId: ProviderInstanceId.make(`codex-${label}`),
      displayName: `Codex ${label}`,
      continuation: { groupKey: label },
      driver: ProviderDriverKind.make("codex"),
      enabled: true,
      installed: true,
      version: null,
      status: "ready" as const,
      auth: { status: "authenticated" as const },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [],
      slashCommands: [],
      skills: [],
    })),
  );
  const change = vi.fn();
  const toggle = vi.fn();
  const shared = { slug: "shared-model", name: "Shared model" };
  const extra = { slug: "backup-model", name: "Backup-only model" };
  const options = new Map([
    [primary!.instanceId, [shared]],
    [backup!.instanceId, [shared, extra]],
  ]);
  const picker = (locked = false) => (
    <ProviderModelPicker
      environmentId={null}
      groupCodexAccounts
      activeInstanceId={primary!.instanceId}
      model={shared.slug}
      lockedProvider={locked ? primary!.driverKind : null}
      lockedContinuationGroupKey={locked ? "Primary" : null}
      instanceEntries={[primary!, backup!]}
      modelOptionsByInstance={options}
      triggerAriaLabel="Choose model"
      onInstanceModelChange={change}
      onToggleModel={toggle}
    />
  );
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    favorites: [
      { provider: primary!.instanceId, model: shared.slug },
      { provider: backup!.instanceId, model: shared.slug },
    ],
  });
  using _settings = {
    [Symbol.dispose]: () => __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS),
  };
  await using screen = await render(picker());
  await screen.getByRole("button", { name: "Choose model" }).click();
  await expect.element(page.getByRole("toolbar", { name: "Agents" })).not.toBeInTheDocument();
  await expect
    .element(page.getByRole("button", { name: "Back to agents" }))
    .not.toBeInTheDocument();
  const sharedRow = page.getByRole("option", { name: /Shared model/ });
  await expect.element(sharedRow).toBeVisible();
  expect(sharedRow.elements()).toHaveLength(1);
  const search = page.getByRole("combobox");
  await search.fill("Shared model");
  await expect.element(sharedRow).toBeVisible();
  expect(sharedRow.elements()).toHaveLength(1);
  await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
  expect(toggle).toHaveBeenCalledWith(primary!.instanceId, shared.slug);
  await search.fill("Backup-only model");
  await page.getByRole("option", { name: /Backup-only model/ }).click();
  expect(change).toHaveBeenCalledWith(backup!.instanceId, extra.slug);
  await screen.rerender(picker(true));
  await screen.getByRole("button", { name: "Choose model" }).click();
  await page.getByRole("combobox").fill("Backup-only model");
  await expect
    .element(page.getByRole("option", { name: /Backup-only model/ }))
    .not.toBeInTheDocument();
});

it("keeps custom-endpoint Codex outside the grouped Codex pool tab", async () => {
  const [officialPrimary, officialBackup, thirdPartyCodex] = deriveProviderInstanceEntries([
    {
      instanceId: ProviderInstanceId.make("codex-official-1"),
      displayName: "Codex Primary",
      driver: ProviderDriverKind.make("codex"),
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [],
      slashCommands: [],
      skills: [],
    },
    {
      instanceId: ProviderInstanceId.make("codex-official-2"),
      displayName: "Codex Backup",
      driver: ProviderDriverKind.make("codex"),
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [],
      slashCommands: [],
      skills: [],
    },
    {
      instanceId: ProviderInstanceId.make("codex-bb"),
      displayName: "ChatGPT - BB",
      driver: ProviderDriverKind.make("codex"),
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: {
        status: "authenticated",
        type: "customEndpoint",
        endpoint: "https://bb.example.test/v1",
      },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [],
      slashCommands: [],
      skills: [],
    },
  ]);

  const options = new Map([
    [officialPrimary!.instanceId, [{ slug: "gpt-5.4", name: "GPT-5.4 Official · ChatGPT" }]],
    [officialBackup!.instanceId, [{ slug: "gpt-5.4", name: "GPT-5.4 Official · ChatGPT" }]],
    [thirdPartyCodex!.instanceId, [{ slug: "gpt-5.4-bb", name: "GPT-5.4 BB Relay" }]],
  ]);

  await using screen = await render(
    <ProviderModelPicker
      environmentId={null}
      groupCodexAccounts
      activeInstanceId={officialPrimary!.instanceId}
      model="gpt-5.4"
      lockedProvider={null}
      instanceEntries={[officialPrimary!, officialBackup!, thirdPartyCodex!]}
      modelOptionsByInstance={options}
      triggerAriaLabel="Choose model"
      onInstanceModelChange={() => {}}
    />,
  );

  await screen.getByRole("button", { name: "Choose model" }).click();
  const tabs = page.getByRole("toolbar", { name: "Agents" });
  await expect.element(tabs.getByRole("button", { name: "Codex", exact: true })).toBeVisible();
  await expect
    .element(tabs.getByRole("button", { name: "ChatGPT - BB", exact: true }))
    .toBeVisible();
  expect(tabs.element().querySelectorAll("[data-model-picker-provider]")).toHaveLength(2);

  await tabs.getByRole("button", { name: "Codex", exact: true }).click();
  await expect.element(page.getByRole("option", { name: /^5\.4 Official\s*,/ })).toBeVisible();
  await expect.element(page.getByRole("option", { name: /5\.4 BB Relay/ })).not.toBeInTheDocument();

  await page.getByRole("button", { name: "Back to agents" }).click();
  await tabs.getByRole("button", { name: "ChatGPT - BB", exact: true }).click();
  await expect.element(page.getByRole("option", { name: /^5\.4 BB Relay\s*,/ })).toBeVisible();
  await expect.element(page.getByRole("option", { name: /5\.4 Official/ })).not.toBeInTheDocument();
});

it("keeps each registry image when adding a model from another ACP agent", async () => {
  const icons = [
    "https://cdn.agentclientprotocol.com/registry/icons/picker-explicit.svg",
    "https://cdn.agentclientprotocol.com/registry/v1/latest/picker-by-id.svg",
  ];
  const cache = await caches.open("t3-acp-registry-icons-v1");
  await using _cachedIcons = {
    async [Symbol.asyncDispose]() {
      await Promise.all(icons.map((url) => cache.delete(url)));
    },
  };
  for (const [index, url] of icons.entries()) {
    await cache.put(
      url,
      new Response(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${11 + index * 6}" height="10"><path d="M0 0h10v10H0z"/></svg>`,
        { headers: { "content-type": "image/svg+xml" } },
      ),
    );
  }
  const entries = deriveProviderInstanceEntries(
    ["First", "Second"].map((name) => ({
      instanceId: ProviderInstanceId.make(name.toLowerCase()),
      driver: ProviderDriverKind.make("acpRegistry"),
      displayName: `${name} agent`,
      enabled: true,
      installed: true,
      version: null,
      status: "ready" as const,
      auth: { status: "authenticated" as const },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [
        { slug: name.toLowerCase(), name: `${name} model`, isCustom: false, capabilities: {} },
      ],
      slashCommands: [],
      skills: [],
    })),
  ).map((entry, index) => ({
    ...entry,
    ...(index === 0 ? { acpRegistryIconUrl: icons[0] } : { acpRegistryAgentId: "picker-by-id" }),
  }));
  const first = { instanceId: entries[0]!.instanceId, model: "first" };
  const options = new Map(entries.map((entry) => [entry.instanceId, entry.models]));

  function Picker() {
    const [selection, setSelection] = useState<ReadonlyArray<ModelSelection>>([first]);
    return (
      <ProviderModelPicker
        environmentId={null}
        activeInstanceId={first.instanceId}
        model={first.model}
        {...(selection.length > 1 ? { selectedModels: selection } : {})}
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={options}
        onToggleModel={(instanceId, model) => setSelection([...selection, { instanceId, model }])}
        onInstanceModelChange={(instanceId, model) => setSelection([{ instanceId, model }])}
      />
    );
  }

  await using screen = await render(<Picker />);
  const imageWidths = () =>
    Array.from(
      screen.container.querySelectorAll<HTMLImageElement>("[data-chat-provider-model-picker] img"),
      (image) => image.naturalWidth,
    );
  await vi.waitFor(() => expect(imageWidths()).toEqual([11]));
  await screen.getByRole("button", { name: "First model", exact: true }).click();
  await page.getByRole("button", { name: "Second agent", exact: true }).click();
  await userEvent.keyboard("{Shift>}");
  try {
    await page.getByRole("option", { name: /Second model/ }).click();
  } finally {
    await userEvent.keyboard("{/Shift}");
  }
  await userEvent.keyboard("{Escape}{Escape}");
  await vi.waitFor(() => expect(imageWidths()).toEqual([11, 17]));
});

it("keeps a docked picker open after a pick and hands focus to that model's effort", async () => {
  const instanceId = ProviderInstanceId.make("codex");
  const entries = deriveProviderInstanceEntries([
    {
      instanceId,
      driver: ProviderDriverKind.make("codex"),
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [],
      slashCommands: [],
      skills: [],
    },
  ]);
  const options = new Map([
    [
      instanceId,
      [
        { slug: "original", name: "Original model" },
        { slug: "second", name: "Second model" },
        { slug: "plain", name: "Plain model" },
      ],
    ],
  ]);
  // The last level is the selected one; "plain" has no effort to pick.
  const levels: Record<string, ReadonlyArray<string>> = {
    original: ["Low", "High"],
    second: ["Medium"],
    plain: [],
  };

  function Picker() {
    const [model, setModel] = useState("original");
    return (
      <ProviderModelPicker
        environmentId={null}
        activeInstanceId={instanceId}
        model={model}
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={options}
        triggerAriaLabel="Choose model"
        onInstanceModelChange={(_, selected) => setModel(selected)}
        effortColumn={(levels[model] ?? []).map((level, index, all) => (
          <button
            key={level}
            type="button"
            role="radio"
            aria-checked={index === all.length - 1}
            data-effort-row
            data-effort-level
          >
            {level}
          </button>
        ))}
      />
    );
  }

  await using screen = await render(<Picker />);
  await screen.getByRole("button", { name: "Choose model" }).click();
  const search = page.getByPlaceholder("Search models...");
  await expect.element(search).toHaveFocus();
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(page.getByRole("radio", { name: "High" })).toHaveFocus();
  await userEvent.keyboard("{ArrowLeft}");
  await expect.element(search).toHaveFocus();

  await page.getByRole("option", { name: /Second model/ }).click();
  await expect.element(page.getByRole("radio", { name: "Medium" })).toHaveFocus();

  await page.getByRole("option", { name: /Plain model/ }).click();
  await page.getByRole("option", { name: /Second model/ }).click();
  await expect.element(page.getByRole("radio", { name: "Medium" })).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(search).not.toBeInTheDocument();
});

it("lists a model reported twice by one provider once, with contiguous jump shortcuts", async () => {
  const instanceId = ProviderInstanceId.make("claude");
  const entries = deriveProviderInstanceEntries([
    {
      instanceId,
      driver: ProviderDriverKind.make("claudeAgent"),
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [],
      slashCommands: [],
      skills: [],
    },
  ]);
  const options = new Map([
    [
      instanceId,
      ["a", "b", "c", "c", "d", "d"].map((slug) => ({
        slug,
        name: `Model ${slug.toUpperCase()}`,
      })),
    ],
  ]);
  const keybindings = compileResolvedKeybindingsConfig(
    ([1, 2, 3, 4, 5, 6] as const).map((index) => ({
      key: `mod+${index}`,
      command: `modelPicker.jump.${index}` as const,
      when: "modelPickerOpen",
    })),
  );

  await using screen = await render(
    <ProviderModelPicker
      environmentId={null}
      activeInstanceId={instanceId}
      model="a"
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={options}
      keybindings={keybindings}
      triggerAriaLabel="Choose model"
      onInstanceModelChange={() => {}}
    />,
  );
  await screen.getByRole("button", { name: "Choose model" }).click();
  await expect.element(page.getByRole("option", { name: /Model A/ })).toBeVisible();
  await vi.waitFor(() =>
    expect(
      page
        .getByRole("option")
        .elements()
        .map((row) => [
          row.textContent?.match(/Model [A-Z]/)?.[0],
          row.querySelector("kbd")?.textContent?.slice(-1),
        ]),
    ).toEqual([
      ["Model A", "1"],
      ["Model B", "2"],
      ["Model C", "3"],
      ["Model D", "4"],
    ]),
  );
});

it("opens on the active provider when every favorite belongs to a disabled provider", async () => {
  const entries = deriveProviderInstanceEntries(
    ["Codex", "Claude"].map((name) => ({
      instanceId: ProviderInstanceId.make(name.toLowerCase()),
      driver: ProviderDriverKind.make(name.toLowerCase()),
      enabled: name === "Codex",
      installed: true,
      version: null,
      status: "ready" as const,
      auth: { status: "authenticated" as const },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [
        { slug: name.toLowerCase(), name: `${name} model`, isCustom: false, capabilities: {} },
      ],
      slashCommands: [],
      skills: [],
    })),
  );
  const [codex, claude] = entries;
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    favorites: [{ provider: claude!.instanceId, model: "claude" }],
  });
  using _settings = {
    [Symbol.dispose]: () => __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS),
  };

  await using screen = await render(
    <ProviderModelPicker
      environmentId={null}
      activeInstanceId={codex!.instanceId}
      model="codex"
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={new Map(entries.map((entry) => [entry.instanceId, entry.models]))}
      triggerAriaLabel="Choose model"
      onInstanceModelChange={() => {}}
    />,
  );
  await screen.getByRole("button", { name: "Choose model" }).click();
  await expect.element(page.getByRole("option", { name: /Codex model/ })).toBeVisible();
});

it("keeps the touch keyboard down while choosing a provider", async () => {
  const entries = deriveProviderInstanceEntries(
    ["Codex", "Claude"].map((name) => ({
      instanceId: ProviderInstanceId.make(name.toLowerCase()),
      driver: ProviderDriverKind.make(name.toLowerCase()),
      enabled: true,
      installed: true,
      version: null,
      status: "ready" as const,
      auth: { status: "authenticated" as const },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [
        { slug: name.toLowerCase(), name: `${name} model`, isCustom: false, capabilities: {} },
      ],
      slashCommands: [],
      skills: [],
    })),
  );
  const [codex] = entries;
  const matchMedia = window.matchMedia.bind(window);
  using _touch = vi.spyOn(window, "matchMedia").mockImplementation((query) =>
    query === "(pointer: coarse)"
      ? ({
          matches: true,
          media: query,
          onchange: null,
          addEventListener: () => {},
          removeEventListener: () => {},
          addListener: () => {},
          removeListener: () => {},
          dispatchEvent: () => false,
        } as MediaQueryList)
      : matchMedia(query),
  );

  await using screen = await render(
    <ProviderModelPicker
      environmentId={null}
      activeInstanceId={codex!.instanceId}
      model="codex"
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={new Map(entries.map((entry) => [entry.instanceId, entry.models]))}
      triggerAriaLabel="Choose model"
      onInstanceModelChange={() => {}}
    />,
  );
  await screen.getByRole("button", { name: "Choose model" }).click();
  const search = page.getByPlaceholder("Search models...");
  const popup = search.element().closest('[data-slot="popover-popup"]');
  await vi.waitFor(() => expect(document.activeElement).toBe(popup));

  await page.getByRole("button", { name: /^Claude/ }).click();
  await expect.element(page.getByRole("option", { name: /Claude model/ })).toBeVisible();
  await expect.element(search).not.toHaveFocus();
});

it("shortens the option summary before the model name in the split composer trigger", async () => {
  const entries = deriveProviderInstanceEntries([
    {
      instanceId: ProviderInstanceId.make("devin"),
      driver: ProviderDriverKind.make("acpRegistry"),
      displayName: "Devin",
      enabled: true,
      installed: true,
      version: null,
      status: "ready" as const,
      auth: { status: "authenticated" as const },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [],
      slashCommands: [],
      skills: [],
    },
  ]);
  await using screen = await render(
    <div style={{ display: "flex", width: 300 }}>
      <ProviderModelPicker
        environmentId={null}
        activeInstanceId={entries[0]!.instanceId}
        model="opus"
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={
          new Map([[entries[0]!.instanceId, [{ slug: "opus", name: "Claude Opus 5.5" }]]])
        }
        triggerAriaLabel="Choose model"
        triggerDetail="Bypass Permissions · High · Standard"
        isComposerOwned
        splitComposerTrigger
        onInstanceModelChange={() => {}}
      />
    </div>,
  );
  const trigger = screen.getByRole("button", { name: /Choose model/ }).element();
  const label = trigger.querySelector<HTMLElement>("[data-chat-provider-model-picker-label]")!;
  const detail = [...trigger.querySelectorAll<HTMLElement>("span")].find((span) =>
    span.textContent?.startsWith("· Bypass"),
  )!;
  expect(label.textContent).toBe("Claude Opus 5.5");
  expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth);
  expect(detail.scrollWidth).toBeGreaterThan(detail.clientWidth);

  // With room to spare, the whole summary shows.
  (trigger.parentElement as HTMLElement).style.width = "640px";
  await expect.poll(() => detail.scrollWidth <= detail.clientWidth).toBe(true);
});

it("keeps the docked home picker inside a narrow workspace beside the sidebar", async () => {
  const { innerWidth, innerHeight } = window;
  await page.viewport(800, 720);
  await using _viewport = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
  const id = ProviderInstanceId.make("codex");
  await using screen = await render(
    <main
      data-slot="workspace-main-shell"
      className="fixed inset-y-0 right-0 flex w-96 items-end p-4"
    >
      <ProviderModelPicker
        environmentId={null}
        activeInstanceId={id}
        model="test"
        lockedProvider={null}
        instanceEntries={[]}
        modelOptionsByInstance={new Map()}
        isComposerOwned
        effortColumn={<div />}
        triggerAriaLabel="Choose model"
        onInstanceModelChange={() => {}}
      />
    </main>,
  );
  await screen.getByRole("button", { name: "Choose model" }).click();
  const dialog = page.getByRole("dialog");
  await expect.element(dialog).toBeVisible();
  const main = screen.getByRole("main").element() as HTMLElement;
  await vi.waitFor(() => {
    const bounds = dialog.element().getBoundingClientRect();
    expect(bounds.left).toBeGreaterThanOrEqual(main.getBoundingClientRect().left);
    expect(bounds.right).toBeLessThanOrEqual(window.innerWidth);
    expect(dialog.element()).toHaveAttribute("data-side", "top");
  });
  main.style.width = "480px";
  await vi.waitFor(() => {
    expect(dialog.element().getBoundingClientRect().width).toBeCloseTo(416, 0);
  });
});

it("switches between split triggers and opens the selected model's channel inside a narrow window", async () => {
  const id = ProviderInstanceId.make("gateway");
  const entries = deriveProviderInstanceEntries([
    {
      instanceId: id,
      driver: ProviderDriverKind.make("acpRegistry"),
      displayName: "Gateway",
      subProviders: [{ name: "East" }, { name: "West" }],
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [],
      slashCommands: [],
      skills: [],
    },
  ]);
  const models = [
    { slug: "one", name: "First model", subProvider: "East" },
    { slug: "two", name: "Second model", subProvider: "West" },
  ];
  function Picker() {
    const [model, setModel] = useState("two");
    return (
      <div className="fixed inset-x-2 bottom-2 flex">
        <ProviderModelPicker
          environmentId={null}
          activeInstanceId={id}
          model={model}
          lockedProvider={null}
          instanceEntries={entries}
          modelOptionsByInstance={new Map([[id, models]])}
          isComposerOwned
          splitComposerTrigger
          effortColumn={<div />}
          onInstanceModelChange={(_, slug) => setModel(slug)}
        />
      </div>
    );
  }
  const { innerWidth, innerHeight } = window;
  await page.viewport(360, 640);
  await using _viewport = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
  await using screen = await render(<Picker />);
  const modelButton = screen.getByRole("button", { name: "Second model" });
  const agentsButton = screen.getByRole("button", { name: "Choose agent" });
  const first = page.getByRole("option", { name: /First model/ });
  const second = page.getByRole("option", { name: /Second model/ });
  await modelButton.click();
  await expect.element(second).toBeVisible();
  await expect.element(first).not.toBeInTheDocument();
  const bounds = page.getByRole("dialog").element().getBoundingClientRect();
  expect(bounds.left).toBeGreaterThanOrEqual(0);
  expect(bounds.right).toBeLessThanOrEqual(window.innerWidth);
  await agentsButton.click();
  const toolbar = page.getByRole("toolbar", { name: "Agents" });
  await expect.element(toolbar).toBeVisible();
  await modelButton.click();
  await expect.element(second).toBeVisible();
  await expect.element(toolbar).not.toBeInTheDocument();
  await expect.element(page.getByRole("combobox")).toHaveFocus();
  await agentsButton.click();
  await page.getByRole("combobox").fill("model");
  await expect.element(second).toBeVisible();
  await first.click();
  await expect.element(screen.getByRole("button", { name: "First model" })).toBeVisible();
});

it("uses one trigger for the active agent, account switching, and model submission", async () => {
  const entries = deriveProviderInstanceEntries(
    ["Primary", "Backup"].map((name, index) => ({
      instanceId: ProviderInstanceId.make(`claude-${index}`),
      driver: ProviderDriverKind.make("claudeAgent"),
      displayName: `Claude ${name}`,
      enabled: true,
      installed: true,
      version: null,
      status: "ready" as const,
      auth: { status: "authenticated" as const },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [],
      slashCommands: [],
      skills: [],
    })),
  );
  const selected = vi.fn();
  await using screen = await render(
    <ProviderModelPicker
      environmentId={null}
      activeInstanceId={entries[0]!.instanceId}
      model="primary-model"
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={
        new Map(
          entries.map((entry, index) => [
            entry.instanceId,
            [{ slug: index === 0 ? "primary-model" : "backup-model", name: `Model ${index + 1}` }],
          ]),
        )
      }
      isComposerOwned
      showActiveAgent
      onInstanceModelChange={selected}
    />,
  );

  expect(screen.getByRole("button", { name: /Claude Primary.*Model 1/ })).toBeVisible();
  expect(screen.getByRole("button", { name: "Choose agent" })).not.toBeInTheDocument();
  await screen.getByRole("button", { name: /Claude Primary.*Model 1/ }).click();
  const toolbar = page.getByRole("toolbar", { name: "Agents" });
  await toolbar.getByRole("button", { name: "Claude Backup", exact: true }).click();
  await page.getByRole("option", { name: /Model 2/ }).click();
  expect(selected).toHaveBeenCalledWith(entries[1]!.instanceId, "backup-model");
});
