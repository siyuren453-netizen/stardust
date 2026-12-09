import { it as effectIt } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { describe, expect, it } from "vite-plus/test";

import {
  compareGlimmerVersions,
  decodeGlimmerReleaseNotesManifest,
  normalizeGlimmerVersion,
  parseGlimmerChangelog,
  resolvePendingGlimmerReleaseNotes,
  resolveVisibleGlimmerReleaseNotes,
  splitGlimmerReleaseNoteLead,
  tokenizeGlimmerReleaseNoteInline,
} from "./glimmerReleaseNotes.ts";

const SAMPLE_CHANGELOG = [
  "# Glimmer Changelog",
  "",
  "---",
  "",
  "## v3.1.13\uFF082026-12-08\uFF09",
  "",
  "### Desktop & Web",
  "",
  "- Startup release notes\uFF1AShows a concise announcement after each update with `GLIMMER_CHANGELOG.md` as the single source.",
  "  Supports reopening anytime from Settings.",
  "",
  "### Mobile",
  "",
  "- Native sheet announcement on iOS and Android.",
  "",
  "## v3.1.12\uFF082026-12-07\uFF09",
  "",
  "### Desktop & Web",
  "",
  "- Fixed narrow-width model name truncation.",
  "",
  "## v3.1.11 (2026-12-06)",
  "",
  "- Kept original English agent mode names.",
].join("\n");

