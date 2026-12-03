import {
  ProviderInstanceId,
  RunId,
  type ModelSelection,
  type ServerProvider,
} from "@t3tools/contracts";
import * as React from "react";
import { describe, expect, it, vi } from "vite-plus/test";

const { selectionAsyncMock } = vi.hoisted(() => ({
  selectionAsyncMock: vi.fn(async () => undefined),
}));

vi.mock("gt-react-native", async (importOriginal) => {
  const actual = await importOriginal<typeof import("gt-react-native")>();
  return { ...actual, useMessages: () => actual.gtFallback };
});

vi.mock("expo-haptics", () => ({
  selectionAsync: selectionAsyncMock,
}));

vi.mock("react-native", () => ({
  View: "View",
  Pressable: "Pressable",
  StyleSheet: { hairlineWidth: 1 },
}));

vi.mock("../components/ui/AppSymbol", () => ({
  SymbolView: "SymbolView",
}));

vi.mock("../components/ui/AppText", () => ({
  AppText: "AppText",
}));

import {
  extractLatestModelFallbackNotice,
  formatMobileModelFallbackCopy,
  isModelFallbackBannerActive,
  ModelFallbackBanner,
  parseModelFallbackNoticeMessage,
  type ModelFallbackRunLike,
} from "./ModelFallbackBanner";

const instanceId = ProviderInstanceId.make;
const runId = RunId.make;

function collectText(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (!node || typeof node !== "object") return "";
  if (Array.isArray(node)) return node.map(collectText).join("");
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return collectText(node.props.children);
  }
  return "";
}

function findElementByTestId(
  node: React.ReactNode,
  testID: string,
): React.ReactElement<Record<string, unknown>> | null {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElementByTestId(child, testID);
      if (found) return found;
    }
    return null;
  }
  if (!React.isValidElement(node)) return null;
  const element = node as React.ReactElement<Record<string, unknown>>;
  if (element.props.testID === testID) return element;
  return findElementByTestId(element.props.children as React.ReactNode, testID);
}

function renderWithoutHooks(element: React.ReactElement): React.ReactNode {
  const Component = element.type as (props: unknown) => React.ReactNode;
  return Component(element.props);
}

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useState: <T>(initial: T) => [initial, vi.fn()] as const,
  };
});

