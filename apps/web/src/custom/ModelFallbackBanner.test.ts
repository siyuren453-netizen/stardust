import {
  ProviderInstanceId,
  RunId,
  type ModelSelection,
  type ServerProvider,
} from "@t3tools/contracts";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("gt-react", () => ({
  useLocale: () => "zh-CN",
  useGT: () => (value: string) => value,
  useMessages: () => (value: string) => value,
  msg: (value: string) => value,
}));

import {
  buildModelFallbackBannerStackItem,
  extractLatestModelFallbackNotice,
  formatModelFallbackBannerCopy,
  isModelFallbackBannerActive,
  ModelFallbackBanner,
  parseModelFallbackNoticeMessage,
  type ModelFallbackRunLike,
} from "./ModelFallbackBanner";

const instanceId = ProviderInstanceId.make;
const runId = RunId.make;

function findElement(
  node: React.ReactNode,
  predicate: (element: React.ReactElement<Record<string, unknown>>) => boolean,
): React.ReactElement<Record<string, unknown>> | null {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const match = findElement(child, predicate);
      if (match) return match;
    }
    return null;
  }
  if (!React.isValidElement(node)) return null;
  const element = node as React.ReactElement<Record<string, unknown>>;
  if (predicate(element)) return element;
  return findElement(element.props.children as React.ReactNode, predicate);
}