describe("glimmerReleaseNotes", () => {
  it("normalizes and compares semver versions while rejecting 0.x dev fallbacks", () => {
    expect(normalizeGlimmerVersion("v3.1.12")).toBe("3.1.12");
    expect(normalizeGlimmerVersion("3.1.12")).toBe("3.1.12");
    expect(normalizeGlimmerVersion("0.0.0")).toBeNull();
    expect(normalizeGlimmerVersion("")).toBeNull();
    expect(compareGlimmerVersions("3.1.12", "3.1.9")).toBeGreaterThan(0);
    expect(compareGlimmerVersions("3.2.0", "3.1.99")).toBeGreaterThan(0);
    expect(compareGlimmerVersions("3.1.12", "3.1.12")).toBe(0);
  });

  it("parses sections, bullets, continuation lines, and respects maxEntries", () => {
    const entries = parseGlimmerChangelog(SAMPLE_CHANGELOG, { maxEntries: 2 });
    expect(entries).toEqual([
      {
        version: "3.1.13",
        date: "2026-12-08",
        sections: [
          {
            heading: "Desktop & Web",
            items: [
              "Startup release notes\uFF1AShows a concise announcement after each update with `GLIMMER_CHANGELOG.md` as the single source. Supports reopening anytime from Settings.",
            ],
          },
          {
            heading: "Mobile",
            items: ["Native sheet announcement on iOS and Android."],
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
    ]);

    const all = parseGlimmerChangelog(SAMPLE_CHANGELOG, { maxEntries: 5 });
    expect(all[2]).toEqual({
      version: "3.1.11",
      date: "2026-12-06",
      sections: [{ heading: "", items: ["Kept original English agent mode names."] }],
    });
  });

  it("keeps nested bullets separate and exposes top-level highlights", () => {
    const [entry] = parseGlimmerChangelog(
      [
        "## v3.1.23 (2026-12-08)",
        "### 手机和平板",
        "- **手机本机模型全面支持 5 档推理强度**：",
        "  - 新对话草稿页支持切换。",
        "  - 会话设置支持切换。",
        "    - 默认档位与实际发送参数保持一致。",
        "- 修复对话页顶栏文字重叠。",
      ].join("\n"),
    );

    expect(entry?.sections[0]).toEqual({
      heading: "手机和平板",
      items: [
        "**手机本机模型全面支持 5 档推理强度**：",
        "新对话草稿页支持切换。",
        "会话设置支持切换。",
        "默认档位与实际发送参数保持一致。",
        "修复对话页顶栏文字重叠。",
      ],
      itemDetails: [
        {
          text: "**手机本机模型全面支持 5 档推理强度**：",
          children: [
            { text: "新对话草稿页支持切换。", children: [] },
            {
              text: "会话设置支持切换。",
              children: [{ text: "默认档位与实际发送参数保持一致。", children: [] }],
            },
          ],
        },
        { text: "修复对话页顶栏文字重叠。", children: [] },
      ],
      highlights: ["**手机本机模型全面支持 5 档推理强度**：", "修复对话页顶栏文字重叠。"],
    });
  });

  effectIt.live("parses the real repository GLIMMER_CHANGELOG.md cleanly", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const changelogPath = path.resolve(import.meta.dirname, "../../../GLIMMER_CHANGELOG.md");
      const raw = yield* fs.readFileString(changelogPath);
      const entries = parseGlimmerChangelog(raw, { maxEntries: 12 });
      expect(entries.length).toBeGreaterThanOrEqual(5);
      expect(entries[0]?.version).toMatch(/^[1-9]\d*\.\d+\.\d+$/);
      expect(entries[0]?.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(entries[0]?.sections.length).toBeGreaterThan(0);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it("resolves pending notes on first-seen upgrade, multi-version jump, and already-seen state", () => {
    const entries = parseGlimmerChangelog(SAMPLE_CHANGELOG);

    // First launch after feature lands on 3.1.13 (no prior lastSeenVersion stored)
    expect(
      resolvePendingGlimmerReleaseNotes({
        currentVersion: "3.1.13",
        lastSeenVersion: null,
        entries,
      }).map((entry) => entry.version),
    ).toEqual(["3.1.13"]);

    // Upgraded across multiple versions (3.1.11 -> 3.1.13)
    expect(
      resolvePendingGlimmerReleaseNotes({
        currentVersion: "3.1.13",
        lastSeenVersion: "3.1.11",
        entries,
      }).map((entry) => entry.version),
    ).toEqual(["3.1.13", "3.1.12"]);

    // Already dismissed current version
    expect(
      resolvePendingGlimmerReleaseNotes({
        currentVersion: "3.1.13",
        lastSeenVersion: "3.1.13",
        entries,
      }),
    ).toEqual([]);

    // Running an older build than lastSeenVersion never re-opens
    expect(
      resolvePendingGlimmerReleaseNotes({
        currentVersion: "3.1.12",
        lastSeenVersion: "3.1.13",
        entries,
      }),
    ).toEqual([]);

    // Dev 0.0.0 version never auto-opens
    expect(
      resolvePendingGlimmerReleaseNotes({
        currentVersion: "0.0.0",
        lastSeenVersion: null,
        entries,
      }),
    ).toEqual([]);

    // Manual view caps at currentVersion
    expect(
      resolveVisibleGlimmerReleaseNotes({
        currentVersion: "3.1.12",
        entries,
      }).map((entry) => entry.version),
    ).toEqual(["3.1.12", "3.1.11"]);
  });

  it("splits lead titles on fullwidth colon outside inline code and tokenizes inline styles", () => {
    expect(splitGlimmerReleaseNoteLead("Short title\uFF1ADetailed description")).toEqual({
      lead: "Short title",
      body: "Detailed description",
    });
    expect(splitGlimmerReleaseNoteLead("No colon here")).toEqual({
      lead: null,
      body: "No colon here",
    });
    expect(splitGlimmerReleaseNoteLead("`code\uFF1Ainside` rest")).toEqual({
      lead: null,
      body: "`code\uFF1Ainside` rest",
    });
    expect(
      tokenizeGlimmerReleaseNoteInline("Use `v3.1.13`, **bold**, and `Glimmer.exe` now."),
    ).toEqual([
      { kind: "text", value: "Use ", offset: 0 },
      { kind: "code", value: "v3.1.13", offset: 4 },
      { kind: "text", value: ", ", offset: 13 },
      { kind: "bold", value: "bold", offset: 15 },
      { kind: "text", value: ", and ", offset: 23 },
      { kind: "code", value: "Glimmer.exe", offset: 29 },
      { kind: "text", value: " now.", offset: 42 },
    ]);
  });

  it("decodes valid manifests and ignores malformed entries", () => {
    const manifest = decodeGlimmerReleaseNotesManifest({
      entries: [
        { version: "v3.1.13", date: "2026-12-08", sections: [{ heading: "Web", items: ["Fix"] }] },
        { version: "0.0.0", date: "2026-12-08", sections: [{ heading: "Web", items: ["Skip"] }] },
        { version: "3.1.12", date: "2026-12-07", sections: [] },
      ],
    });
    expect(manifest.entries).toHaveLength(1);
    expect(manifest.entries[0]?.version).toBe("3.1.13");
  });
});
