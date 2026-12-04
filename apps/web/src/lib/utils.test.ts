// @effect-diagnostics nodeBuiltinImport:off - source guard test reading index.css.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { cn } from "./utils";

const indexCss = NodeFS.readFileSync(NodePath.resolve(import.meta.dirname, "../index.css"), "utf8");

const TAILWIND_TEXT_SIZES = new Set(["xs", "sm", "base", "lg", "xl"]);

describe("cn", () => {
  it("keeps a background color next to a composer seam background image", () => {
    expect(cn("dark:before:bg-transparent dark:before:bg-composer-seam-below")).toBe(
      "dark:before:bg-transparent dark:before:bg-composer-seam-below",
    );
  });

  it("keeps every custom font size next to a text color", () => {
    const sizes = [
      ...new Set(
        [...indexCss.matchAll(/--text-([a-z0-9-]+):/g)]
          .map((match) => match[1]!)
          .filter((name) => !name.endsWith("--line-height") && !TAILWIND_TEXT_SIZES.has(name)),
      ),
    ];
    expect(sizes.length).toBeGreaterThan(0);
    // A size missing from extendTailwindMerge in utils.ts is dropped here; add it to theme.text.
    expect(
      sizes.filter((size) => cn(`text-${size} text-muted-foreground`).split(" ").length !== 2),
    ).toEqual([]);
  });
});
