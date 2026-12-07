import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const loadPreferencesMock = vi.fn<() => Promise<{ lastSeenReleaseNotesVersion?: string }>>();
const savePreferencesPatchMock = vi.fn<(patch: Record<string, unknown>) => Promise<void>>();

vi.mock("../../persistence/imperative", () => ({
  loadPreferences: () => loadPreferencesMock(),
  savePreferencesPatch: (patch: Record<string, unknown>) => savePreferencesPatchMock(patch),
}));

vi.mock("@t3tools/mobile-release-notes", () => ({
  default: {
    entries: [
      {
        version: "3.1.13",
        date: "2026-12-08",
        sections: [{ heading: "Mobile", items: ["Added startup release notes sheet."] }],
      },
      {
        version: "3.1.12",
        date: "2026-12-07",
        sections: [{ heading: "Desktop & Web", items: ["Fixed narrow model name truncation."] }],
      },
    ],
  },
}));

import {
  __resetMobileReleaseNotesForTests,
  closeMobileReleaseNotes,
  installMobileReleaseNotes,
  loadMobileReleaseNotes,
  openMobileReleaseNotes,
} from "./mobileReleaseNotes";

describe("mobileReleaseNotes", () => {
  afterEach(() => {
    __resetMobileReleaseNotesForTests();
    loadPreferencesMock.mockReset();
    savePreferencesPatchMock.mockReset();
  });

  it("loads release notes lazily with a dynamic import", async () => {
    const source = NodeFS.readFileSync(NodePath.join(__dirname, "mobileReleaseNotes.ts"), "utf8");
    expect(source).toContain('import("@t3tools/mobile-release-notes")');
    expect(source).not.toMatch(/^\s*import\s+.*@t3tools\/mobile-release-notes/mu);

    const manifest = await loadMobileReleaseNotes();
    expect(manifest.entries.map((entry) => entry.version)).toEqual(["3.1.13", "3.1.12"]);
  });

  it("hydrates lastSeenReleaseNotesVersion on install and persists acknowledgement on close", async () => {
    loadPreferencesMock.mockResolvedValue({ lastSeenReleaseNotesVersion: "3.1.12" });
    savePreferencesPatchMock.mockResolvedValue(undefined);

    const dispose = installMobileReleaseNotes();
    await vi.waitFor(() => {
      expect(loadPreferencesMock).toHaveBeenCalledTimes(1);
    });

    openMobileReleaseNotes();
    closeMobileReleaseNotes("3.1.13");
    await vi.waitFor(() => {
      expect(savePreferencesPatchMock).toHaveBeenCalledWith({
        lastSeenReleaseNotesVersion: "3.1.13",
      });
    });

    // Closing again with the same or older version does not write again.
    closeMobileReleaseNotes("3.1.13");
    closeMobileReleaseNotes("3.1.12");
    expect(savePreferencesPatchMock).toHaveBeenCalledTimes(1);
    dispose();
  });
});
