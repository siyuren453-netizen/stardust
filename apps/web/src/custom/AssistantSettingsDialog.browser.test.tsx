import {
  DEFAULT_CLIENT_SETTINGS,
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ModelSelection,
  type ServerProvider,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { Dialog, DialogHeader, DialogPopup, DialogTitle } from "../components/ui/dialog";
import { render } from "../../test/render";
import { AssistantProfileForm } from "./AssistantSettingsDialog";

const ENV_ID = EnvironmentId.make("env-local");
const CODEX_A = ProviderInstanceId.make("codex-acct-a");
const CODEX_B = ProviderInstanceId.make("codex-acct-b");
const CLAUDE_ID = ProviderInstanceId.make("claudeAgent");

const mockProviders = vi.hoisted((): ServerProvider[] => {
  const effortDescriptor = {
    id: "reasoningEffort",
    label: "Reasoning effort",
    type: "select" as const,
    options: [
      { id: "low", label: "Low" },
      { id: "medium", label: "Medium", isDefault: true },
      { id: "high", label: "High" },
    ],
  };
  const claudeEffortDescriptor = {
    id: "effort",
    label: "Effort",
    type: "select" as const,
    options: [
      { id: "medium", label: "Medium", isDefault: true },
      { id: "high", label: "High" },
    ],
  };
  return [
    {
      instanceId: "codex-acct-a" as ProviderInstanceId,
      driver: "codex" as ProviderDriverKind,
      displayName: "Codex · acct-a",
      enabled: true,
      installed: true,
      version: "0.99.0",
      status: "ready",
      auth: { status: "authenticated", label: "acct-a" },
      checkedAt: "2026-11-28T10:00:00.000Z",
      slashCommands: [],
      skills: [],
      models: [
        {
          slug: "gpt-6.2-sol",
          name: "GPT-6.2-Sol",
          isCustom: false,
          capabilities: { optionDescriptors: [effortDescriptor] },
        },
        {
          slug: "gpt-6.2-astra",
          name: "GPT-6.2-Astra",
          isCustom: false,
          capabilities: { optionDescriptors: [effortDescriptor] },
        },
      ],
    },
    {
      instanceId: "codex-acct-b" as ProviderInstanceId,
      driver: "codex" as ProviderDriverKind,
      displayName: "Codex · acct-b",
      enabled: true,
      installed: true,
      version: "0.99.0",
      status: "ready",
      auth: { status: "authenticated", label: "acct-b" },
      checkedAt: "2026-11-28T10:00:00.000Z",
      slashCommands: [],
      skills: [],
      models: [
        {
          slug: "gpt-6.2-sol",
          name: "GPT-6.2-Sol",
          isCustom: false,
          capabilities: { optionDescriptors: [effortDescriptor] },
        },
        {
          slug: "gpt-6.2-astra",
          name: "GPT-6.2-Astra",
          isCustom: false,
          capabilities: { optionDescriptors: [effortDescriptor] },
        },
      ],
    },
    {
      instanceId: "claudeAgent" as ProviderInstanceId,
      driver: "claudeAgent" as ProviderDriverKind,
      displayName: "Claude",
      enabled: true,
      installed: true,
      version: "1.0.0",
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-11-28T10:00:00.000Z",
      slashCommands: [],
      skills: [],
      models: [
        {
          slug: "claude-opus-4-6",
          name: "Claude Opus 4.6",
          isCustom: false,
          capabilities: { optionDescriptors: [claudeEffortDescriptor] },
        },
      ],
    },
  ];
});

vi.mock("../state/environments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/environments")>()),
  useEnvironmentProviders: () => new Map([[ENV_ID, mockProviders]]),
}));

vi.mock("../hooks/useSettings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../hooks/useSettings")>()),
  useEnvironmentSettings: () => ({
    ...DEFAULT_CLIENT_SETTINGS,
    ...DEFAULT_SERVER_SETTINGS,
    providerInstances: {
      ...DEFAULT_SERVER_SETTINGS.providerInstances,
      "codex-acct-a": {
        driver: "codex" as ProviderDriverKind,
        enabled: true,
        displayName: "Codex · acct-a",
        config: {},
      },
      "codex-acct-b": {
        driver: "codex" as ProviderDriverKind,
        enabled: true,
        displayName: "Codex · acct-b",
        config: {},
      },
      claudeAgent: {
        driver: "claudeAgent" as ProviderDriverKind,
        enabled: true,
        displayName: "Claude",
        config: {},
      },
    },
  }),
}));

