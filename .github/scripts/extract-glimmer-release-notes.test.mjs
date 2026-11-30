import assert from "node:assert/strict";
import test from "node:test";

import {
  buildReleaseNotes,
  findChangelogSection,
  parseChangelogSections,
} from "./extract-glimmer-release-notes.mjs";

const SAMPLE_CHANGELOG = `# 微光（Glimmer）更新记录本

说明段落。

---

## v2.4.116（2026-11-30）

### 桌面端 & 网页端
- 全新微光视觉重设计。

### 手机端（iOS / Android）
- 助手聊天支持运行中随时引导。

---

## v2.4.115（2026-11-30）

- 五页全量升级。
`;

test("parses version sections cleanly without trailing horizontal rules", () => {
  const sections = parseChangelogSections(SAMPLE_CHANGELOG);
  assert.equal(sections.length, 2);
  assert.equal(sections[0].version, "2.4.116");
  assert.ok(sections[0].body.includes("全新微光视觉重设计"));
  assert.ok(!sections[0].body.endsWith("---"));
  assert.equal(sections[1].version, "2.4.115");
});

test("matches exact requested version when present", () => {
  const found = findChangelogSection(SAMPLE_CHANGELOG, "v2.4.115");
  assert.ok(found);
  assert.equal(found.matchedExact, true);
  assert.equal(found.version, "2.4.115");
  assert.equal(found.body, "- 五页全量升级。");
});

test("falls back to latest section with notice when version is newer than changelog", () => {
  const notes = buildReleaseNotes({
    markdown: SAMPLE_CHANGELOG,
    version: "2.4.117",
    assetName: "Glimmer-Android-v2.4.117.apk",
    platform: "Android (arm64-v8a)",
    packageId: "com.siyu.glimmer",
  });
  assert.ok(notes.includes("v2.4.117"));
  assert.ok(notes.includes("v2.4.116"));
  assert.ok(notes.includes("Glimmer-Android-v2.4.117.apk"));
  assert.ok(notes.includes("com.siyu.glimmer"));
});
