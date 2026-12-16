import { describe, expect, it } from "vite-plus/test";

import {
  CORE_ENTRY_IDS,
  CORE_FOOTER_ENTRY_IDS,
  CORE_PRIMARY_ENTRY_IDS,
  MORE_ENTRY_IDS,
  OPTIONAL_ENTRY_IDS,
} from "./optionalFeatures";

describe("optional feature entry guard", () => {
  it("keeps core entries and controls optional entries by their switches", () => {
    const visible = (enabled: ReadonlySet<string>) => [
      ...CORE_ENTRY_IDS,
      ...OPTIONAL_ENTRY_IDS.filter((entry) => enabled.has(entry)),
    ];

    expect(visible(new Set()), "核心入口不能删除或收进「更多」；可选入口必须受开关控制。").toEqual([
      ...CORE_ENTRY_IDS,
    ]);
    for (const entry of OPTIONAL_ENTRY_IDS) {
      expect(visible(new Set([entry]))).toContain(entry);
    }
    expect(CORE_ENTRY_IDS).toContain("transfer");
    expect(CORE_ENTRY_IDS).toContain("guard");
    expect(CORE_PRIMARY_ENTRY_IDS).toEqual(["threads", "assistant", "transfer", "quota", "guard"]);
    expect(CORE_FOOTER_ENTRY_IDS).toEqual(["settings"]);
    expect(MORE_ENTRY_IDS).toEqual(["overview", "board", "metrics"]);
    expect(MORE_ENTRY_IDS).not.toContain("transfer");
    expect(MORE_ENTRY_IDS).not.toContain("guard");
    expect(MORE_ENTRY_IDS).not.toContain("settings");
  });
});
