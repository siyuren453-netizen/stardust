import { EnvironmentId, ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import type { ModelOption } from "../lib/modelOptions";
import { ComposerModelControl } from "./ComposerModelControl";

const refresh = vi.hoisted(() => vi.fn(async () => ({ _tag: "Success" })));
vi.mock("expo-haptics", () => ({ selectionAsync: vi.fn() }));
vi.mock("react-native", () => ({
  useWindowDimensions: () => ({ width: 390, fontScale: 1 }),
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pressable: (props: {
    children: ReactNode;
    accessibilityRole: string;
    accessibilityLabel: string;
    onPress: () => void;
    disabled?: boolean;
    accessibilityState?: { selected: boolean };
  }) => (
    <button
      role={props.accessibilityRole}
      aria-label={props.accessibilityLabel}
      aria-selected={props.accessibilityState?.selected}
      disabled={props.disabled}
      onClick={props.onPress}
    >
      {props.children}
    </button>
  ),
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => ({ _tag: "Initial" }) }));
vi.mock("../lib/useGlimmerDepthTokens", () => ({ useGlimmerDepthTokens: () => ({}) }));
vi.mock("../lib/clock", () => ({ useNowMinuteMs: () => 0 }));
vi.mock("../state/server", () => ({ serverEnvironment: { refreshProviders: "reload" } }));
vi.mock("../state/use-atom-command", () => ({ useAtomCommand: () => refresh }));
vi.mock("../state/preferences", () => ({ mobilePreferencesAtom: "preferences" }));
vi.mock("../state/use-model-option-memory", () => ({
  withRememberedModelOptions: (value: unknown) => value,
}));
vi.mock("./ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("./ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("./ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("./ui/ComposerChoicePanel", () => ({
  ComposerChoicePanel: ({
    children,
    footer,
    onClose,
  }: {
    children: ReactNode;
    footer: ReactNode;
    onClose: () => void;
  }) => (
    <section>
      <button onClick={onClose}>Close</button>
      {children}
      {footer}
    </section>
  ),
}));
vi.mock("./ProviderIcon", () => ({ ProviderIcon: () => null }));
vi.mock("./ComposerToolbar", () => ({
  ComposerInlineControl: (props: { label: string; onPress: () => void; disabled?: boolean }) => (
    <button disabled={props.disabled} onClick={props.onPress}>
      {props.label}
    </button>
  ),
}));

const option: ModelOption = {
  key: "codex:codex/gpt-6.3-astra",
  label: "6.3 Astra",
  subtitle: "",
  providerKey: "codex",
  providerLabel: "Codex",
  providerDriver: "codex",
  isDefault: true,
  isLegacy: false,
  selection: {
    instanceId: ProviderInstanceId.make("codex"),
    model: "codex/gpt-6.3-astra",
    options: [
      { id: "reasoningEffort", value: "ultra" },
      { id: "serviceTier", value: "default" },
    ],
  },
  capabilities: {
    optionDescriptors: [
      {
        id: "reasoningEffort",
        type: "select",
        role: "reasoning",
        label: "Reasoning",
        options: [
          { id: "high", label: "High" },
          { id: "ultra", label: "Ultra" },
          { id: "persistent", label: "Persistent" },
        ],
      },
    ],
  },
};

