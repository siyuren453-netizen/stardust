import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as TestClock from "effect/testing/TestClock";
import { CodexSettings, type ServerProviderModel } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { SpawnExecutableResolution } from "@t3tools/shared/shell";

import * as CodexErrors from "effect-codex-app-server/errors";
import {
  applyConfiguredCodexServiceTier,
  applyPreferredCodexDefaultModel,
  checkCodexProviderStatus,
  CODEX_SIGN_IN_EXPIRED_MESSAGE,
  codexCustomEndpoint,
  codexRoutesSpendNativeQuota,
  isCodexAuthInvalidationError,
  makeCodexSkillsProbe,
  mapCodexModelCapabilities,
  resolvePlanDefaultCodexServiceTier,
  type CodexAppServerProviderSnapshot,
} from "./CodexProvider.ts";
import { codexHomeLaunchArgs, parseCodexAuthPlanType } from "./Drivers/CodexHomeLayout.ts";

const decodeCodexSettings = Schema.decodeSync(CodexSettings);

function makeFakeCodexAppServers(
  reply?: (method: string) => { readonly result: unknown } | { readonly error: unknown },
) {
  const helpers: Array<{
    readonly codexHome: unknown;
    readonly crash: Effect.Effect<void>;
    readonly requests: Array<unknown>;
    closed: boolean;
  }> = [];
  const spawner = ChildProcessSpawner.make((command) =>
    Effect.gen(function* () {
      const output = yield* Queue.unbounded<Uint8Array, Cause.Done>();
      const exited = yield* Deferred.make<ChildProcessSpawner.ExitCode>();
      const crash = Deferred.succeed(exited, ChildProcessSpawner.ExitCode(1)).pipe(
        Effect.andThen(Queue.end(output)),
        Effect.asVoid,
      );
      if (command._tag === "StandardCommand" && command.args.includes("--version")) {
        yield* crash;
      }
      const helper = {
        codexHome: command._tag === "StandardCommand" ? command.options.env?.CODEX_HOME : undefined,
        crash,
        requests: [] as Array<unknown>,
        closed: false,
      };
      helpers.push(helper);
      yield* Effect.addFinalizer(() => Effect.sync(() => (helper.closed = true)));
      const respond = (id: unknown, result: unknown) =>
        Queue.offer(output, new TextEncoder().encode(`${JSON.stringify({ id, result })}\n`));
      return ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(900_000_000 + helpers.length),
        exitCode: Deferred.await(exited),
        isRunning: Effect.map(Deferred.isDone(exited), (done) => !done),
        kill: () => crash,
        unref: Effect.succeed(Effect.void),
        stdin: Sink.forEach((chunk: string | Uint8Array) =>
          Effect.forEach(
            (typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk))
              .split("\n")
              .filter(Boolean),
            (line) => {
              const frame = JSON.parse(line) as {
                readonly id?: number;
                readonly method: string;
                readonly params?: { readonly cwds: ReadonlyArray<string> };
              };
              if (frame.id === undefined) return Effect.void;
              if (frame.method === "initialize") {
                return respond(frame.id, {
                  codexHome: "/codex-home",
                  platformFamily: "unix",
                  platformOs: "linux",
                  userAgent: "codex/0.0.0",
                });
              }
              if (reply) {
                return Queue.offer(
                  output,
                  new TextEncoder().encode(
                    JSON.stringify({ id: frame.id, ...reply(frame.method) }) + "\n",
                  ),
                );
              }
              if (frame.method === "account/read") {
                return respond(frame.id, { account: null, requiresOpenaiAuth: true });
              }
              helper.requests.push(frame.params);
              return respond(frame.id, {
                data: (frame.params?.cwds ?? []).map((cwd) => ({
                  cwd,
                  errors: [],
                  skills: [
                    {
                      name: `skill-in-${cwd}`,
                      path: `${cwd}/SKILL.md`,
                      enabled: true,
                      description: "",
                      scope: "repo",
                    },
                  ],
                })),
              });
            },
            { discard: true },
          ),
        ),
        stdout: Stream.fromQueue(output),
        stderr: Stream.empty,
        all: Stream.empty,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
      });
    }),
  );
  return { helpers, spawner };
}

