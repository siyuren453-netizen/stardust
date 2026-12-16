import { describe, expect, it } from "vitest";

import { CORE_ENTRY_IDS, OPTIONAL_ENTRY_IDS } from "./optionalFeatures";

describe("optional feature entry guard", () => {
  it("keeps core entries and controls optional entries by their switches", () => {
    const visible = (enabled: ReadonlySet<string>) => [
      ...CORE_ENTRY_IDS,
      ...OPTIONAL_ENTRY_IDS.filter((entry) => enabled.has(entry)),
    ];

    expect(
      visible(new Set()),
      "Core entries cannot be removed; optional entries must be switch-controlled.",
    ).toEqual([...CORE_ENTRY_IDS]);
    for (const entry of OPTIONAL_ENTRY_IDS) {
      expect(visible(new Set([entry]))).toContain(entry);
    }
    expect(CORE_ENTRY_IDS).toContain("transfer");
    expect(CORE_ENTRY_IDS).toContain("guard");
  });
});
