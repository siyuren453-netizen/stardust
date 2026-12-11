import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as PlatformError from "effect/PlatformError";
import * as Redacted from "effect/Redacted";
import * as TestClock from "effect/testing/TestClock";
import { HttpClient } from "effect/http";
import { ChildProcessSpawner } from "effect/process";

import {
  DEFAULT_SERVER_SETTINGS,
  SecretProviderId,
  SecretProviderKind,
  VcsProcessExitError,
  VcsProcessSpawnError,
} from "@t3tools/contracts";
import type * as SourceControlHost from "@t3tools/source-control-core/server/SourceControlHost";
import { applyServerSettingsPatch } from "@t3tools/shared/serverSettings";
import { SpawnExecutableResolution } from "@t3tools/shared/shell";
import * as TestSourceControlHost from "@t3tools/source-control-testing/TestSourceControlHost";
import * as GitHubAppSignIn from "./GitHubAppSignIn.ts";
import * as GitHubCredentials from "./GitHubCredentials.ts";
import * as GitHubRest from "./GitHubRest.ts";
import * as GitHubSourceControlProvider from "./GitHubSourceControlProvider.ts";

const TOKEN_VARIABLES = [
  "GH_TOKEN",
  "GITHUB_TOKEN",
  "GH_ENTERPRISE_TOKEN",
  "GITHUB_ENTERPRISE_TOKEN",
] as const;

const ENTERPRISE_TOKEN_VARIABLES = ["GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN"] as const;

const hostSettings = (
  hosts: Record<string, { readonly account?: string; readonly enabled?: boolean }>,
) =>
  Object.fromEntries(
    Object.entries(hosts).map(([host, choice]) => [host, { enabled: true, ...choice }]),
  );

function harness(
  hosts: Record<string, { readonly account?: string; readonly enabled?: boolean }> = {},
  signedOut: ReadonlyArray<string | undefined> = [],
  tokens: Record<string, string> = {},
  cliMissing?: () => boolean,
) {
  const calls: Array<ReadonlyArray<string>> = [];
  const run: SourceControlHost.SourceControlHost["Service"]["process"]["run"] = (input) =>
    Effect.gen(function* () {
      if (input.args[0] === "--version")
        return TestSourceControlHost.processOutput("gh version 2.81.0");
      if (input.args[1] === "status") {
        const host = "github.com";
        const accounts = signedOut.includes(undefined)
          ? []
          : [{ host, login: "octocat", state: "success", active: true }];
        return TestSourceControlHost.processOutput(JSON.stringify({ hosts: { [host]: accounts } }));
      }
      calls.push(input.args);
      if (cliMissing?.()) {
        return yield* new VcsProcessSpawnError({
          operation: input.operation,
          command: input.command,
          cwd: input.cwd,
          cause: PlatformError.systemError({
            _tag: "NotFound",
            module: "ChildProcess",
            method: "spawn",
            pathOrDescriptor: input.command,
          }),
        });
      }
      const user = input.args.includes("--user")
        ? input.args[input.args.indexOf("--user") + 1]
        : undefined;
      if (signedOut.includes(user)) {
        return yield* VcsProcessExitError.fromProcessExit(
          {
            operation: input.operation,
            command: input.command,
            cwd: input.cwd,
            argumentCount: input.args.length,
          },
          {
            exitCode: ChildProcessSpawner.ExitCode(1),
            stderr: "no oauth token",
            stderrTruncated: false,
          },
          "command-failed",
        );
      }
      // gh hands the enterprise variables to every host but github.com.
      const fromEnterpriseEnv = input.args.includes("github.com")
        ? undefined
        : ENTERPRISE_TOKEN_VARIABLES.map(
            (name) =>
              (input.env !== undefined && name in input.env ? input.env : process.env)[name],
          ).find(Boolean);
      if (fromEnterpriseEnv !== undefined) {
        return {
          exitCode: ChildProcessSpawner.ExitCode(0),
          stdout: `${fromEnterpriseEnv}\n`,
          stderr: "",
          stdoutTruncated: false,
          stderrTruncated: false,
        };
      }
      return {
        exitCode: ChildProcessSpawner.ExitCode(0),
        stdout: input.args.includes("--user") ? `token-for-${user}\n` : "active-token\n",
        stderr: "",
        stdoutTruncated: false,
        stderrTruncated: false,
      };
    });
  const layer = GitHubCredentials.layer.pipe(
    Layer.provideMerge(
      TestSourceControlHost.layer({
        settings: applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
          sourceControlHosts: { github: { hosts: hostSettings(hosts), tokens } },
        }),
        process: { run },
      }),
    ),
    Layer.provide(NodeCrypto.layer),
    Layer.provideMerge(FileSystem.layerNoop({})),
    Layer.provide(
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) => Effect.die(`Unexpected request to ${request.url}`)),
      ),
    ),
  );
  return { layer, calls };
}