it.effect("keeps the guarded Magpie catalog independent from a revoked local plugin login", () =>
  Effect.gen(function* () {
    const magpie = "http://127.0.0.1:3425/backend-api/codex";
    const run = (route: string, binaryPath: string, catalog: boolean) => {
      const methods: string[] = [];
      const { spawner } = makeFakeCodexAppServers((method) => {
        methods.push(method);
        if (method === "config/read") {
          return { result: { config: { openai_base_url: route }, origins: {} } };
        }
        if (method === "model/list" && catalog) {
          return {
            result: {
              data: [
                {
                  id: "gpt-test",
                  model: "gpt-test",
                  displayName: "Test",
                  description: "Test",
                  hidden: false,
                  isDefault: true,
                  defaultReasoningEffort: "high",
                  supportedReasoningEfforts: ["high", "persistent"].map((reasoningEffort) => ({
                    reasoningEffort,
                    description: reasoningEffort,
                  })),
                },
              ],
            },
          };
        }
        return {
          error: { code: -32603, message: "Your refresh token was revoked. Sign in again." },
        };
      });
      return checkCodexProviderStatus(decodeCodexSettings({ binaryPath }), undefined, {}).pipe(
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        Effect.map((provider) => ({ provider, methods })),
      );
    };
    const guarded = "/bin/codex-guarded";
    const { provider, methods } = yield* run(magpie, guarded, true);
    assert.strictEqual(provider.status, "warning");
    assert.strictEqual(provider.auth.status, "unknown");
    assert.strictEqual(provider.auth.endpoint, "http://127.0.0.1:3425");
    assert.match(provider.message ?? "", /sign-in/i);
    assert.isFalse(methods.includes("account/rateLimits/read"));
    const level = provider.models[0]?.capabilities?.optionDescriptors?.find(
      ({ id }) => id === "reasoningEffort",
    );
    assert.deepStrictEqual(level?.type === "select" && level.options.map((o) => o.id), [
      "high",
      "persistent",
    ]);
    for (const checked of [
      yield* run("https://chatgpt.com/backend-api/codex", guarded, true),
      yield* run(magpie, "codex", true),
      yield* run(magpie, guarded, false),
    ]) {
      assert.strictEqual(checked.provider.auth.status, "unauthenticated");
      assert.deepStrictEqual(checked.provider.models, []);
    }
  }).pipe(
    Effect.provideService(HostProcess.Platform, "win32"),
    Effect.provideService(SpawnExecutableResolution, async (command) => command),
    Effect.provide(NodeServices.layer),
  ),
);

it.effect("closes the Windows Codex status probe without spawning pgrep", () =>
  Effect.gen(function* () {
    const { spawner } = makeFakeCodexAppServers();
    const closed = yield* Deferred.make<void>();
    let pgrepSpawned = false;
    const observedSpawner = ChildProcessSpawner.make((command) =>
      Effect.gen(function* () {
        if (command._tag === "StandardCommand" && command.command === "pgrep") {
          pgrepSpawned = true;
          return yield* PlatformError.systemError({
            _tag: "NotFound",
            module: "ChildProcess",
            method: "spawn",
          });
        }
        yield* Effect.addFinalizer(() => Deferred.succeed(closed, undefined));
        return yield* spawner.spawn(command);
      }),
    );
    const provider = yield* checkCodexProviderStatus(decodeCodexSettings({}), undefined, {}).pipe(
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, observedSpawner),
    );
    assert.strictEqual(provider.auth.status, "unauthenticated");
    yield* Deferred.await(closed);
    assert.isFalse(pgrepSpawned);
  }).pipe(
    Effect.provideService(HostProcess.Platform, "win32"),
    Effect.provideService(SpawnExecutableResolution, async (command) => command),
    Effect.provide(NodeServices.layer),
  ),
);

