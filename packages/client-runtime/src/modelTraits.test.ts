import type { ProviderOptionDescriptor } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { buildTraitsTriggerDisplay, getDescriptorStringValue } from "./modelTraits.ts";

describe("buildTraitsTriggerDisplay", () => {
  it.each([
    { currentValue: undefined, defaultValue: undefined, value: null, label: "Thinking" },
    { currentValue: undefined, defaultValue: "high", value: "high", label: "High" },
    { currentValue: "low", defaultValue: undefined, value: "low", label: "Low" },
    { currentValue: "max", defaultValue: "high", value: "max", label: "Max" },
    { id: "effort", currentValue: undefined, defaultValue: undefined, value: null, label: "" },
  ])("labels Pi thinking without inventing a selection: $label ($value)", (input) => {
    const descriptor: Extract<ProviderOptionDescriptor, { type: "select" }> = {
      id: input.id ?? "thinking",
      label: "Thinking",
      type: "select",
      options: ["low", "high", "max"].map((id) => ({
        id,
        label: id[0]!.toUpperCase() + id.slice(1),
        ...(id === input.defaultValue ? { isDefault: true } : {}),
      })),
      ...(input.currentValue ? { currentValue: input.currentValue } : {}),
    };

    expect(
      buildTraitsTriggerDisplay({
        descriptors: [descriptor],
        primarySelectDescriptorId: descriptor.id,
        ultrathinkPromptControlled: false,
      }).label,
    ).toBe(input.label);
    expect(getDescriptorStringValue(descriptor)).toBe(input.value);
  });
});

describe("buildTraitsTriggerDisplay labels", () => {
  const descriptors: ReadonlyArray<ProviderOptionDescriptor> = [
    {
      id: "reasoningEffort",
      label: "Reasoning",
      type: "select",
      options: [
        { id: "low", label: "Low" },
        { id: "medium", label: "Medium" },
        { id: "high", label: "High" },
      ],
      currentValue: "medium",
    },
    {
      id: "serviceTier",
      label: "Speed",
      type: "select",
      options: [
        { id: "default", label: "Standard" },
        { id: "priority", label: "Fast" },
      ],
      currentValue: "priority",
    },
    {
      id: "cyberAccessProgram",
      label: "Access program",
      type: "select",
      options: [{ id: "standard", label: "Standard" }],
      currentValue: "standard",
    },
  ];
  const zh: Record<string, string> = {
    Medium: "中",
    Fast: "快速",
    Standard: "标准",
    "Bypass Permissions": "跳过权限确认",
  };
  const translateEffortLabel = (label: string) => zh[label] ?? label;

  it("localizes only the reasoning level and drops options that offer a single choice", () => {
    const display = buildTraitsTriggerDisplay({
      descriptors,
      primarySelectDescriptorId: "reasoningEffort",
      ultrathinkPromptControlled: false,
      translateEffortLabel,
    });
    expect(display.label).toBe("中 · Fast");
    expect(display.speedLabel).toBe("Fast");
  });

  it("keeps agent modes and speed tiers under the agent's own names", () => {
    const display = buildTraitsTriggerDisplay({
      descriptors: [
        {
          id: "mode",
          label: "Session Mode",
          type: "select",
          options: [
            { id: "default", label: "Default" },
            { id: "bypass", label: "Bypass Permissions" },
          ],
          currentValue: "bypass",
        },
        descriptors[0]!,
        {
          id: "serviceTier",
          label: "Service tier",
          type: "select",
          options: [
            { id: "standard", label: "Standard" },
            { id: "priority", label: "Priority" },
          ],
          currentValue: "standard",
        },
      ],
      primarySelectDescriptorId: "mode",
      ultrathinkPromptControlled: false,
      translateEffortLabel,
    });
    expect(display.label).toBe("Bypass Permissions · 中 · Standard");
  });
});
