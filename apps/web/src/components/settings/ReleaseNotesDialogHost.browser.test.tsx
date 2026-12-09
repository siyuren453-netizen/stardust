import "~/index.css";
import type { GlimmerReleaseNoteEntry } from "@t3tools/shared/glimmerReleaseNotes";
import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { testUiLocale } from "../../../test/uiLocale";
import {
  __resetReleaseNotesStoreForTests,
  openReleaseNotesDialog,
  RELEASE_NOTES_SEEN_VERSION_STORAGE_KEY,
} from "../../state/releaseNotes";
import { ReleaseNotesDialogHost } from "./ReleaseNotesDialogHost";

const SAMPLE_ENTRIES: ReadonlyArray<GlimmerReleaseNoteEntry> = [
  {
    version: "3.1.13",
    date: "2026-12-08",
    sections: [
      {
        heading: "Desktop & Web",
        items: [
          "Startup release notes\uFF1AShows highlights from `GLIMMER_CHANGELOG.md` once after each update.",
        ],
      },
    ],
  },
  {
    version: "3.1.12",
    date: "2026-12-07",
    sections: [
      {
        heading: "Desktop & Web",
        items: ["Fixed narrow-width model name truncation."],
      },
    ],
  },
  {
    version: "3.1.11",
    date: "2026-12-06",
    sections: [
      {
        heading: "Desktop & Web",
        items: ["Kept original English mode names."],
      },
    ],
  },
];

function useReleaseNotesSeenVersion(lastSeenVersion: string | null): Disposable {
  __resetReleaseNotesStoreForTests({ lastSeenVersion });
  return {
    [Symbol.dispose]() {
      __resetReleaseNotesStoreForTests({ lastSeenVersion: null });
    },
  };
}

