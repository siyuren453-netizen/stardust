import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ModelSelection,
  type ProviderOptionSelection,
  type ServerProviderModel,
} from "@t3tools/contracts";
import { createModelCapabilities } from "@t3tools/shared/model";
import { useState } from "react";
import { expect, it } from "vite-plus/test";
import { commands, page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { testUiLocale } from "../../../test/uiLocale";
import {
  ComposerEffortColumn,
  ComposerPickerFooter,
  describeComposerEffort,
} from "./ComposerModelEffort";
import { resolveRuntimeModeOption } from "./runtimeModeConfig";
import type { TraitsSelectionInput } from "./TraitsPicker";

// Shaped like Devin over ACP: its session mode comes first, and its reasoning id is its own.
const models: ReadonlyArray<ServerProviderModel> = [
  {
    slug: "fusion",
    name: "Fusion (Claude Opus 5.5 Medium + SWE-2 High)",
    isCustom: false,
    capabilities: createModelCapabilities({
      optionDescriptors: [
        {
          id: "mode",
          label: "Session Mode",
          type: "select",
          currentValue: "bypass",
          options: [
            { id: "code", label: "Code" },
            { id: "plan", label: "Plan" },
            { id: "bypass", label: "Bypass Permissions" },
          ],
        },
        {
          id: "thought_level",
          label: "Thinking",
          type: "select",
          role: "reasoning",
          currentValue: "medium",
          options: [
            { id: "low", label: "Low" },
            { id: "medium", label: "Medium" },
            { id: "high", label: "High" },
          ],
        },
        {
          id: "speed",
          label: "Speed",
          type: "select",
          currentValue: "standard",
          options: [
            { id: "standard", label: "Standard" },
            { id: "fast", label: "Fast" },
          ],
        },
        { id: "auto_approve", label: "Auto-approve tools", type: "boolean", currentValue: false },
      ],
    }),
  },
];

function traitsInput(
  modelOptions: ReadonlyArray<ProviderOptionSelection>,
  onModelOptionsChange: (next: ReadonlyArray<ProviderOptionSelection> | undefined) => void,
): TraitsSelectionInput {
  return {
    provider: ProviderDriverKind.make("acpRegistry"),
    instanceId: ProviderInstanceId.make("devin"),
    models,
    model: "fusion",
    modelOptions,
    onModelOptionsChange,
  };
}

function Column(props: {
  initialOptions?: ReadonlyArray<ProviderOptionSelection>;
  reportedModelSelection?: ModelSelection;
  models?: ReadonlyArray<ServerProviderModel>;
  display?: "label" | "bars";
}) {
  const [options, setOptions] = useState<ReadonlyArray<ProviderOptionSelection>>(
    props.initialOptions ?? [],
  );
  const traits = {
    ...traitsInput(options, (next) => setOptions(next ?? [])),
    models: props.models ?? models,
    reportedModelSelection: props.reportedModelSelection,
  };
  return (
    <>
      <div data-model-picker-effort>
        <ComposerEffortColumn traits={traits} />
      </div>
      <p role="status">{describeComposerEffort(traits, props.display ?? "bars", "sm").suffix}</p>
    </>
  );
}

it("draws an agent's reasoning as bars and keeps its mode out of the levels", async () => {
  await using screen = await render(<Column />, { router: false }); // no routes involved
  const status = screen.getByRole("status");
  expect(status.element().querySelector("[data-composer-effort-glyph]")).not.toBeNull();
  await expect.element(status).toHaveTextContent("");

  const slider = screen.getByRole("slider", { name: "Reasoning effort" });
  await expect.element(slider).toHaveAttribute("aria-valuemax", "2");
  expect(slider.element().querySelector("canvas")).toBeNull();
  const block = slider.element().closest('[data-pe="root"]')!;
  expect(slider.element().getBoundingClientRect().height).toBe(44);
  expect(slider.element().getBoundingClientRect().width).toBeGreaterThan(
    block.getBoundingClientRect().width * 0.9,
  );
  await expect.element(screen.getByRole("radio", { name: "Plan" })).not.toBeInTheDocument();

  await userEvent.tab();
  await expect.element(slider).toHaveFocus();
  const firstOther = screen.getByRole("button", { name: "Session Mode: Bypass Permissions" });
  (firstOther.element() as HTMLElement).focus();
  await userEvent.keyboard("{ArrowDown}");
  const speed = screen.getByRole("button", { name: "Speed: Standard" });
  await expect.element(speed).toHaveFocus();
  await expect.element(page.getByRole("menuitemradio")).not.toBeInTheDocument();
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(page.getByRole("menuitemradio", { name: "Standard" })).toHaveFocus();
  await userEvent.keyboard("{ArrowLeft}");
  await expect.element(page.getByRole("menuitemradio")).not.toBeInTheDocument();
  await expect.element(speed).toHaveFocus();

  await userEvent.click(screen.getByText("Auto-approve tools"));
  await expect
    .element(screen.getByRole("switch", { name: "Auto-approve tools" }))
    .toHaveAttribute("aria-checked", "true");

  await userEvent.click(screen.getByRole("button", { name: "Session Mode: Bypass Permissions" }));
  await userEvent.click(page.getByRole("menuitemradio", { name: "Plan" }));
  await expect
    .element(screen.getByRole("button", { name: "Session Mode: Plan" }))
    .toBeInTheDocument();
  await expect.element(page.getByRole("menuitemradio")).not.toBeInTheDocument();
});

it("keeps an agent's mode and speed names in English inside the Chinese interface", async () => {
  using _locale = testUiLocale("zh-CN");
  const traits = traitsInput([], () => {});
  expect(describeComposerEffort(traits, "label", "sm").detail).toMatch(
    /^Bypass Permissions · 中 · Standard/,
  );
  await using screen = await render(<Column />, { router: false });
  await expect
    .element(screen.getByRole("button", { name: "会话模式: Bypass Permissions" }))
    .toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "速度: Standard" })).toBeInTheDocument();
});