it.effect("reuses one Codex skills helper per launch until it idles out", () =>
  Effect.gen(function* () {
    const { helpers, spawner } = makeFakeCodexAppServers();
    const providerScope = yield* Scope.make();
    const probe = yield* makeCodexSkillsProbe().pipe(
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Scope.provide(providerScope),
    );
    const read = (cwd: string, homePath = "/home-a") =>
      probe({ binaryPath: "codex", homePath, cwd, environment: {} }).pipe(
        Effect.map((skills) => skills.map((skill) => skill.name)),
      );

    assert.deepStrictEqual(yield* read("/alpha"), ["skill-in-/alpha"]);
    assert.deepStrictEqual(yield* read("/beta"), ["skill-in-/beta"]);
    assert.strictEqual(helpers.length, 1);
    assert.deepStrictEqual(helpers[0]!.requests, [
      { cwds: ["/alpha"], forceReload: true },
      { cwds: ["/beta"], forceReload: true },
    ]);

    // Another home is another launch identity; the previous helper retires at once.
    assert.deepStrictEqual(yield* read("/alpha", "/home-b"), ["skill-in-/alpha"]);
    assert.strictEqual(helpers.length, 2);
    assert.strictEqual(helpers[0]!.closed, true);
    assert.strictEqual(helpers[1]!.codexHome, "/home-b");

    // A helper that exits is replaced within the same read.
    yield* helpers[1]!.crash;
    assert.deepStrictEqual(yield* read("/beta", "/home-b"), ["skill-in-/beta"]);
    assert.strictEqual(helpers.length, 3);

    yield* TestClock.adjust("29 seconds");
    assert.strictEqual(helpers[2]!.closed, false);
    yield* TestClock.adjust("1 second");
    assert.strictEqual(helpers[2]!.closed, true);
    assert.deepStrictEqual(yield* read("/alpha", "/home-b"), ["skill-in-/alpha"]);
    assert.strictEqual(helpers.length, 4);

    yield* Scope.close(providerScope, Exit.void);
    assert.strictEqual(helpers[3]!.closed, true);
  }).pipe(Effect.provideService(HostProcess.Platform, "linux")),
);

it("maps current Codex model capability fields", () => {
  const capabilities = mapCodexModelCapabilities({
    additionalSpeedTiers: [],
    defaultReasoningEffort: "super-high",
    description: "Test model",
    displayName: "GPT Test",
    hidden: false,
    id: "gpt-test",
    isDefault: true,
    model: "gpt-test",
    availableAccessPrograms: { cyber: ["standard", "daybreakBlue"] },
    defaultServiceTier: "flex",
    serviceTiers: [
      {
        id: "priority",
        name: "Fast",
        description: "Lower latency responses.",
      },
      {
        id: "flex",
        name: "Flex",
        description: "Lower-cost asynchronous routing.",
      },
    ],
    supportedReasoningEfforts: [
      {
        description: "Maximum reasoning",
        reasoningEffort: "super-high",
      },
    ],
  });

  assert.deepStrictEqual(capabilities.optionDescriptors, [
    {
      id: "reasoningEffort",
      label: "Reasoning",
      type: "select",
      options: [{ id: "super-high", label: "super-high", isDefault: true }],
      currentValue: "super-high",
    },
    {
      id: "serviceTier",
      label: "Service Tier",
      type: "select",
      options: [
        { id: "default", label: "Standard" },
        {
          id: "priority",
          label: "Fast",
          description: "Lower latency responses.",
        },
        {
          id: "flex",
          label: "Flex",
          description: "Lower-cost asynchronous routing.",
          isDefault: true,
        },
      ],
      currentValue: "flex",
    },
    {
      id: "cyberAccessProgram",
      label: "Cyber Access",
      type: "select",
      options: [
        { id: "standard", label: "Standard", isDefault: true },
        { id: "daybreakBlue", label: "Daybreak Blue" },
      ],
      currentValue: "standard",
    },
  ]);
});

it("uses standard routing when the catalog has no default service tier", () => {
  const capabilities = mapCodexModelCapabilities({
    additionalSpeedTiers: ["fast"],
    defaultReasoningEffort: "medium",
    defaultServiceTier: null,
    description: "Test model",
    displayName: "GPT Test",
    hidden: false,
    id: "gpt-test",
    isDefault: true,
    model: "gpt-test",
    serviceTiers: [
      {
        id: "priority",
        name: "Fast",
        description: "1.5x speed, increased usage",
      },
      {
        id: "ultrafast",
        name: "Ultrafast",
        description: "The fastest available responses for latency-sensitive work.",
      },
    ],
    supportedReasoningEfforts: [],
  });

  assert.deepStrictEqual(capabilities.optionDescriptors, [
    {
      id: "serviceTier",
      label: "Service Tier",
      type: "select",
      options: [
        { id: "default", label: "Standard", isDefault: true },
        {
          id: "priority",
          label: "Fast",
          description: "1.5x speed, increased usage",
        },
        {
          id: "ultrafast",
          label: "Ultrafast",
          description: "Even faster, more expensive",
        },
      ],
      currentValue: "default",
    },
  ]);
});

