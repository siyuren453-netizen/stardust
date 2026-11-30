import * as NodeOS from "node:os";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import {
  makeClaudeCapabilitiesCacheKey,
  makeClaudeContinuationGroupKey,
  makeClaudeEnvironment,
  mergeClaudeProcessEnvironment,
  normalizeClaudeCustomApiBaseUrl,
  resolveClaudeHomePath,
  usesClaudeCustomApi,
} from "./ClaudeHome.ts";

it.layer(NodeServices.layer)("ClaudeHome", (it) => {
  describe("Claude home resolution", () => {
    it.effect("resolves configured Claude HOME and stamps continuation/cache keys with it", () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const homePath = "~/.claude-work";
        const resolved = path.resolve(NodeOS.homedir(), ".claude-work");

        expect(yield* resolveClaudeHomePath({ homePath })).toBe(resolved);
        expect((yield* makeClaudeEnvironment({ homePath })).CLAUDE_CONFIG_DIR).toBe(resolved);
        expect(yield* makeClaudeContinuationGroupKey({ homePath })).toBe(`claude:home:${resolved}`);
        expect(yield* makeClaudeCapabilitiesCacheKey({ binaryPath: "claude", homePath })).toBe(
          `claude\0${resolved}\0`,
        );
      }),
    );

    it.effect("uses inherited CLAUDE_CONFIG_DIR when homePath is empty", () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const inherited = path.resolve("/tmp/claude-inherited");
        const environment = { CLAUDE_CONFIG_DIR: inherited };

        expect(yield* resolveClaudeHomePath({ homePath: "" }, environment)).toBe(inherited);
        expect(yield* makeClaudeContinuationGroupKey({ homePath: "" }, environment)).toBe(
          `claude:home:${inherited}`,
        );

        const explicit = path.resolve(NodeOS.homedir(), ".claude-work");
        expect(yield* resolveClaudeHomePath({ homePath: "~/.claude-work" }, environment)).toBe(
          explicit,
        );
      }),
    );

    it.effect("gives a symlinked Claude home the continuation key of its target", () =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fileSystem.realPath(yield* fileSystem.makeTempDirectoryScoped());
        const target = path.join(root, ".claude");
        const link = path.join(root, ".claude-second-account");
        yield* fileSystem.makeDirectory(target);
        yield* fileSystem.symlink(target, link);

        const direct = yield* makeClaudeContinuationGroupKey({ homePath: target });
        expect(yield* makeClaudeContinuationGroupKey({ homePath: link })).toBe(direct);
        expect(
          yield* makeClaudeContinuationGroupKey({ homePath: "" }, { CLAUDE_CONFIG_DIR: link }),
        ).toBe(direct);
        // The spawned process keeps the literal path, because Claude keys its login by that path.
        expect((yield* makeClaudeEnvironment({ homePath: link })).CLAUDE_CONFIG_DIR).toBe(link);
      }).pipe(Effect.scoped),
    );

    it.effect("separates capability probes by cwd", () =>
      Effect.gen(function* () {
        const config = { binaryPath: "claude", homePath: "" };
        const first = yield* makeClaudeCapabilitiesCacheKey(config, "/repo-a");
        const second = yield* makeClaudeCapabilitiesCacheKey(config, "/repo-b");
        expect(first).not.toBe(second);
      }),
    );
  });

  it.effect(
    "drops the launching Claude session and Electron's run-as-Node flag, and labels processes t3-code unless overridden",
    () =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const homePath = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-claude-home-" });
        const host = {
          CLAUDE_CODE_ENTRYPOINT: "claude-desktop",
          CLAUDECODE: "1",
          CLAUDE_CODE_SESSION_ID: "host-session",
          CLAUDE_CODE_MESSAGING_SOCKET: "/tmp/host-claude.sock",
          CLAUDE_EFFORT: "high",
          ELECTRON_RUN_AS_NODE: "1",
          KEEP: "1",
        };
        const instance = [
          { name: "CLAUDE_CODE_ENTRYPOINT", value: "instance", sensitive: false },
          { name: "CLAUDE_EFFORT", value: "low", sensitive: false },
        ];

        expect(yield* mergeClaudeProcessEnvironment({ homePath }, undefined, host)).toEqual({
          CLAUDE_CODE_ENTRYPOINT: "t3-code",
          KEEP: "1",
        });
        expect(yield* mergeClaudeProcessEnvironment({ homePath }, instance, host)).toEqual({
          CLAUDE_CODE_ENTRYPOINT: "instance",
          CLAUDE_EFFORT: "low",
          KEEP: "1",
        });

        yield* fileSystem.writeFileString(
          path.join(homePath, "settings.json"),
          JSON.stringify({ env: { CLAUDE_CODE_ENTRYPOINT: "custom" } }),
        );
        expect(
          (yield* mergeClaudeProcessEnvironment({ homePath }, instance, host))
            .CLAUDE_CODE_ENTRYPOINT,
        ).toBe("custom");
      }),
  );

  describe("Claude custom API", () => {
    it("normalizes custom API base URLs and rejects invalid ones", () => {
      expect(normalizeClaudeCustomApiBaseUrl("https://relay.example.com/v1/messages/")).toBe(
        "https://relay.example.com",
      );
      expect(normalizeClaudeCustomApiBaseUrl("  https://relay.example.com/proxy//v1/v1/  ")).toBe(
        "https://relay.example.com/proxy",
      );
      expect(normalizeClaudeCustomApiBaseUrl("http://127.0.0.1:4000/anthropic")).toBe(
        "http://127.0.0.1:4000/anthropic",
      );

      for (const invalid of [
        undefined,
        "",
        "   ",
        "ftp://relay.example.com",
        "https://user:pass@relay.example.com",
        "https://relay.example.com?token=1",
        "https://relay.example.com#section",
      ]) {
        expect(normalizeClaudeCustomApiBaseUrl(invalid)).toBe("");
      }

      expect(usesClaudeCustomApi({ customApiBaseUrl: "https://relay.example.com/v1" })).toBe(true);
      expect(usesClaudeCustomApi({ customApiBaseUrl: "https://user:pass@relay.example.com" })).toBe(
        false,
      );
      expect(usesClaudeCustomApi({})).toBe(false);
    });

    it.effect(
      "merges custom API credentials using auth-token vs api-key and strips inherited OAuth and ANTHROPIC_* env vars",
      () =>
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem;
          const homePath = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-claude-api-" });
          const host: NodeJS.ProcessEnv = {
            CLAUDE_CODE_OAUTH_TOKEN: "oauth-host",
            claude_code_oauth_token: "oauth-host-lower",
            ANTHROPIC_API_KEY: "host-api-key",
            anthropic_auth_token: "host-auth-token",
            ANTHROPIC_BASE_URL: "https://api.anthropic.com",
            KEEP: "yes",
          };

          const authTokenEnv = yield* mergeClaudeProcessEnvironment(
            {
              homePath,
              customApiBaseUrl: "https://relay.example.com/proxy/v1/messages",
              customApiKey: "sk-bearer-token",
              customApiAuthMode: "auth-token",
            },
            undefined,
            host,
          );
          expect(authTokenEnv).toEqual({
            KEEP: "yes",
            CLAUDE_CODE_ENTRYPOINT: "t3-code",
            CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
            ANTHROPIC_BASE_URL: "https://relay.example.com/proxy",
            ANTHROPIC_AUTH_TOKEN: "sk-bearer-token",
          });
          expect(authTokenEnv.ANTHROPIC_API_KEY).toBeUndefined();
          expect(authTokenEnv.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined();

          const apiKeyEnv = yield* mergeClaudeProcessEnvironment(
            {
              homePath,
              customApiBaseUrl: "https://relay.example.com/v1",
              customApiKey: "sk-direct-api-key",
              customApiAuthMode: "api-key",
            },
            undefined,
            host,
          );
          expect(apiKeyEnv).toEqual({
            KEEP: "yes",
            CLAUDE_CODE_ENTRYPOINT: "t3-code",
            CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
            ANTHROPIC_BASE_URL: "https://relay.example.com",
            ANTHROPIC_API_KEY: "sk-direct-api-key",
          });
          expect(apiKeyEnv.ANTHROPIC_AUTH_TOKEN).toBeUndefined();
          expect(apiKeyEnv.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined();
        }).pipe(Effect.scoped),
    );

    it.effect(
      "isolates continuation group keys by custom API endpoint for the same Claude home",
      () =>
        Effect.gen(function* () {
          const homePath = "~/.claude-shared";
          const nativeKey = yield* makeClaudeContinuationGroupKey({ homePath });
          const relayA = yield* makeClaudeContinuationGroupKey({
            homePath,
            customApiBaseUrl: "https://relay-a.example.com/v1/messages",
          });
          const relayASame = yield* makeClaudeContinuationGroupKey({
            homePath,
            customApiBaseUrl: "https://relay-a.example.com/",
          });
          const relayB = yield* makeClaudeContinuationGroupKey({
            homePath,
            customApiBaseUrl: "https://relay-b.example.com/v1",
          });

          expect(relayA).toBe(relayASame);
          expect(relayA).not.toBe(nativeKey);
          expect(relayB).not.toBe(nativeKey);
          expect(relayA).not.toBe(relayB);
        }),
    );
  });
});