describe("ReleaseNotesDialogHost", () => {
  it("auto-opens once on a new version, records acknowledgement on dismiss, and supports reopening manually", async () => {
    using _seen = useReleaseNotesSeenVersion("3.1.12");

    await using screen = await render(
      <ReleaseNotesDialogHost allowAutoOpen currentVersion="3.1.13" entries={SAMPLE_ENTRIES} />,
    );

    await expect.element(screen.getByText("Glimmer updated to v3.1.13")).toBeVisible();
    await expect.element(screen.getByText("Startup release notes")).toBeVisible();
    await expect.element(screen.getByText("GLIMMER_CHANGELOG.md")).toBeVisible();

    await screen.getByRole("button", { name: "Earlier versions" }).click();
    await expect
      .element(screen.getByText("Fixed narrow-width model name truncation."))
      .toBeVisible();
    await expect.element(screen.getByText("Kept original English mode names.")).toBeVisible();

    await screen.getByRole("button", { name: "Latest only" }).click();
    await expect
      .element(screen.getByText("Kept original English mode names."))
      .not.toBeInTheDocument();

    await screen.getByRole("button", { name: "Got it" }).click();
    await expect.element(screen.getByText("Glimmer updated to v3.1.13")).not.toBeInTheDocument();
    expect(localStorage.getItem(RELEASE_NOTES_SEEN_VERSION_STORAGE_KEY)).toBe("3.1.13");

    openReleaseNotesDialog();
    await expect.element(screen.getByText("What's new in Glimmer")).toBeVisible();
    await screen.getByRole("button", { name: "Done", exact: true }).click();
    await expect.element(screen.getByText("What's new in Glimmer")).not.toBeInTheDocument();
  });

  it("does not auto-open when the current version was already seen", async () => {
    using _seen = useReleaseNotesSeenVersion("3.1.13");

    await using screen = await render(
      <ReleaseNotesDialogHost allowAutoOpen currentVersion="3.1.13" entries={SAMPLE_ENTRIES} />,
    );

    await expect.element(screen.getByText("Glimmer updated to v3.1.13")).not.toBeInTheDocument();
  });

  it("shows all skipped versions when jumping across multiple releases", async () => {
    using _seen = useReleaseNotesSeenVersion("3.1.11");

    await using screen = await render(
      <ReleaseNotesDialogHost allowAutoOpen currentVersion="3.1.13" entries={SAMPLE_ENTRIES} />,
    );

    await expect.element(screen.getByText("Glimmer updated to v3.1.13")).toBeVisible();
    await expect.element(screen.getByText("Highlights from your last 2 updates.")).toBeVisible();
    await expect
      .element(screen.getByText("Fixed narrow-width model name truncation."))
      .toBeVisible();
  });

  it("renders Chinese release announcement copy from the bundled changelog cleanly", async () => {
    using _locale = testUiLocale("zh-CN");
    using _seen = useReleaseNotesSeenVersion(null);
    await page.viewport(1280, 800);
    document.documentElement.classList.add("dark");

    await using screen = await render(
      <ReleaseNotesDialogHost allowAutoOpen currentVersion="3.1.23" />,
    );

    await expect
      .element(screen.getByText("\u5FAE\u5149\u5DF2\u66F4\u65B0\u81F3 v3.1.23"))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "\u67E5\u770B\u66F4\u65E9\u7248\u672C" }))
      .toBeVisible();
    if (import.meta.env.VITE_STARDUST_FIX_SHOTS) {
      await page.screenshot({
        path: `${import.meta.env.VITE_STARDUST_FIX_SHOTS}/release-notes-dark-desktop.png`,
      });
    }

    await screen.getByRole("button", { name: "\u67E5\u770B\u66F4\u65E9\u7248\u672C" }).click();
    await expect.element(screen.getByText("v3.1.22")).toBeVisible();

    const popup = document.querySelector<HTMLElement>('[data-slot="dialog-popup"]');
    expect(popup).not.toBeNull();
    const rect = popup!.getBoundingClientRect();
    expect(rect.height).toBeLessThanOrEqual(window.innerHeight);

    if (import.meta.env.VITE_STARDUST_FIX_SHOTS) {
      document.documentElement.classList.remove("dark");
      await page.screenshot({
        path: `${import.meta.env.VITE_STARDUST_FIX_SHOTS}/release-notes-light-expanded.png`,
      });
      document.documentElement.classList.add("dark");
      await page.viewport(390, 844);
      await page.screenshot({
        path: `${import.meta.env.VITE_STARDUST_FIX_SHOTS}/release-notes-dark-mobile.png`,
      });
      await page.viewport(1280, 800);
    }

    document.documentElement.classList.remove("dark");
    await screen.getByRole("button", { name: "\u77E5\u9053\u4E86" }).click();
    await expect
      .element(screen.getByText("\u5FAE\u5149\u5DF2\u66F4\u65B0\u81F3 v3.1.23"))
      .not.toBeInTheDocument();
  });

  it("shows highlights first by default and expands full notes on demand", async () => {
    using _seen = useReleaseNotesSeenVersion("3.1.12");
    const detailedEntries: ReadonlyArray<GlimmerReleaseNoteEntry> = [
      {
        version: "3.1.13",
        date: "2026-12-08",
        sections: [
          {
            heading: "Desktop & Web",
            items: [
              "First highlight\uFF1AThree-column layout landed.",
              "Second highlight\uFF1ABottom quota dock added.",
              "Third highlight\uFF1ASession inspector updated.",
              "Fourth highlight\uFF1ANew session screen refined.",
              "Fifth detail\uFF1AExtra internal polish item.",
            ],
          },
        ],
      },
    ];

    await using screen = await render(
      <ReleaseNotesDialogHost allowAutoOpen currentVersion="3.1.13" entries={detailedEntries} />,
    );

    await expect.element(screen.getByText("First highlight")).toBeVisible();
    await expect.element(screen.getByText("Fifth detail")).not.toBeInTheDocument();

    await screen.getByRole("button", { name: "View full notes" }).click();
    await expect.element(screen.getByText("Fifth detail")).toBeVisible();

    await screen.getByRole("button", { name: "Highlights only" }).click();
    await expect.element(screen.getByText("Fifth detail")).not.toBeInTheDocument();
  });
});