it("marks the most preferred available model as default", () => {
  const models = applyPreferredCodexDefaultModel([
    { slug: "gpt-5.6-terra", name: "GPT-5.6-Terra", isCustom: false, capabilities: null },
    { slug: "gpt-5.4", name: "GPT-5.4", isCustom: false, isDefault: true, capabilities: null },
  ]);

  assert.deepStrictEqual(
    models.map((model) => ({ slug: model.slug, isDefault: model.isDefault })),
    [
      { slug: "gpt-5.6-terra", isDefault: true },
      { slug: "gpt-5.4", isDefault: undefined },
    ],
  );
});

it("ranks qualified Codex models while preserving their wire ids", () => {
  const models = applyPreferredCodexDefaultModel([
    {
      slug: "openai.gpt-5.6-luna",
      name: "Luna",
      isCustom: false,
      isDefault: true,
      capabilities: null,
    },
    { slug: "openai.gpt-5.6-sol", name: "Sol", isCustom: false, capabilities: null },
  ]);
  assert.deepStrictEqual(
    models.filter((model) => model.isDefault).map((model) => model.slug),
    ["openai.gpt-5.6-sol"],
  );
});

it("ignores custom models that shadow a preferred slug", () => {
  const models = applyPreferredCodexDefaultModel([
    { slug: "gpt-5.6-sol", name: "gpt-5.6-sol", isCustom: true, capabilities: null },
    { slug: "gpt-5.4", name: "GPT-5.4", isCustom: false, isDefault: true, capabilities: null },
  ]);

  assert.deepStrictEqual(models.find((model) => model.isDefault)?.slug, "gpt-5.4");
});

it("reports native quota only for an OpenAI login on a native route", () => {
  const chatgpt = { type: "chatgpt", email: "a@example.com", planType: "pro" } as const;
  const hub = {
    model_provider: "hub",
    model_providers: { hub: { base_url: "https://hub.example.com/v1" } },
  };
  const cases = [
    ["default route", chatgpt, true, {}, true],
    ["openai base url", chatgpt, true, { openai_base_url: "https://chatgpt.com/x" }, true],
    ["openai proxy url", chatgpt, true, { openai_base_url: "https://proxy.example.com" }, false],
    ["custom provider", chatgpt, true, hub, false],
    ["unknown provider id", chatgpt, true, { model_provider: "missing" }, false],
    ["unreadable config", chatgpt, true, null, false],
    ["login not required", chatgpt, false, {}, false],
    ["api key", { type: "apiKey" }, true, {}, false],
  ] as const;
  for (const [name, account, requiresOpenaiAuth, config, expected] of cases) {
    assert.strictEqual(
      codexRoutesSpendNativeQuota({ account, requiresOpenaiAuth }, config),
      expected,
      name,
    );
  }
  // The custom endpoint is what a usage-limit hub is matched against.
  assert.strictEqual(codexCustomEndpoint(hub), "https://hub.example.com");
  assert.strictEqual(
    codexCustomEndpoint({ openai_base_url: "http://127.0.0.1:8317/v1" }),
    "http://127.0.0.1:8317",
  );
  assert.strictEqual(codexCustomEndpoint({ openai_base_url: "https://chatgpt.com/x" }), undefined);
  assert.strictEqual(codexCustomEndpoint({}), undefined);
});

