import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";
import type { ModelOption } from "../lib/modelOptions";
import { ComposerModelControl } from "./ComposerModelControl";

const controls = vi.hoisted(() => ({
  model: vi.fn(),
  effort: vi.fn(),
}));

vi.mock("expo-haptics", () => ({ selectionAsync: vi.fn() }));
vi.mock("react-native", () => ({
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("./ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("./ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("./ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("./ProviderIcon", () => ({ ProviderIcon: () => null }));
vi.mock("../custom/codexQuotaPool", () => ({
  useCodexQuotaPoolText: () => (text: string) => text,
}));
vi.mock("./ComposerToolbar", () => ({
  ComposerInlineControl: (props: {
    label: string;
    onPress: () => void;
    disabled?: boolean;
    iconOnly?: boolean;
    suffix?: ReactNode;
  }) => {
    controls.model(props);
    return (
      <button disabled={props.disabled}>
        {props.iconOnly ? null : props.label}
        {props.suffix}
      </button>
    );
  },
}));
vi.mock("./ui/Menu", () => ({
  Menu: (props: { children: ReactNode }) => {
    controls.effort(props);
    return <button>{props.children}</button>;
  },
}));

const option: ModelOption = {
  key: "codex:codex/gpt-6.3-astra",
  label: "GPT-6.3 Astra · ChatGPT",
  subtitle: "",
  providerKey: "codex",
  providerLabel: "Codex",
  providerDriver: "codex",
  isDefault: true,
  isLegacy: false,
  selection: {
    instanceId: ProviderInstanceId.make("codex"),
    model: "codex/gpt-6.3-astra",
    options: [{ id: "reasoningEffort", value: "ultra" }],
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
        ],
      },
    ],
  },
};

function renderControl(disabled: boolean, iconOnly: boolean, current: ModelOption | null = option) {
  vi.clearAllMocks();
  const onPress = vi.fn();
  const onPromptChange = vi.fn();
  const onUpdate = vi.fn();
  const html = renderToStaticMarkup(
    <ComposerModelControl
      modelOption={current}
      selection={option.selection}
      provider={ProviderDriverKind.make("codex")}
      prompt="Keep this draft"
      surfaceColor="#fff"
      compact
      iconOnly={iconOnly}
      disabled={disabled}
      onPress={onPress}
      onPromptChange={onPromptChange}
      onUpdateOptionSelections={onUpdate}
    />,
  );
  return { html, onPress, onUpdate, onPromptChange };
}

it("keeps the selected level visible without offering stale choices while the catalog refreshes", () => {
  for (const current of [
    null,
    { ...option, capabilities: null },
    { ...option, isUnavailable: true },
  ]) {
    const { html } = renderControl(false, false, current);
    expect(html).toContain("Ultra");
    expect(controls.effort).not.toHaveBeenCalled();
  }
  expect(renderControl(false, false).html).toContain("Ultra");
  expect(controls.effort).toHaveBeenCalledOnce();
});

it("keeps a single verified effort visible without an empty menu", () => {
  const html = renderControl(false, false, {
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
  }).html;
  expect(html).toContain("Ultra");
  expect(controls.effort).not.toHaveBeenCalled();
});

it("changes effort directly without opening the model sheet or editing the draft", () => {
  const { html, onPress, onUpdate, onPromptChange } = renderControl(false, false);
  expect(html).toContain(">6.3 Astra</button>");
  expect(html.match(/Ultra/g)).toHaveLength(1);
  const menu = controls.effort.mock.calls[0]![0];
  expect(menu.actions).toMatchObject([
    { id: "high", state: "off" },
    { id: "ultra", state: "on" },
  ]);
  menu.onPressAction({ nativeEvent: { event: "high" } });
  expect(onUpdate).toHaveBeenCalledWith([{ id: "reasoningEffort", value: "high" }]);
  expect(onPromptChange).not.toHaveBeenCalled();
  expect(onPress).not.toHaveBeenCalled();
  controls.model.mock.calls[0]![0].onPress();
  expect(onPress).toHaveBeenCalledOnce();
});

it("keeps the quick menu with attachments and removes it for read-only conversations", () => {
  const html = renderControl(false, true).html;
  expect(html).toContain("Ultra");
  expect(html).toContain("6.3 Astra");
  expect(html).not.toContain("GPT");
  expect(controls.effort).toHaveBeenCalledOnce();
  const locked = renderControl(true, false).html;
  expect(locked).toContain("disabled");
  expect(locked).toContain("Ultra");
  expect(controls.effort).not.toHaveBeenCalled();
});