it("selects reasoning levels with keyboard arrows and Home and End", async () => {
  await using screen = await render(<Column />, { router: false });
  const slider = screen.getByRole("slider", { name: "Reasoning effort" });
  await userEvent.tab();
  await expect.element(slider).toHaveFocus();
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Medium");

  await userEvent.keyboard("{ArrowDown}");
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Low");
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Medium");
  await userEvent.keyboard("{End}");
  await expect.element(slider).toHaveAttribute("aria-valuetext", "High");
  await userEvent.keyboard("{Home}");
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Low");
  await expect.element(slider).toHaveFocus();
});

it("follows a held pointer across the full track and settles on the selected level after release", async () => {
  await using screen = await render(<Column />, { router: false });
  const slider = screen.getByRole("slider", { name: "Reasoning effort" });
  const stage = slider.element() as HTMLElement;
  const width = stage.getBoundingClientRect().width;
  const x = Math.round(width * 0.88);
  const currentPos = () => Number.parseFloat(stage.style.getPropertyValue("--pe-pos") || "0");

  await userEvent.hover(slider, { position: { x: 24, y: 23 } });
  await commands.pointerDown();
  try {
    await userEvent.hover(slider, { position: { x, y: 23 } });
    await expect.poll(currentPos).toBeGreaterThan(0.75);
    await expect.element(slider).toHaveAttribute("aria-valuetext", "High");
  } finally {
    await commands.pointerUp();
  }
  await expect.poll(currentPos).toBeCloseTo(1, 1);
  await expect.element(slider).toHaveAttribute("aria-valuetext", "High");
  await expect.element(slider).toHaveFocus();
});

