import { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import { usageSelectionKeys } from "./usage";

vi.mock("./server", () => ({ serverEnvironment: {} }));
vi.mock("./presentation", () => ({ environmentPresentations: {} }));
vi.mock("./session", () => ({ environmentSession: {}, readEnvironmentScope: vi.fn() }));
vi.mock("../rpc/atomRegistry", () => ({ appAtomRegistry: {} }));

const first = EnvironmentId.make("first");
const second = EnvironmentId.make("second");

it("keys a rebuilt selection by its contents so the merged usage is reused", () => {
  const before = usageSelectionKeys(new Set([first, second]), new Set(["codex", "claude"]));
  const rebuilt = usageSelectionKeys(new Set([second, first]), new Set(["claude", "codex"]));
  expect(rebuilt).toEqual(before);
});

it("changes the key when the selection or hidden providers change", () => {
  const all = usageSelectionKeys(null, new Set());
  expect(usageSelectionKeys(new Set(), new Set())).not.toEqual(all);
  expect(usageSelectionKeys(new Set([first]), new Set()).selectedEnvironmentKey).not.toBe(
    usageSelectionKeys(new Set([second]), new Set()).selectedEnvironmentKey,
  );
  expect(usageSelectionKeys(null, new Set(["codex"])).hiddenProvidersKey).not.toBe(
    all.hiddenProvidersKey,
  );
});