it("resolves default service tier by ChatGPT plan type", () => {
  for (const businessPlan of [
    "team",
    "business",
    "self_serve_business_usage_based",
    "self_serve_business_prolite",
  ]) {
    assert.strictEqual(
      resolvePlanDefaultCodexServiceTier({
        planType: businessPlan,
        configuredServiceTier: undefined,
      }),
      "priority",
      `${businessPlan} without config`,
    );
    assert.strictEqual(
      resolvePlanDefaultCodexServiceTier({
        planType: businessPlan,
        configuredServiceTier: "default",
      }),
      "priority",
      `${businessPlan} overrides default`,
    );
  }

  assert.strictEqual(
    resolvePlanDefaultCodexServiceTier({ planType: "plus", configuredServiceTier: "priority" }),
    "default",
  );
  assert.strictEqual(
    resolvePlanDefaultCodexServiceTier({ planType: "plus", configuredServiceTier: "fast" }),
    "default",
  );
  assert.strictEqual(
    resolvePlanDefaultCodexServiceTier({ planType: "plus", configuredServiceTier: undefined }),
    "default",
  );

  for (const passthroughPlan of ["pro", "enterprise", "free", "unknown", undefined, null]) {
    assert.strictEqual(
      resolvePlanDefaultCodexServiceTier({
        planType: passthroughPlan,
        configuredServiceTier: "priority",
      }),
      "priority",
    );
    assert.strictEqual(
      resolvePlanDefaultCodexServiceTier({
        planType: passthroughPlan,
        configuredServiceTier: undefined,
      }),
      undefined,
    );
  }
});

it("matches priority/fast aliases and resets catalog defaults when applying service tiers", () => {
  const modernModel = {
    slug: "gpt-6.2-sol",
    name: "GPT-6.2-Sol",
    isCustom: false,
    capabilities: mapCodexModelCapabilities({
      additionalSpeedTiers: ["fast"],
      defaultReasoningEffort: "medium",
      defaultServiceTier: "priority",
      description: "Modern model",
      displayName: "GPT-6.2-Sol",
      hidden: false,
      id: "gpt-6.2-sol",
      isDefault: true,
      model: "gpt-6.2-sol",
      serviceTiers: [{ id: "priority", name: "Fast", description: "2x speed" }],
      supportedReasoningEfforts: [],
    }),
  };
  const legacyModel = {
    slug: "gpt-5.4",
    name: "GPT-5.4",
    isCustom: false,
    capabilities: mapCodexModelCapabilities({
      additionalSpeedTiers: ["fast"],
      defaultReasoningEffort: "medium",
      defaultServiceTier: null,
      description: "Legacy model",
      displayName: "GPT-5.4",
      hidden: false,
      id: "gpt-5.4",
      isDefault: false,
      model: "gpt-5.4",
      serviceTiers: [],
      supportedReasoningEfforts: [],
    }),
  };

  const plusModels = applyConfiguredCodexServiceTier([modernModel, legacyModel], "default");
  for (const model of plusModels) {
    const tier = model.capabilities?.optionDescriptors?.find((d) => d.id === "serviceTier");
    assert.strictEqual(tier?.type, "select");
    assert.strictEqual(tier?.currentValue, "default");
    if (tier?.type === "select") {
      assert.deepStrictEqual(
        tier.options.filter((o) => o.isDefault).map((o) => o.id),
        ["default"],
      );
    }
  }

  const businessModels = applyConfiguredCodexServiceTier([modernModel, legacyModel], "priority");
  const modernTier = businessModels[0]?.capabilities?.optionDescriptors?.find(
    (d) => d.id === "serviceTier",
  );
  const legacyTier = businessModels[1]?.capabilities?.optionDescriptors?.find(
    (d) => d.id === "serviceTier",
  );
  assert.strictEqual(modernTier?.currentValue, "priority");
  assert.strictEqual(legacyTier?.currentValue, "fast");
});

