#!/usr/bin/env node
/**
 * Extracts a versioned Chinese changelog section from GLIMMER_CHANGELOG.md
 * (or any Markdown changelog using `## vX.Y.Z...` headings) for GitHub Releases.
 */

import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const HEADING_RE = /^##\s+v?([0-9]+\.[0-9]+\.[0-9]+(?:[-+][0-9A-Za-z.-]+)?)\b(.*)$/;

export function normalizeVersion(raw) {
  return String(raw ?? "")
    .trim()
    .replace(/^v/i, "");
}

export function computeAndroidVersionCode(rawVersion) {
  const normalized = normalizeVersion(rawVersion);
  const match = normalized.match(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
  if (!match) return null;
  const major = Number.parseInt(match[1], 10);
  const minor = Number.parseInt(match[2], 10);
  const patch = Number.parseInt(match[3], 10);
  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    !Number.isSafeInteger(patch)
  ) {
    return null;
  }
  // v2.4.100+ occupied 20500..20599, so v2.5.0+ shifts minor by +1 (2.5.0 -> 20600, 2.5.1 -> 20601).
  const shiftedMinor = major > 2 || (major === 2 && minor >= 5) ? minor + 1 : minor;
  // Reject spills into the next version rather than publishing two builds with the same code.
  if (shiftedMinor > 99 || patch > (major === 2 && minor === 4 ? 199 : 99)) return null;
  const code = major * 10_000 + shiftedMinor * 100 + patch;
  return Number.isSafeInteger(code) && code > 0 && code <= 2_100_000_000 ? code : null;
}

export function parseChangelogSections(markdown) {
  const lines = String(markdown ?? "")
    .replace(/\r\n/g, "\n")
    .split("\n");
  const sections = [];
  let current = null;

  for (const line of lines) {
    const match = line.match(HEADING_RE);
    if (match) {
      if (current) {
        sections.push(finalizeSection(current));
      }
      current = {
        version: match[1],
        heading: line.trim(),
        lines: [],
      };
      continue;
    }
    if (current) {
      current.lines.push(line);
    }
  }

  if (current) {
    sections.push(finalizeSection(current));
  }

  return sections;
}

function finalizeSection(section) {
  const trimmedLines = [...section.lines];
  while (trimmedLines.length > 0 && trimmedLines[0].trim() === "") {
    trimmedLines.shift();
  }
  while (
    trimmedLines.length > 0 &&
    (trimmedLines[trimmedLines.length - 1].trim() === "" ||
      /^---+$/.test(trimmedLines[trimmedLines.length - 1].trim()))
  ) {
    trimmedLines.pop();
  }
  return {
    version: section.version,
    heading: section.heading,
    body: trimmedLines.join("\n"),
  };
}

export function findChangelogSection(markdown, requestedVersion) {
  const sections = parseChangelogSections(markdown);
  if (sections.length === 0) return null;

  const target = normalizeVersion(requestedVersion);
  if (target) {
    const exact = sections.find((item) => normalizeVersion(item.version) === target);
    if (exact) return { ...exact, matchedExact: true };
  }
  return { ...sections[0], matchedExact: false };
}

export function buildReleaseNotes({
  markdown,
  version,
  assetName,
  platform,
  packageId,
  extraNote,
}) {
  const resolvedVersion = normalizeVersion(version);
  const section = findChangelogSection(markdown, resolvedVersion);

  const parts = [];
  if (section) {
    if (!section.matchedExact && resolvedVersion) {
      parts.push(
        `> 注：\`GLIMMER_CHANGELOG.md\` 尚未单独列出 \`v${resolvedVersion}\`，以下展示最新记录（\`v${section.version}\`）。`,
      );
      parts.push("");
    }
    parts.push(section.heading);
    parts.push("");
    parts.push(section.body);
  } else {
    parts.push(`## v${resolvedVersion || "latest"}`);
    parts.push("");
    parts.push("- 自动构建发布版本。");
  }

  const metaLines = [];
  if (assetName) metaLines.push(`- 产物文件：\`${assetName}\``);
  if (platform) metaLines.push(`- 平台：${platform}`);
  if (packageId) metaLines.push(`- 应用标识：\`${packageId}\``);
  if (extraNote) metaLines.push(`- 说明：${extraNote}`);

  if (metaLines.length > 0) {
    parts.push("");
    parts.push("---");
    parts.push("");
    parts.push("### 本次构建附件说明");
    parts.push(...metaLines);
  }

  return `${parts.join("\n").trim()}\n`;
}

function parseCliArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--print-latest-version") {
      args.printLatestVersion = true;
      continue;
    }
    if (token === "--print-android-version-code") {
      args.printAndroidVersionCode = true;
      continue;
    }
    if (token.startsWith("--") && i + 1 < argv.length) {
      args[token.slice(2)] = argv[i + 1];
      i += 1;
    }
  }
  return args;
}

const isMain =
  process.argv[1] &&
  NodePath.resolve(process.argv[1]) === NodePath.resolve(NodeURL.fileURLToPath(import.meta.url));

if (isMain) {
  const args = parseCliArgs(process.argv.slice(2));
  const changelogPath = NodePath.resolve(args.changelog || "GLIMMER_CHANGELOG.md");
  let markdown = "";
  try {
    markdown = NodeFS.readFileSync(changelogPath, "utf8");
  } catch {
    markdown = "";
  }

  if (args.printLatestVersion) {
    const sections = parseChangelogSections(markdown);
    if (sections.length > 0) {
      process.stdout.write(sections[0].version);
    }
    process.exit(0);
  }

  if (args.printAndroidVersionCode) {
    const targetVersion = args.version || parseChangelogSections(markdown)[0]?.version || "";
    const versionCode = computeAndroidVersionCode(targetVersion);
    if (versionCode === null) {
      console.error("Invalid or ambiguous Android version: " + targetVersion);
      process.exit(1);
    }
    process.stdout.write(String(versionCode));
    process.exit(0);
  }

  const output = buildReleaseNotes({
    markdown,
    version: args.version,
    assetName: args.asset,
    platform: args.platform,
    packageId: args["package-id"],
    extraNote: args["extra-note"],
  });
  process.stdout.write(output);
}