it("selects reasoning levels by clicking tick buttons and keeps labels visible at picker width", async () => {
  const container = document.createElement("div");
  container.style.cssText = "box-sizing:border-box;width:386px;padding:12px";
  await using screen = await render(<Column />, { container, router: false });
  const slider = screen.getByRole("slider", { name: "Reasoning effort" });
  const block = slider.element().closest('[data-pe="root"]')!;
  const title = block.querySelector('[data-pe="title"]') as HTMLElement;
  const value = block.querySelector('[data-pe="val"]') as HTMLElement;
  expect(title.scrollWidth).toBeLessThanOrEqual(title.clientWidth + 1);
  expect(value.scrollWidth).toBeLessThanOrEqual(value.clientWidth + 1);
  expect(
    slider.element().getBoundingClientRect().width / block.getBoundingClientRect().width,
  ).toBeGreaterThan(0.95);

  await userEvent.click(screen.getByRole("button", { name: "High" }));
  await expect.element(slider).toHaveAttribute("aria-valuetext", "High");
  await userEvent.click(screen.getByRole("button", { name: "Low" }));
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Low");
});

it("updates the same model's effort without replacing its other options with catalog defaults", async () => {
  const reportedModelSelection = {
    instanceId: ProviderInstanceId.make("devin"),
    model: "fusion",
    options: [
      { id: "thought_level", value: "low" },
      { id: "speed", value: "fast" },
    ],
  };
  await using screen = await render(
    <Column
      initialOptions={[{ id: "mode", value: "plan" }]}
      reportedModelSelection={reportedModelSelection}
      display="label"
    />,
    { router: false },
  );
  const slider = screen.getByRole("slider", { name: "Reasoning effort" });
  const speed = screen.getByRole("button", { name: "Speed: Fast" });
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Low");
  await expect.element(screen.getByRole("status")).toHaveTextContent("Low");
  await expect.element(speed).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "High" }));
  await expect.element(slider).toHaveAttribute("aria-valuetext", "High");
  await expect.element(screen.getByRole("status")).toHaveTextContent("High");
  await expect.element(screen.getByRole("button", { name: "Session Mode: Plan" })).toBeVisible();
  await expect.element(speed).toBeVisible();
});

it("shows a saved effort as read-only while the catalog is empty and restores the controls when it returns", async () => {
  const initialOptions = [{ id: "thought_level", value: "high" }];
  await using screen = await render(<Column models={[]} initialOptions={initialOptions} />, {
    router: false,
  });
  const slider = screen.getByRole("slider", { name: "Reasoning effort" });
  await expect.element(screen.getByRole("status")).toHaveTextContent("High");
  await expect.element(screen.getByText("Model options: Unavailable.")).toBeVisible();
  await expect.element(slider).not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "High" })).not.toBeInTheDocument();

  await screen.rerender(<Column models={models} initialOptions={initialOptions} />);
  await expect.element(slider).toHaveAttribute("aria-valuetext", "High");
  await userEvent.click(screen.getByRole("button", { name: "Low" }));
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Low");
});

it("shows the concise Access row only when the picker owns permissions", async () => {
  const footer = (showPermissions = true) => (
    <ComposerPickerFooter
      traits={null}
      showPermissions={showPermissions}
      runtimeMode="auto"
      runtimeModeOptions={(["full-access", "auto", "approval-required"] as const).map((mode) =>
        resolveRuntimeModeOption(mode),
      )}
      onRuntimeModeChange={() => {}}
    />
  );
  await using screen = await render(footer(), { router: false });

  const label = screen.container.querySelector<HTMLElement>("[data-v9-perm-label]")!;
  expect(label.textContent?.trim()).toBe("Access");
  expect(label.textContent).not.toContain("footer");
  await screen.rerender(footer(false));
  const permissions = screen.getByRole("radiogroup", { name: "Permissions" });
  await expect.element(permissions).not.toBeInTheDocument();
  await screen.rerender(footer(true));
  await expect.element(permissions).toBeVisible();
});