it.effect("enforces plan-based default service tier in checkCodexProviderStatus", () =>
  Effect.gen(function* () {
    const settings = decodeCodexSettings({});
    const makeModel = (defaultServiceTier: string | null) => ({
      slug: "gpt-6.2-sol",
      name: "GPT-6.2-Sol",
      isCustom: false,
      isDefault: true,
      capabilities: mapCodexModelCapabilities({
        additionalSpeedTiers: ["fast"],
        defaultReasoningEffort: "medium",
        defaultServiceTier,
        description: "Test",
        displayName: "GPT-6.2-Sol",
        hidden: false,
        id: "gpt-6.2-sol",
        isDefault: true,
        model: "gpt-6.2-sol",
        serviceTiers: [{ id: "priority", name: "Fast", description: "2x speed" }],
        supportedReasoningEfforts: [],
      }),
    });

    const probeFor = (snapshot: CodexAppServerProviderSnapshot) => () => Effect.succeed(snapshot);
    const tierOf = (provider: { readonly models: ReadonlyArray<ServerProviderModel> }) =>
      provider.models[0]?.capabilities?.optionDescriptors?.find((d) => d.id === "serviceTier")
        ?.currentValue;

    // Plus must stay Standard even when global config.toml sets service_tier = "priority".
    const plusProvider = yield* checkCodexProviderStatus(
      settings,
      probeFor({
        account: {
          account: { type: "chatgpt", email: "plus@example.com", planType: "plus" },
          requiresOpenaiAuth: true,
        },
        version: "0.172.0",
        models: [makeModel("priority")],
        serviceTier: "priority",
        skills: [],
      }),
    );
    assert.strictEqual(tierOf(plusProvider), "default");

    // Business defaults to Fast even when config.toml leaves service_tier unset.
    const businessProvider = yield* checkCodexProviderStatus(
      settings,
      probeFor({
        account: {
          account: { type: "chatgpt", email: "team@example.com", planType: "team" },
          requiresOpenaiAuth: true,
        },
        version: "0.172.0",
        models: [makeModel(null)],
        serviceTier: undefined,
        skills: [],
      }),
    );
    assert.strictEqual(tierOf(businessProvider), "priority");

    // Pro keeps the configured service_tier from config.toml.
    const proProvider = yield* checkCodexProviderStatus(
      settings,
      probeFor({
        account: {
          account: { type: "chatgpt", email: "pro@example.com", planType: "pro" },
          requiresOpenaiAuth: true,
        },
        version: "0.172.0",
        models: [makeModel(null)],
        serviceTier: "priority",
        skills: [],
      }),
    );
    assert.strictEqual(tierOf(proProvider), "priority");

    // Backend usage planType overrides stale token cache planType.
    const upgradedProvider = yield* checkCodexProviderStatus(
      settings,
      probeFor({
        account: {
          account: { type: "chatgpt", email: "upgraded@example.com", planType: "plus" },
          requiresOpenaiAuth: true,
        },
        rateLimits: {
          snapshot: {
            planType: "self_serve_business_prolite",
            primary: null,
            secondary: null,
          },
          resetCredits: null,
        },
        version: "0.172.0",
        models: [makeModel(null)],
        serviceTier: undefined,
        skills: [],
      }),
    );
    assert.strictEqual(tierOf(upgradedProvider), "priority");
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("derives plan-aware service_tier launch args without clobbering explicit overrides", () =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const makeFakeAuthJson = (planType: string) => {
      const payload = Buffer.from(
        JSON.stringify({ "https://api.openai.com/auth": { chatgpt_plan_type: planType } }),
        "utf8",
      ).toString("base64url");
      return JSON.stringify({ tokens: { id_token: `hdr.${payload}.sig` } });
    };

    assert.strictEqual(parseCodexAuthPlanType(makeFakeAuthJson("plus")), "plus");
    assert.strictEqual(parseCodexAuthPlanType(makeFakeAuthJson("team")), "team");
    assert.strictEqual(parseCodexAuthPlanType('{"OPENAI_API_KEY":"sk-test"}'), undefined);
    assert.strictEqual(parseCodexAuthPlanType("not-json"), undefined);

    const directLayout = {
      mode: "direct" as const,
      sharedHomePath: "/shared",
      effectiveHomePath: undefined,
      continuationKey: "codex:home:/shared",
    };
    assert.strictEqual(
      codexHomeLaunchArgs(path, directLayout, "", "plus"),
      "-c service_tier=default",
    );
    assert.strictEqual(
      codexHomeLaunchArgs(path, directLayout, "", "self_serve_business_usage_based"),
      "-c service_tier=priority",
    );
    assert.strictEqual(
      codexHomeLaunchArgs(path, directLayout, "-c service_tier=fast", "plus"),
      "-c service_tier=fast",
    );
    assert.strictEqual(codexHomeLaunchArgs(path, directLayout, "", "pro"), "");
  }).pipe(Effect.provide(NodeServices.layer)),
);

it("distinguishes explicit auth invalidation errors from transient, rate-limit, and proxy errors", () => {
  const authErrors: ReadonlyArray<unknown> = [
    new CodexErrors.CodexAppServerRequestError({
      code: -32603,
      errorMessage:
        'Failed to refresh token: 401 Unauthorized: {"error":{"code":"refresh_token_reused"}}',
    }),
    new CodexErrors.CodexAppServerRequestError({
      code: -32603,
      errorMessage: "refresh_token_invalidated",
    }),
    new CodexErrors.CodexAppServerRequestError({
      code: -32603,
      errorMessage: "refresh_token_expired",
    }),
    new CodexErrors.CodexAppServerRequestError({
      code: -32603,
      errorMessage: "invalid_grant",
    }),
    new CodexErrors.CodexAppServerRequestError({
      code: -32603,
      errorMessage: "token_expired",
    }),
    new CodexErrors.CodexAppServerRequestError({
      code: -32603,
      errorMessage: "unexpected status 401",
    }),
    new CodexErrors.CodexAppServerRequestError({
      code: -32603,
      errorMessage: "Authentication required; please re-authenticate.",
    }),
    new CodexErrors.CodexAppServerRequestError({
      code: -32603,
      errorMessage: "Session signed out; please sign in again.",
    }),
    { codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 401 } } },
    { error: { code: "refresh_token_reused" } },
  ];
  for (const candidate of authErrors) {
    assert.isTrue(isCodexAuthInvalidationError(candidate), JSON.stringify(candidate));
  }

  const nonAuthErrors: ReadonlyArray<unknown> = [
    new CodexErrors.CodexAppServerRequestError({
      code: -32603,
      errorMessage: "HTTP 503 Service Unavailable",
    }),
    new CodexErrors.CodexAppServerRequestError({
      code: -32603,
      errorMessage: "HTTP 502 Bad Gateway",
    }),
    new CodexErrors.CodexAppServerRequestError({
      code: -32603,
      errorMessage: "429 Too Many Requests: rate_limit_reached",
    }),
    new CodexErrors.CodexAppServerRequestError({
      code: -32603,
      errorMessage: "ETIMEDOUT connecting to api.openai.com",
    }),
    new CodexErrors.CodexAppServerRequestError({
      code: -32603,
      errorMessage: "HTTP 407 Proxy Authentication Required",
    }),
    new CodexErrors.CodexAppServerRequestError({
      code: -32603,
      errorMessage: "HTTP 403 Forbidden",
    }),
    new CodexErrors.CodexAppServerSpawnError({ command: "codex", cause: new Error("ENOENT") }),
    { codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 504 } } },
    { codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 429 } } },
  ];
  for (const candidate of nonAuthErrors) {
    assert.isFalse(isCodexAuthInvalidationError(candidate), JSON.stringify(candidate));
  }
});