describe("GitHubCredentials", () => {
  beforeEach(() => {
    for (const name of TOKEN_VARIABLES) vi.stubEnv(name, "");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.effect("lets an environment token win over a pinned account, as gh does", () => {
    vi.stubEnv("GH_TOKEN", "from-env");
    const { layer, calls } = harness({ "github.com": { account: "work" } });
    return Effect.gen(function* () {
      const credentials = yield* GitHubCredentials.GitHubCredentials;
      const credential = yield* credentials.get("github.com");
      expect(Redacted.value(credential.token)).toBe("from-env");
      expect(credential.source).toBe("env");
      expect(calls).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("picks up a changed account on the next request without a restart", () => {
    const { layer, calls } = harness();
    return Effect.gen(function* () {
      const credentials = yield* GitHubCredentials.GitHubCredentials;
      const settings = yield* TestSourceControlHost.TestSourceControlHostSettings;
      expect(Redacted.value((yield* credentials.get("github.com")).token)).toBe("active-token");

      yield* settings.update({
        sourceControlHosts: {
          github: { hosts: { "github.com": { account: "work", enabled: true } } },
        },
      });
      expect(Redacted.value((yield* credentials.get("github.com")).token)).toBe("token-for-work");

      yield* settings.update({
        sourceControlHosts: { github: { hosts: { "github.com": { enabled: false } } } },
      });
      expect((yield* Effect.flip(credentials.get("github.com")))._tag).toBe(
        "GitHubHostDisabledError",
      );

      yield* settings.update({ sourceControlHosts: { github: { hosts: {} } } });
      expect(Redacted.value((yield* credentials.get("github.com")).token)).toBe("active-token");
      expect(calls).toHaveLength(2);
    }).pipe(Effect.provide(layer));
  });

  it.effect("falls back to the active login when the pinned one is no longer signed in", () => {
    const { layer, calls } = harness({ "github.com": { account: "gone" } }, ["gone"]);
    return Effect.gen(function* () {
      const credentials = yield* GitHubCredentials.GitHubCredentials;
      expect(Redacted.value((yield* credentials.get("github.com")).token)).toBe("active-token");
      expect(calls).toEqual([
        ["auth", "token", "--hostname", "github.com", "--user", "gone"],
        ["auth", "token", "--hostname", "github.com"],
      ]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("caches a signed-out gh result until it expires or CLI sign-in is detected", () => {
    const signedOut = [undefined];
    const { layer, calls } = harness({}, signedOut);
    return Effect.gen(function* () {
      const credentials = yield* GitHubCredentials.GitHubCredentials;
      const get = credentials.get("github.com");
      expect((yield* Effect.flip(get))._tag).toBe("GitHubNotSignedInError");
      yield* TestClock.adjust("48 seconds");
      expect((yield* Effect.flip(get))._tag).toBe("GitHubNotSignedInError");
      expect(calls).toEqual([["auth", "token", "--hostname", "github.com"]]);

      yield* TestClock.adjust("252 seconds");
      expect((yield* Effect.flip(get))._tag).toBe("GitHubNotSignedInError");
      expect(calls).toHaveLength(2);

      signedOut.pop();
      expect((yield* Effect.flip(get))._tag).toBe("GitHubNotSignedInError");
      const discovery = yield* GitHubSourceControlProvider.makeDiscovery.pipe(
        Effect.provide(
          Layer.mergeAll(
            Layer.mock(GitHubRest.GitHubRest)({}),
            Layer.mock(GitHubAppSignIn.GitHubAppSignIn)({ enabled: false }),
          ),
        ),
      );
      expect((yield* discovery.probe("/repo")).auth.status).toBe("authenticated");
      expect(Redacted.value((yield* get).token)).toBe("active-token");
      yield* discovery.probe("/repo");
      expect(Redacted.value((yield* get).token)).toBe("active-token");
      expect(calls).toHaveLength(3);
    }).pipe(
      Effect.provide(layer),
      Effect.provideService(SpawnExecutableResolution, async (command) => command),
    );
  });

  it.effect("uses a token saved in Settings before GH_TOKEN and gh", () => {
    vi.stubEnv("GH_TOKEN", "env-token");
    const { layer, calls } = harness({}, [], { "github.com": "saved-token" });
    return Effect.gen(function* () {
      const credentials = yield* GitHubCredentials.GitHubCredentials;
      const settings = yield* TestSourceControlHost.TestSourceControlHostSettings;
      const credential = yield* credentials.get("github.com");
      expect(Redacted.value(credential.token)).toBe("saved-token");
      expect(credential.source).toBe("settings");

      // A reference left in place by getWithSecrets is one its secret provider could not read.
      yield* settings.update({
        secretProviders: {
          [SecretProviderId.make("vault")]: {
            kind: SecretProviderKind.make("one_password"),
            label: "Work vault",
            config: {},
          },
        },
        sourceControlHosts: {
          github: {
            tokens: {
              "github.com": { provider: SecretProviderId.make("vault"), reference: "gh#token" },
            },
          },
        },
      });
      const error = yield* Effect.flip(credentials.get("github.com"));
      expect(error._tag).toBe("SettingsSecretUnresolvedError");
      expect(error.message).toContain('"Work vault"');
      expect(calls).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("keeps a host turned off even with a token saved in Settings", () => {
    const { layer } = harness({ "github.com": { enabled: false } }, [], {
      "github.com": "saved-token",
    });
    return Effect.gen(function* () {
      const credentials = yield* GitHubCredentials.GitHubCredentials;
      expect((yield* Effect.flip(credentials.get("github.com")))._tag).toBe(
        "GitHubHostDisabledError",
      );
    }).pipe(Effect.provide(layer));
  });

  it.effect.each(ENTERPRISE_TOKEN_VARIABLES)(
    "keeps %s away from a host other than GH_HOST",
    (name) => {
      vi.stubEnv("GH_HOST", "ghe.corp.example");
      vi.stubEnv(name, "enterprise-secret");
      const { layer } = harness();
      return Effect.gen(function* () {
        const credentials = yield* GitHubCredentials.GitHubCredentials;
        const other = yield* credentials.get("git.other.example");
        expect(Redacted.value(other.token)).toBe("active-token");
        const own = yield* credentials.get("ghe.corp.example");
        expect(Redacted.value(own.token)).toBe("enterprise-secret");
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect(
    "caches missing gh per host and recovers on environment change or manual refresh",
    () => {
      let missing = true;
      const { layer, calls } = harness({}, [], {}, () => missing);
      return Effect.gen(function* () {
        const credentials = yield* GitHubCredentials.GitHubCredentials;
        const get = credentials.get("github.com");
        expect((yield* Effect.flip(get))._tag).toBe("GitHubCliMissingError");
        yield* TestClock.adjust("4 minutes");
        expect((yield* Effect.flip(get))._tag).toBe("GitHubCliMissingError");
        expect(calls).toHaveLength(1);
        expect((yield* Effect.flip(credentials.get("enterprise.test")))._tag).toBe(
          "GitHubCliMissingError",
        );
        expect(calls).toHaveLength(2);

        vi.stubEnv("GH_TOKEN", "runtime-token");
        expect(Redacted.value((yield* get).token)).toBe("runtime-token");
        expect(calls).toHaveLength(2);
        vi.stubEnv("GH_TOKEN", "");

        missing = false;
        yield* credentials.invalidate("github.com", { onlyIfMissing: true });
        expect((yield* get).source).toBe("gh");
        expect((yield* Effect.flip(credentials.get("enterprise.test")))._tag).toBe(
          "GitHubCliMissingError",
        );
        expect(calls).toHaveLength(3);
        yield* TestClock.adjust("5 minutes");
        expect((yield* credentials.get("enterprise.test")).source).toBe("gh");
        expect(calls).toHaveLength(4);
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect("never hands a token to a host that is not a plain hostname", () => {
    vi.stubEnv("GH_TOKEN", "env-token");
    const { layer, calls } = harness();
    return Effect.gen(function* () {
      const credentials = yield* GitHubCredentials.GitHubCredentials;
      for (const host of ["evil.com#.ghe.com", "evil.com/.ghe.com", "user@x.ghe.com"]) {
        expect(GitHubCredentials.environmentToken(host, { GH_TOKEN: "env-token" })).toBeNull();
        expect((yield* Effect.flip(credentials.get(host)))._tag).toBe("GitHubNotSignedInError");
      }
      expect(calls).toEqual([]);
    }).pipe(Effect.provide(layer));
  });
});