describe("Web ModelFallbackBanner", () => {
  it("parses server Chinese model fallback system notices and ignores plain account switches", () => {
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
        "已从 Codex 主号（gpt-6.2-sol）自动切换到 Claude 备用（claude-opus-5-5）",
      ),
    ).toEqual({
      fromModel: "gpt-6.2-sol",
      toModel: "claude-opus-5-5",
      reason: "provider_fallback",
    });

    expect(parseModelFallbackNoticeMessage("已从 gpt-6.2-sol 自动切换到 gpt-6.1-terra")).toEqual({
      fromModel: "gpt-6.2-sol",
      toModel: "gpt-6.1-terra",
      reason: "provider_fallback",
    });

    // Pure account switch notice without model slugs should not trigger model fallback banner.
    expect(
      parseModelFallbackNoticeMessage(
        "已从 Codex · alice@example.com 自动切换到 Codex · bob@example.com",
      ),
    ).toBeNull();
    expect(parseModelFallbackNoticeMessage("普通系统提示")).toBeNull();
  });

  it("extracts the latest model fallback from multi-hop runs while keeping original selection options", () => {
    const originalSelection: ModelSelection = {
      instanceId: instanceId("codex-a"),
      model: "gpt-6.2-sol",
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
        status: "failed",
        providerInstanceId: instanceId("codex-a"),
        modelSelection: {
          instanceId: instanceId("codex-a"),
          model: "gpt-6.1-terra",
          options: [{ id: "reasoningEffort", value: "high" }],
        },
        providerFallbackOfRunId: runId("run:1"),
      },
      {
        id: runId("run:3"),
        ordinal: 3,
        status: "completed",
        providerInstanceId: instanceId("codex-a"),
        modelSelection: {
          instanceId: instanceId("codex-a"),
          model: "gpt-6-astra",
          options: [{ id: "reasoningEffort", value: "high" }],
        },
        providerFallbackOfRunId: runId("run:2"),
      },
    ];

    const notice = extractLatestModelFallbackNotice({
      runs,
      turnItems: [
        {
          id: "notice-3",
          type: "system_notice",
          runId: runId("run:3"),
          message: "gpt-6.1-terra 当前满载或限流，已从 gpt-6.1-terra 自动切换到 gpt-6-astra",
        },
      ],
      currentModelSelection: runs[2]!.modelSelection,
    });

    expect(notice).toEqual({
      id: "model-fallback:run:run:3",
      fromModel: "gpt-6.2-sol",
      toModel: "gpt-6-astra",
      fromInstanceId: instanceId("codex-a"),
      toInstanceId: instanceId("codex-a"),
      fromSelection: originalSelection,
      reason: "model_capacity",
      rawMessage: "gpt-6.1-terra 当前满载或限流，已从 gpt-6.1-terra 自动切换到 gpt-6-astra",
    });

    // Once a subsequent non-fallback user run exists, the old switch banner clears.
    const afterNextTurn = extractLatestModelFallbackNotice({
      runs: [
        ...runs,
        {
          id: runId("run:4"),
          ordinal: 4,
          status: "completed",
          providerInstanceId: instanceId("codex-a"),
          modelSelection: { instanceId: instanceId("codex-a"), model: "gpt-6-astra" },
        },
      ],
    });
    expect(afterNextTurn).toBeNull();
  });

  it("extracts fallback notice from turnItems when runs are omitted and auto-hides after switching back", () => {
    const fallbackSelection: ModelSelection = {
      instanceId: instanceId("codex-a"),
      model: "gpt-6.1-terra",
      options: [{ id: "reasoningEffort", value: "high" }],
    };
    const notice = extractLatestModelFallbackNotice({
      turnItems: [
        {
          id: "item:fb:1",
          type: "system_notice",
          message: "gpt-6.2-sol 当前满载或限流，已从 gpt-6.2-sol 自动切换到 gpt-6.1-terra",
        },
      ],
      currentModelSelection: fallbackSelection,
    });

    expect(notice).not.toBeNull();
    expect(notice?.fromSelection).toEqual({
      instanceId: instanceId("codex-a"),
      model: "gpt-6.2-sol",
      options: [{ id: "reasoningEffort", value: "high" }],
    });
    expect(isModelFallbackBannerActive(notice, fallbackSelection, null)).toBe(true);
    expect(isModelFallbackBannerActive(notice, fallbackSelection, notice!.id)).toBe(false);
    expect(
      isModelFallbackBannerActive(
        notice,
        { instanceId: instanceId("codex-a"), model: "gpt-6.2-sol" },
        null,
      ),
    ).toBe(false);
  });

  it("renders Chinese banner copy, triggers onSwitchBack with original selection, and hides after switching back", () => {
    const providers = [
      {
        instanceId: instanceId("codex-a"),
        models: [
          { slug: "gpt-6.2-sol", name: "GPT-6.2 Sol", isCustom: false, capabilities: null },
          { slug: "gpt-6.1-terra", name: "GPT-6.1 Terra", isCustom: false, capabilities: null },
        ],
      },
    ] as unknown as ReadonlyArray<ServerProvider>;

    const originalSelection: ModelSelection = {
      instanceId: instanceId("codex-a"),
      model: "gpt-6.2-sol",
      options: [{ id: "reasoningEffort", value: "medium" }],
    };
    const fallbackSelection: ModelSelection = {
      instanceId: instanceId("codex-a"),
      model: "gpt-6.1-terra",
      options: [{ id: "reasoningEffort", value: "medium" }],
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

    const onSwitchBack = vi.fn();
    const onDismiss = vi.fn();
    const html = renderToStaticMarkup(
      React.createElement(ModelFallbackBanner, {
        runs,
        currentModelSelection: fallbackSelection,
        providers,
        onSwitchBack,
        onDismiss,
      }),
    );
    expect(html).toContain("已从 GPT-6.2 Sol 自动切换到 GPT-6.1 Terra");
    expect(html).toContain("一键切回原模型");

    // Verify stack item helper and callback invocation.
    const notice = extractLatestModelFallbackNotice({
      runs,
      currentModelSelection: fallbackSelection,
    })!;
    expect(formatModelFallbackBannerCopy(notice, { locale: "zh-CN" }).title).toBe(
      "已从 gpt-6.2-sol 自动切换到 gpt-6.1-terra",
    );
    const stackItem = buildModelFallbackBannerStackItem({
      notice,
      locale: "zh-CN",
      providers,
      onSwitchBack,
      onDismiss,
    });
    const switchButton = findElement(
      stackItem.actions,
      (element) => typeof element.props.onClick === "function",
    );
    expect(switchButton).not.toBeNull();
    (switchButton!.props.onClick as () => void)();
    expect(onSwitchBack).toHaveBeenCalledWith(originalSelection, notice);

    stackItem.onDismiss?.();
    expect(onDismiss).toHaveBeenCalledWith(notice.id);

    // Switching back to original model hides the banner automatically.
    const hiddenHtml = renderToStaticMarkup(
      React.createElement(ModelFallbackBanner, {
        runs,
        currentModelSelection: originalSelection,
        providers,
        onSwitchBack,
      }),
    );
    expect(hiddenHtml).toBe("");
  });
});
