import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from "./locales";

const DROPPED_LOCALES = ["de", "es", "fr", "ja", "ko", "pt-BR", "ru", "sv"] as const;

describe("mobile bundled locales slimming", () => {
  it("exposes only en and zh at runtime", () => {
    expect(DEFAULT_LOCALE).toBe("en");
    expect(SUPPORTED_LOCALES).toEqual(["en", "zh"]);
  });

  it("requires only zh.json in I18nProvider and excludes unused plural polyfills", () => {
    const providerSource = NodeFS.readFileSync(
      NodePath.resolve(import.meta.dirname, "./I18nProvider.tsx"),
      "utf8",
    );
    const polyfillSource = NodeFS.readFileSync(
      NodePath.resolve(import.meta.dirname, "./intl-polyfills.ts"),
      "utf8",
    );
    expect(providerSource).toContain("./translations/zh.json");
    for (const locale of DROPPED_LOCALES) {
      expect(providerSource).not.toContain(`./translations/${locale}.json`);
    }
    expect(polyfillSource).toContain("@formatjs/intl-pluralrules/locale-data/en");
    expect(polyfillSource).toContain("@formatjs/intl-pluralrules/locale-data/zh");
    for (const locale of ["de", "es", "fr", "ja", "ko", "pt", "ru", "sv"]) {
      expect(polyfillSource).not.toContain(`@formatjs/intl-pluralrules/locale-data/${locale}`);
    }
  });

  it("blocks unused locale catalogs in metro.config.js while allowing zh.json", () => {
    const metroSource = NodeFS.readFileSync(
      NodePath.resolve(import.meta.dirname, "../../metro.config.js"),
      "utf8",
    );
    expect(metroSource).toContain("(?!zh\\\\.json$)");
  });
});
