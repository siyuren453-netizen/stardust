import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import * as NodeURL from "node:url";

import {
  buildReleaseNotes,
  computeAndroidVersionCode,
  findChangelogSection,
  parseChangelogSections,
} from "./extract-glimmer-release-notes.mjs";

const REPO_ROOT = NodePath.resolve(NodeURL.fileURLToPath(new URL("../..", import.meta.url)));
const SCRIPT_PATH = NodePath.resolve(
  REPO_ROOT,
  ".github/scripts/extract-glimmer-release-notes.mjs",
);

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

NodeTest.test("parses version sections cleanly without trailing horizontal rules", () => {
  const sections = parseChangelogSections(SAMPLE_CHANGELOG);
  NodeAssert.equal(sections.length, 2);
  NodeAssert.equal(sections[0].version, "2.4.116");
  NodeAssert.ok(sections[0].body.includes("全新微光视觉重设计"));
  NodeAssert.ok(!sections[0].body.endsWith("---"));
  NodeAssert.equal(sections[1].version, "2.4.115");
});

NodeTest.test("matches exact requested version when present", () => {
  const found = findChangelogSection(SAMPLE_CHANGELOG, "v2.4.115");
  NodeAssert.ok(found);
  NodeAssert.equal(found.matchedExact, true);
  NodeAssert.equal(found.version, "2.4.115");
  NodeAssert.equal(found.body, "- 五页全量升级。");
});

NodeTest.test(
  "falls back to latest section with notice when version is newer than changelog",
  () => {
    const notes = buildReleaseNotes({
      markdown: SAMPLE_CHANGELOG,
      version: "2.4.117",
      assetName: "Glimmer-Android-v2.4.117.apk",
      platform: "Android (arm64-v8a)",
      packageId: "com.siyu.glimmer",
    });
    NodeAssert.ok(notes.includes("v2.4.117"));
    NodeAssert.ok(notes.includes("v2.4.116"));
    NodeAssert.ok(notes.includes("Glimmer-Android-v2.4.117.apk"));
    NodeAssert.ok(notes.includes("com.siyu.glimmer"));
  },
);

NodeTest.test(
  "computes strictly monotonic Android versionCode aligned with v2.4.120 -> 20520 and v2.5.0 -> 20600",
  () => {
    NodeAssert.equal(computeAndroidVersionCode("2.4.120"), 20520);
    NodeAssert.equal(computeAndroidVersionCode("v2.5.0"), 20600);
    NodeAssert.equal(computeAndroidVersionCode("2.5.1"), 20601);
    NodeAssert.equal(computeAndroidVersionCode("2.5.2"), 20602);
    NodeAssert.equal(computeAndroidVersionCode("2.6.0"), 20700);
    NodeAssert.equal(computeAndroidVersionCode("3.0.0"), 30100);
    NodeAssert.equal(computeAndroidVersionCode("invalid"), null);
    NodeAssert.ok(computeAndroidVersionCode("2.5.0") > computeAndroidVersionCode("2.4.120"));
    NodeAssert.ok(computeAndroidVersionCode("2.5.1") > computeAndroidVersionCode("2.5.0"));
  },
);

NodeTest.test("CLI prints latest changelog version and matching Android versionCode", () => {
  const latest = NodeChildProcess.execFileSync(
    process.execPath,
    [
      SCRIPT_PATH,
      "--changelog",
      NodePath.resolve(REPO_ROOT, "GLIMMER_CHANGELOG.md"),
      "--print-latest-version",
    ],
    { encoding: "utf8" },
  );
  const code = NodeChildProcess.execFileSync(
    process.execPath,
    [SCRIPT_PATH, "--version", latest, "--print-android-version-code"],
    { encoding: "utf8" },
  );
  NodeAssert.match(latest, /^2\.[5-9]\.\d+$/);
  NodeAssert.equal(Number(code), computeAndroidVersionCode(latest));
  NodeAssert.ok(Number(code) >= 20601);
});

NodeTest.test(
  "Android workflow and local Windows build script resolve default version from GLIMMER_CHANGELOG.md and align output dir",
  () => {
    const androidWorkflow = NodeFS.readFileSync(
      NodePath.resolve(REPO_ROOT, ".github/workflows/glimmer-android-apk.yml"),
      "utf8",
    );
    NodeAssert.ok(
      androidWorkflow.includes(
        ".github/scripts/extract-glimmer-release-notes.mjs --changelog GLIMMER_CHANGELOG.md --print-latest-version",
      ),
    );
    NodeAssert.ok(androidWorkflow.includes("--print-android-version-code"));
    NodeAssert.ok(!androidWorkflow.includes('resolved_mobile_version="2.4.${GITHUB_RUN_NUMBER}"'));

    const localScript = NodeFS.readFileSync(
      NodePath.resolve(REPO_ROOT, "scripts/build-android-custom.ps1"),
      "utf8",
    );
    NodeAssert.ok(localScript.includes("GLIMMER_CHANGELOG.md"));
    NodeAssert.ok(localScript.includes("D:\\ai\\releases\\Glimmer"));
    NodeAssert.ok(!localScript.includes("Downloads\\Glimmer-Android-v{0}.apk"));
    NodeAssert.ok(!localScript.includes('"2.4.$BuildNumber"'));
  },
);