const alternate = {
  ...option,
  key: "codex:gpt-6.2-sol",
  label: "6.2 Sol",
  isDefault: false,
  selection: {
    instanceId: option.selection.instanceId,
    model: "gpt-6.2-sol",
    options: [{ id: "reasoningEffort", value: "high" }],
  },
};
const environmentId = EnvironmentId.make("machine");
async function setup() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const onUpdate = vi.fn(),
    onSelect = vi.fn(),
    onPrompt = vi.fn(),
    onPress = vi.fn();
  const render = async (current: ModelOption | null = option, disabled = false) => {
    await act(async () =>
      root.render(
        <ComposerModelControl
          environmentId={environmentId}
          serverConfig={null}
          modelOptions={current ? [current, alternate] : [alternate]}
          onSelectModel={onSelect}
          modelOption={current}
          selection={option.selection}
          provider={ProviderDriverKind.make("codex")}
          reportedSelection={{
            ...option.selection,
            options: [{ id: "reasoningEffort", value: "high" }],
          }}
          prompt="Keep this draft"
          compact
          disabled={disabled}
          onPress={onPress}
          onPromptChange={onPrompt}
          onUpdateOptionSelections={onUpdate}
        />,
      ),
    );
  };
  await render();
  const click = async (text: string) => {
    const button = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.startsWith(text),
    );
    expect(button, host.innerHTML).toBeDefined();
    await act(async () => button!.click());
  };
  return {
    host,
    render,
    click,
    onUpdate,
    onSelect,
    onPrompt,
    onPress,
    async [Symbol.asyncDispose]() {
      await act(async () => root.unmount());
      vi.unstubAllGlobals();
    },
  };
}
it("changes the actual effort independently, preserving the prompt, model, and explicit options", async () => {
  await using ui = await setup();
  expect(ui.host.textContent).not.toContain("GPT");
  await ui.click("Ultra");
  expect(ui.host.querySelector('[role="radio"][aria-selected="true"]')?.textContent).toBe("Ultra");
  await ui.click("Persistent");
  expect(ui.host.querySelector("section")).toBeNull();
  expect(ui.onUpdate).toHaveBeenCalledExactlyOnceWith([
    { id: "reasoningEffort", value: "persistent" },
    { id: "serviceTier", value: "default" },
  ]);
  expect(ui.onPress).not.toHaveBeenCalled();
  expect(ui.onPrompt).not.toHaveBeenCalled();
  expect(ui.onSelect).not.toHaveBeenCalled();
});
it("keeps saved effort usable when only unrelated controls have loaded", async () => {
  await using ui = await setup();
  await ui.render({
    ...option,
    capabilities: {
      optionDescriptors: [{ id: "fastMode", label: "Fast", type: "boolean", currentValue: false }],
    },
  });
  await ui.click("Ultra");
  expect(ui.host.textContent).toContain("Refresh");
  expect(ui.host.querySelector('[role="radio"]')).toBeNull();
  await ui.render();
  const selected = ui.host.querySelector<HTMLButtonElement>('[role="radio"][aria-selected="true"]');
  expect(selected?.textContent).toBe("Ultra");
  await act(async () => selected!.click());
  expect(ui.onUpdate).toHaveBeenCalledExactlyOnceWith(option.selection.options);
});

it("opens frequent models and keeps the complete catalog one tap away", async () => {
  await using ui = await setup();
  await ui.click("6.3 Astra");
  await ui.click("6.2 Sol");
  expect(ui.onSelect).toHaveBeenCalledExactlyOnceWith(alternate);
  expect(ui.host.querySelector("section")).toBeNull();
  expect(ui.onPrompt).not.toHaveBeenCalled();
  await ui.click("6.3 Astra");
  await ui.click("All models and settings");
  expect(ui.onPress).toHaveBeenCalledOnce();
  expect(ui.host.querySelector("section")).toBeNull();
});
it("shows the saved level, refreshes the same provider and enables choices without reopening", async () => {
  await using ui = await setup();
  await ui.render(null);
  await ui.click("Ultra");
  expect(ui.host.querySelector('[role="radio"]')).toBeNull();
  await ui.click("Refresh");
  expect(refresh).toHaveBeenCalledWith({
    environmentId,
    input: { instanceId: option.selection.instanceId, refreshModels: true },
  });
  await ui.render();
  expect(ui.host.querySelectorAll('[role="radio"]')).toHaveLength(3);
  await ui.click("Close");
  expect(ui.onUpdate).not.toHaveBeenCalled();
  expect(ui.onPrompt).not.toHaveBeenCalled();
});
it("explains fixed effort, never offers unavailable levels and respects read-only mode", async () => {
  await using ui = await setup();
  await ui.render({
    ...option,
    capabilities: {
      optionDescriptors: [
        {
          id: "reasoningEffort",
          type: "select",
          label: "Reasoning",
          options: [{ id: "ultra", label: "Ultra" }],
        },
      ],
    },
  });
  await ui.click("Ultra");
  expect(ui.host.textContent).toContain("only supports");
  expect(ui.host.querySelector('[role="radio"]')).toBeNull();
  await ui.click("Close");
  await ui.render({ ...option, isUnavailable: true });
  await ui.click("Ultra");
  expect(ui.host.querySelector('[role="radio"]')).toBeNull();
  await ui.click("Close");
  await ui.render(option, true);
  await ui.click("Ultra");
  await ui.click("6.3 Astra");
  expect(ui.host.querySelector("section")).toBeNull();
  expect(ui.onUpdate).not.toHaveBeenCalled();
  expect(ui.onSelect).not.toHaveBeenCalled();
});