vi.mock("../state/use-atom-command", () => ({
  useAtomCommand: () => vi.fn(async () => undefined),
}));

describe("AssistantProfileForm grouped model & effort picker", () => {
  it("groups Codex accounts inside ProviderModelPicker and submits chosen model and effort from inside a Dialog", async () => {
    const onSave = vi.fn<
      (draft: {
        name: string;
        profile: { kind: "assistant" | "butler"; role: string; instructions: string };
        model: ModelSelection;
      }) => Promise<void>
    >(async () => undefined);
    const onClose = vi.fn();

    await using _screen = await render(
      <Dialog open>
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>编辑设定</DialogTitle>
          </DialogHeader>
          <AssistantProfileForm
            environmentId={ENV_ID}
            initial={{
              name: "代码助手",
              profile: { kind: "assistant", role: "前端工程", instructions: "" },
              model: {
                instanceId: CODEX_A,
                model: "gpt-6.2-sol",
                options: [{ id: "reasoningEffort", value: "medium" }],
              },
            }}
            canSave
            onClose={onClose}
            onSave={onSave}
          />
        </DialogPopup>
      </Dialog>,
    );

    const pickerRow = document.querySelector<HTMLElement>(
      '[data-slot="assistant-model-picker-row"]',
    )!;
    expect(pickerRow).not.toBeNull();

    // Open the grouped ProviderModelPicker inside the dialog.
    const modelTrigger = pickerRow.querySelectorAll<HTMLButtonElement>("button")[0]!;
    await userEvent.click(modelTrigger);

    // Codex accounts are grouped under ONE sidebar entry and each model appears ONCE (not duplicated per account).
    await vi.waitFor(() => {
      const content = document.querySelector<HTMLElement>("[data-model-picker-content]");
      expect(content).not.toBeNull();
      const sidebarButtons = Array.from(
        content!.querySelectorAll<HTMLButtonElement>("[data-model-picker-sidebar] button"),
      );
      const codexTabs = sidebarButtons.filter((btn) => /Codex/i.test(btn.textContent ?? ""));
      expect(codexTabs).toHaveLength(1);

      const options = Array.from(content!.querySelectorAll<HTMLElement>('[role="option"]'));
      const astraMatches = options.filter((opt) => opt.textContent?.includes("GPT-6.2-Astra"));
      expect(astraMatches).toHaveLength(1);
    });

    // Switch to the Claude provider tab and pick Claude Opus 4.6.
    const claudeTab = Array.from(
      document.querySelectorAll<HTMLButtonElement>("[data-model-picker-sidebar] button"),
    ).find((btn) => /Claude/i.test(btn.textContent ?? ""))!;
    expect(claudeTab).toBeDefined();
    await userEvent.click(claudeTab);

    const claudeOption = await vi.waitFor(() => {
      const options = Array.from(
        document.querySelectorAll<HTMLElement>('[data-model-picker-content] [role="option"]'),
      );
      const found = options.find((opt) => opt.textContent?.includes("Claude Opus 4.6"));
      expect(found).toBeDefined();
      return found!;
    });
    await userEvent.click(claudeOption);

    // Open TraitsPicker beside the model picker and choose High effort.
    const traitsTrigger = await vi.waitFor(() => {
      const buttons = pickerRow.querySelectorAll<HTMLButtonElement>("button");
      expect(buttons.length).toBeGreaterThanOrEqual(2);
      return buttons[1]!;
    });
    await userEvent.click(traitsTrigger);

    const highItem = await vi.waitFor(() => {
      const items = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitemradio"]'));
      const found = items.find((item) => /High|高/i.test(item.textContent ?? ""));
      expect(found).toBeDefined();
      return found!;
    });
    await userEvent.click(highItem);

    // Submit the form and verify instanceId, model, and effort options are saved together.
    const submitBtn = document.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    await userEvent.click(submitBtn);

    await vi.waitFor(() => {
      expect(onSave).toHaveBeenCalledTimes(1);
    });
    const savedDraft = onSave.mock.calls[0]?.[0];
    expect(savedDraft).toMatchObject({
      name: "代码助手",
      model: {
        instanceId: CLAUDE_ID,
        model: "claude-opus-4-6",
        options: expect.arrayContaining([expect.objectContaining({ value: "high" })]),
      },
    });
    expect(CODEX_B).toBe("codex-acct-b");
  });
});