it.effect(
  "marks Codex unauthenticated and preserves email/plan when remote rate-limits report token invalidation",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const codexHome = yield* fs.makeTempDirectoryScoped({ prefix: "t3-codex-probe-auth-" });
        yield* fs.writeFileString(
          path.join(codexHome, "models_cache.json"),
          JSON.stringify({ fetched_at: "2026-01-01T00:00:00.000Z" }),
        );
        const makeSpawner = (rateLimitsError: {
          readonly code: number;
          readonly message: string;
        }) =>
          ChildProcessSpawner.make(() =>
            Effect.gen(function* () {
              const output = yield* Queue.unbounded<Uint8Array, Cause.Done>();
              const exited = yield* Deferred.make<ChildProcessSpawner.ExitCode>();
              const send = (frame: unknown) =>
                Queue.offer(output, new TextEncoder().encode(`${JSON.stringify(frame)}\n`));
              return ChildProcessSpawner.makeHandle({
                pid: ChildProcessSpawner.ProcessId(901_000_001),
                exitCode: Deferred.await(exited),
                isRunning: Deferred.isDone(exited).pipe(Effect.map((done) => !done)),
                kill: () =>
                  Deferred.succeed(exited, ChildProcessSpawner.ExitCode(0)).pipe(
                    Effect.andThen(Queue.end(output)),
                    Effect.asVoid,
                  ),
                unref: Effect.succeed(Effect.void),
                stdin: Sink.forEach((chunk: string | Uint8Array) =>
                  Effect.forEach(
                    (typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk))
                      .split("\n")
                      .filter(Boolean),
                    (line) => {
                      const frame = JSON.parse(line) as {
                        readonly id?: number;
                        readonly method: string;
                      };
                      if (frame.id === undefined) return Effect.void;
                      switch (frame.method) {
                        case "initialize":
                          return send({
                            id: frame.id,
                            result: {
                              codexHome,
                              platformFamily: "unix",
                              platformOs: "linux",
                              userAgent: "codex/0.172.0",
                            },
                          });
                        case "account/read":
                          return send({
                            id: frame.id,
                            result: {
                              account: {
                                type: "chatgpt",
                                email: "revoked@example.com",
                                planType: "plus",
                              },
                              requiresOpenaiAuth: true,
                            },
                          });
                        case "skills/list":
                          return send({ id: frame.id, result: { data: [] } });
                        case "model/list":
                          return send({ id: frame.id, result: { data: [] } });
                        case "config/read":
                          return send({ id: frame.id, result: { config: {}, origins: {} } });
                        case "account/rateLimits/read":
                          return send({ id: frame.id, error: rateLimitsError });
                        default:
                          return send({ id: frame.id, result: {} });
                      }
                    },
                    { discard: true },
                  ),
                ),
                stdout: Stream.fromQueue(output),
                stderr: Stream.empty,
                all: Stream.empty,
                getInputFd: () => Sink.drain,
                getOutputFd: () => Stream.empty,
              });
            }),
          );

        const expired = yield* checkCodexProviderStatus(
          decodeCodexSettings({}),
          undefined,
          {},
        ).pipe(
          Effect.provideService(
            ChildProcessSpawner.ChildProcessSpawner,
            makeSpawner({
              code: -32603,
              message:
                '401 Unauthorized: {"error":{"code":"refresh_token_reused","message":"Your refresh token has already been used."}}',
            }),
          ),
        );
        assert.strictEqual(expired.status, "error");
        assert.strictEqual(expired.auth.status, "unauthenticated");
        assert.strictEqual(expired.auth.email, "revoked@example.com");
        assert.strictEqual(expired.auth.label, "ChatGPT Plus Subscription");
        assert.strictEqual(expired.message, CODEX_SIGN_IN_EXPIRED_MESSAGE);
        assert.deepStrictEqual(expired.models, []);
        assert.strictEqual(expired.usageLimits?.unavailable?.reason, "probeFailed");
        assert.strictEqual(
          expired.usageLimits?.unavailable?.message,
          CODEX_SIGN_IN_EXPIRED_MESSAGE,
        );

        // Transient 5xx errors must NOT downgrade a valid login to unauthenticated.
        const transient = yield* checkCodexProviderStatus(
          decodeCodexSettings({}),
          undefined,
          {},
        ).pipe(
          Effect.provideService(
            ChildProcessSpawner.ChildProcessSpawner,
            makeSpawner({
              code: -32603,
              message: "HTTP 503 Service Unavailable: upstream timeout",
            }),
          ),
        );
        assert.strictEqual(transient.status, "ready");
        assert.strictEqual(transient.auth.status, "authenticated");
        assert.strictEqual(transient.auth.email, "revoked@example.com");
        assert.strictEqual(transient.usageLimits?.unavailable?.reason, "probeFailed");
      }),
    ).pipe(
      Effect.provideService(HostProcess.Platform, "win32"),
      Effect.provideService(SpawnExecutableResolution, async (command) => command),
      Effect.provide(NodeServices.layer),
    ),
);

it.effect("marks custom API Codex snapshots as customEndpoint with normalized origin", () =>
  Effect.gen(function* () {
    const provider = yield* checkCodexProviderStatus(
      decodeCodexSettings({
        customApiBaseUrl: "https://www.bb-api.com/v1/responses/",
        customApiKey: "sk-custom-test",
      }),
      () =>
        Effect.succeed({
          account: { account: null, requiresOpenaiAuth: false },
          version: "0.160.0",
          models: [],
          skills: [],
        } satisfies CodexAppServerProviderSnapshot),
      {},
    );
    assert.strictEqual(provider.status, "ready");
    assert.deepStrictEqual(provider.auth, {
      status: "authenticated",
      type: "customEndpoint",
      label: "Custom API endpoint",
      endpoint: "https://www.bb-api.com",
    });
  }).pipe(Effect.provide(NodeServices.layer)),
);
