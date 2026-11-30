import { SecretProviderId, type CodexSettings } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  applyCodexCustomApiRuntime,
  normalizeCodexCustomApiBaseUrl,
  usesCodexCustomApi,
} from "./CodexCustomApi.ts";

function makeCodexConfig(overrides: Partial<CodexSettings> = {}): CodexSettings {
  return {
    enabled: true,
    binaryPath: "codex",
    homePath: "",
    shadowHomePath: "",
    launchArgs: "",
    customApiBaseUrl: "",
    customApiKey: "",
    customApiWireApi: "responses",
    customModels: [],
    ...overrides,
  };
}

describe("CodexCustomApi", () => {
  describe("normalizeCodexCustomApiBaseUrl", () => {
    it("normalizes valid HTTP(S) base URLs, defaults empty path to /v1, and strips endpoint suffixes", () => {
      expect(normalizeCodexCustomApiBaseUrl("https://api.example.com")).toBe(
        "https://api.example.com/v1",
      );
      expect(normalizeCodexCustomApiBaseUrl("  https://api.example.com/  ")).toBe(
        "https://api.example.com/v1",
      );
      expect(normalizeCodexCustomApiBaseUrl("https://relay.example.com/v1/responses/")).toBe(
        "https://relay.example.com/v1",
      );
      expect(normalizeCodexCustomApiBaseUrl("https://relay.example.com/v1/chat/completions")).toBe(
        "https://relay.example.com/v1",
      );
      expect(normalizeCodexCustomApiBaseUrl("http://127.0.0.1:8080/openai/models/")).toBe(
        "http://127.0.0.1:8080/openai",
      );
    });

    it("rejects non-HTTP(S) URLs and URLs containing credentials, query strings, or fragments", () => {
      for (const invalid of [
        "",
        "   ",
        "ftp://relay.example.com/v1",
        "file:///etc/passwd",
        "https://user:pass@relay.example.com/v1",
        "https://user@relay.example.com/v1",
        "https://relay.example.com/v1?api_key=secret",
        "https://relay.example.com/v1#frag",
        "https://",
      ]) {
        expect(() => normalizeCodexCustomApiBaseUrl(invalid), invalid).toThrow(
          /without credentials, query, or fragment/i,
        );
      }
    });
  });

  describe("usesCodexCustomApi", () => {
    it("is true only when setupMode is not managed and customApiBaseUrl is non-empty", () => {
      expect(usesCodexCustomApi(makeCodexConfig())).toBe(false);
      expect(usesCodexCustomApi(makeCodexConfig({ customApiBaseUrl: "   " }))).toBe(false);
      expect(
        usesCodexCustomApi(
          makeCodexConfig({
            setupMode: "managed",
            customApiBaseUrl: "https://relay.example.com/v1",
          }),
        ),
      ).toBe(false);
      expect(
        usesCodexCustomApi(
          makeCodexConfig({
            setupMode: "existing",
            customApiBaseUrl: "https://relay.example.com/v1",
          }),
        ),
      ).toBe(true);
      expect(
        usesCodexCustomApi(
          makeCodexConfig({
            customApiBaseUrl: "https://relay.example.com/v1",
          }),
        ),
      ).toBe(true);
    });
  });

  describe("applyCodexCustomApiRuntime", () => {
    it("leaves launchArgs and environment untouched when custom API is inactive", () => {
      const hostEnv: NodeJS.ProcessEnv = {
        OPENAI_API_KEY: "host-key",
        OPENAI_BASE_URL: "https://api.openai.com/v1",
        KEEP_VAR: "1",
      };
      const result = applyCodexCustomApiRuntime(makeCodexConfig(), "--profile work", hostEnv);
      expect(result.launchArgs).toBe("--profile work");
      expect(result.environment).toBe(hostEnv);
    });

    it("strips inherited OPENAI_* variables case-insensitively, injects T3_CODEX_CUSTOM_API_KEY, and appends -c overrides", () => {
      const hostEnv: NodeJS.ProcessEnv = {
        OPENAI_API_KEY: "host-key-upper",
        openai_api_key: "host-key-lower",
        OpenAI_Base_Url: "https://api.openai.com/v1",
        t3_codex_custom_api_key: "stale-key",
        PATH: "/usr/bin",
      };
      const result = applyCodexCustomApiRuntime(
        makeCodexConfig({
          setupMode: "existing",
          customApiBaseUrl: "https://relay.example.com/proxy/chat/completions/",
          customApiKey: "sk-custom-codex",
          customApiWireApi: "chat",
        }),
        "--search",
        hostEnv,
      );

      expect(result.environment).toEqual({
        PATH: "/usr/bin",
        T3_CODEX_CUSTOM_API_KEY: "sk-custom-codex",
      });
      // Original host env object is not mutated.
      expect(hostEnv.OPENAI_API_KEY).toBe("host-key-upper");

      expect(result.launchArgs).toContain("--search ");
      expect(result.launchArgs).toContain('-c "model_provider=\\"t3_custom_api\\""');
      expect(result.launchArgs).toContain('base_url=\\"https://relay.example.com/proxy\\"');
      expect(result.launchArgs).toContain(
        'model_catalog_url=\\"https://relay.example.com/proxy/models\\"',
      );
      expect(result.launchArgs).toContain('wire_api=\\"chat\\"');
      expect(result.launchArgs).toContain('env_key=\\"T3_CODEX_CUSTOM_API_KEY\\"');
      expect(result.launchArgs).toContain("requires_openai_auth=false");
      expect(result.launchArgs).toContain("supports_websockets=false");
      expect(result.launchArgs).toContain('-c "features.api_key_model_discovery=true"');
    });

    it("omits T3_CODEX_CUSTOM_API_KEY when customApiKey is blank and throws on unresolved SecretReference", () => {
      const blankKey = applyCodexCustomApiRuntime(
        makeCodexConfig({
          customApiBaseUrl: "http://127.0.0.1:11434/v1",
          customApiKey: "   ",
        }),
        "",
        { OPENAI_API_KEY: "leaked", KEEP: "ok" },
      );
      expect(blankKey.environment).toEqual({ KEEP: "ok" });
      expect(blankKey.launchArgs.startsWith("-c ")).toBe(true);

      expect(() =>
        applyCodexCustomApiRuntime(
          makeCodexConfig({
            customApiBaseUrl: "https://relay.example.com/v1",
            customApiKey: {
              provider: SecretProviderId.make("vault"),
              reference: "op://team/codex/key",
            },
          }),
          "",
          {},
        ),
      ).toThrow(/not resolved/i);
    });

    it("rejects customApiBaseUrl containing credentials or query string", () => {
      expect(() =>
        applyCodexCustomApiRuntime(
          makeCodexConfig({
            customApiBaseUrl: "https://user:pass@relay.example.com/v1",
            customApiKey: "sk-test",
          }),
          "",
          {},
        ),
      ).toThrow(/without credentials, query, or fragment/i);

      expect(() =>
        applyCodexCustomApiRuntime(
          makeCodexConfig({
            customApiBaseUrl: "https://relay.example.com/v1?foo=bar",
            customApiKey: "sk-test",
          }),
          "",
          {},
        ),
      ).toThrow(/without credentials, query, or fragment/i);
    });
  });
});
