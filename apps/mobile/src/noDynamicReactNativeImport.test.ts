import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { describe, expect, it } from "@effect/vitest";

const SRC_ROOT = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
// Matches runtime dynamic `import("react-native")` while excluding TS type queries (`typeof import(...)` / `import(...).Type`).
const RUNTIME_DYNAMIC_RN_IMPORT =
  /(?<!typeof\s)\bimport\s*\(\s*["']react-native["']\s*\)(?!\s*\.)/u;

function collectProductionSourceFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of NodeFS.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = NodePath.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectProductionSourceFiles(fullPath));
      continue;
    }
    if (!/\.(?:ts|tsx|js|jsx)$/u.test(entry.name)) continue;
    if (/\.test\.(?:ts|tsx|js|jsx)$/u.test(entry.name)) continue;
    files.push(fullPath);
  }
  return files;
}

function stripLineComment(line: string): string {
  const idx = line.indexOf("//");
  return idx >= 0 ? line.slice(0, idx) : line;
}

describe("no dynamic import('react-native') in mobile production code", () => {
  it("forbids dynamic import('react-native') so Metro importAll never invokes dev-only TurboModules in Release builds", () => {
    const violations: string[] = [];
    for (const filePath of collectProductionSourceFiles(SRC_ROOT)) {
      const content = NodeFS.readFileSync(filePath, "utf8").replace(/\/\*[\s\S]*?\*\//gu, (m) =>
        m.replace(/[^\r\n]/gu, " "),
      );
      const lines = content.split(/\r?\n/u);
      lines.forEach((line, index) => {
        if (RUNTIME_DYNAMIC_RN_IMPORT.test(stripLineComment(line))) {
          const rel = NodePath.relative(SRC_ROOT, filePath).replaceAll("\\", "/");
          violations.push(`${rel}:${index + 1}: ${line.trim()}`);
        }
      });
    }

    expect(
      violations,
      [
        'Dynamic `import("react-native")` triggers Metro `importAll`, which evaluates every lazy getter on `react-native`',
        "(including `DevMenu` / `DevSettings` `getEnforcing()`), causing an immediate `RCTFatal` SIGABRT crash in iOS Release builds.",
        'Fix: use a static `import { ... } from "react-native"` or import a narrow helper module such as `./nativePlatform`.',
        ...violations,
      ].join("\n"),
    ).toEqual([]);
  });
});