describe("Mobile ModelFallbackBanner", () => {
  it("parses model capacity and cross-provider model fallback notices while ignoring unrelated text", () => {
    expect(
      parseModelFallbackNoticeMessage(
        "gpt-6.2-sol 当前满载或限流，已从 gpt-6.2-sol 自动切换到 gpt-6.1-terra",
      ),
    ).toEqual({
      fromModel: "gpt-6.2-sol",
      toModel: "gpt-6.1-terra",
      reason: "model_capacity",
    });

    expect(
      parseModelFallbackNoticeMessage(
        "已从 Codex 主号（gpt-6.2-sol）自动切换到 Codex 备用（gpt-6.1-terra）",
      ),
    ).toEqual({
      fromModel: "gpt-6.2-sol",
      toModel: "gpt-6.1-terra",
      reason: "provider_fallback",
    });

    expect(
      parseModelFallbackNoticeMessage("已从 Codex · 账号1 自动切换到 Codex · 账号2"),
    ).toBeNull();
  });

  it("extracts the latest fallback, renders the notice, and lets the user switch back", () => {
    selectionAsyncMock.mockClear();
    const originalSelection: ModelSelection = {
      instanceId: instanceId("codex-a"),
      model: "gpt-6.2-sol",
      options: [{ id: "reasoningEffort", value: "high" }],
    };
    const fallbackSelection: ModelSelection = {
      instanceId: instanceId("codex-a"),
      model: "gpt-6.1-terra",
      options: [{ id: "reasoningEffort", value: "high" }],
    };
    const runs: ReadonlyArray<ModelFallbackRunLike> = [
      {
        id: runId("run:1"),
        ordinal: 1,
        status: "failed",
        providerInstanceId: instanceId("codex-a"),
        modelSelection: originalSelection,
      },
      {
        id: runId("run:2"),
        ordinal: 2,
        status: "completed",
        providerInstanceId: instanceId("codex-a"),
        modelSelection: fallbackSelection,
        providerFallbackOfRunId: runId("run:1"),
      },
    ];
    const providers = [
      {
        instanceId: instanceId("codex-a"),
        models: [
          { slug: "gpt-6.2-sol", name: "GPT-6.2 Sol", isCustom: false, capabilities: null },
          { slug: "gpt-6.1-terra", name: "GPT-6.1 Terra", isCustom: false, capabilities: null },
        ],
      },
    ] as unknown as ReadonlyArray<ServerProvider>;

    const notice = extractLatestModelFallbackNotice({
      runs,
      currentModelSelection: fallbackSelection,
    });
    expect(notice).not.toBeNull();
    expect(formatMobileModelFallbackCopy(notice!, providers).title).toBe(
      "Switched from GPT-6.2 Sol to GPT-6.1 Terra",
    );

    const onSwitchBack = vi.fn();
    const onDismiss = vi.fn();
    const tree = renderWithoutHooks(
      React.createElement(ModelFallbackBanner, {
        runs,
        currentModelSelection: fallbackSelection,
        providers,
        appearance: "dark",
        onSwitchBack,
        onDismiss,
      }),
    );

    expect(tree).not.toBeNull();
    const renderedText = collectText(tree);
    expect(renderedText).toContain("Switched from GPT-6.2 Sol to GPT-6.1 Terra");
    expect(renderedText).toContain("Switch back to the previous model");

    const switchButton = findElementByTestId(tree, "model-fallback-switch-back");
    expect(switchButton).not.toBeNull();
    (switchButton!.props.onPress as () => void)();
    expect(selectionAsyncMock).toHaveBeenCalledTimes(1);
    expect(onSwitchBack).toHaveBeenCalledWith(originalSelection, notice);

    const dismissButton = findElementByTestId(tree, "model-fallback-dismiss");
    expect(dismissButton).not.toBeNull();
    (dismissButton!.props.onPress as () => void)();
    expect(onDismiss).toHaveBeenCalledWith(notice!.id);

    // Once user switches back to the original model, banner hides automatically.
    expect(isModelFallbackBannerActive(notice, originalSelection, null)).toBe(false);
    const hiddenTree = renderWithoutHooks(
      React.createElement(ModelFallbackBanner, {
        runs,
        currentModelSelection: originalSelection,
        providers,
        onSwitchBack,
      }),
    );
    expect(hiddenTree).toBeNull();
  });

  it("describes a change of account on the same model without repeating the model name", () => {
    const notice = {
      id: "switch",
      fromModel: "gpt-6.2-sol",
      toModel: "gpt-6.2-sol",
      fromInstanceId: instanceId("relay-a"),
      toInstanceId: instanceId("relay-b"),
      fromSelection: null,
      reason: "provider_fallback",
    } as const;
    expect(formatMobileModelFallbackCopy(notice)).toMatchObject({
      title: "Continuing with another account",
      detail: null,
    });
  });

  it("also parses fallback notice from system_notice messages when runs are absent", () => {
    const fallbackSelection: ModelSelection = {
      instanceId: instanceId("codex-a"),
      model: "gpt-6.1-terra",
    };
    const notice = extractLatestModelFallbackNotice({
      messages: [
        {
          id: "msg-1",
          role: "system",
          text: "gpt-6.2-sol 当前满载或限流，已从 gpt-6.2-sol 自动切换到 gpt-6.1-terra",
        },
      ],
      currentModelSelection: fallbackSelection,
    });
    expect(notice).toMatchObject({
      fromModel: "gpt-6.2-sol",
      toModel: "gpt-6.1-terra",
      reason: "model_capacity",
      fromSelection: {
        instanceId: instanceId("codex-a"),
        model: "gpt-6.2-sol",
      },
    });
  });
});
