import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveSpawnCommand } from "@t3tools/shared/shell";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { Command } from "effect/cli";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

export class GlimmerScriptError extends Schema.TaggedError<GlimmerScriptError>()(
  "GlimmerScriptError",
  { message: Schema.String },
) {}

export const glimmerRepoRoot = Effect.flatMap(Path.Path, (path) =>
  path.fromFileUrl(new URL("../..", import.meta.url)),
);

export const decodeJson = Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown));
export const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
export const isGlimmerScriptError = Schema.is(GlimmerScriptError);

export const readJson = Effect.fn("Glimmer.readJson")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  const raw = yield* fs.readFileString(file);
  return yield* decodeJson(raw.replace(/^\uFEFF/u, ""));
});

export const fields = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

export const resolveUserPath = Effect.fn("Glimmer.resolveUserPath")(function* (configured: string) {
  const path = yield* Path.Path;
  const home = yield* HostProcess.HomeDirectory;
  const value = configured.trim();
  return value === "~"
    ? home
    : /^~[/\\]/u.test(value)
      ? path.join(home, value.slice(2))
      : path.resolve(value);
});

export const glimmerHome = Effect.gen(function* () {
  const path = yield* Path.Path;
  const home = yield* HostProcess.HomeDirectory;
  const configured = yield* Config.String("T3CODE_HOME").pipe(Config.option);
  const legacy = yield* Config.String("STARDUST_CUSTOM_HOME").pipe(Config.option);
  return yield* resolveUserPath(
    Option.getOrUndefined(configured)?.trim() ||
      Option.getOrUndefined(legacy)?.trim() ||
      path.join(home, ".stardust-custom"),
  );
});

export const glimmerRuntime = Effect.gen(function* () {
  const path = yield* Path.Path;
  const home = yield* glimmerHome;
  const stateDir = path.join(home, "userdata");
  const runtime = fields(
    yield* readJson(path.join(stateDir, "server-runtime.json")).pipe(
      Effect.orElseSucceed(() => null),
    ),
  );
  const { port, pid } = runtime;
  return {
    stateDir,
    port:
      typeof port === "number" && Number.isInteger(port) && port > 0 && port <= 65535 ? port : 3773,
    pid: typeof pid === "number" && Number.isSafeInteger(pid) && pid > 0 ? pid : null,
  };
});

export const glimmerVersion = Effect.fn("Glimmer.version")(function* (input?: string) {
  const path = yield* Path.Path;
  const root = yield* glimmerRepoRoot;
  const version =
    input || fields(yield* readJson(path.join(root, "stardust.version.json"))).version;
  if (
    typeof version !== "string" ||
    !/^[1-9]\d{0,4}\.(?:0|[1-9]\d{0,4})\.(?:0|[1-9]\d{0,4})$/u.test(version) ||
    version.split(".").some((part) => Number(part) > 65535)
  ) {
    return yield* new GlimmerScriptError({
      message: "版本号须为三段数字，例如 2.7.9。首段须大于零，每段最多 65535，且不能有前导零。",
    });
  }
  return version;
});

export function compareVersions(left: string, right: string) {
  const a = left.split(".").map(Number);
  const b = right.split(".").map(Number);
  return a[0]! - b[0]! || a[1]! - b[1]! || a[2]! - b[2]!;
}

export function releaseNotes(changelog: string, version: string) {
  const [first, next] = [...changelog.replace(/^\uFEFF/u, "").matchAll(/^##[ \t]+[^\r\n]+/gmu)];
  const heading = first?.[0].trimEnd();
  const date = heading?.match(/（(\d{4}-\d{2}-\d{2})）$/u)?.[1];
  const parsedDate = date === undefined ? Option.none() : DateTime.make(date);
  if (
    !first ||
    heading !== `## v${version}（${date}）` ||
    Option.isNone(parsedDate) ||
    DateTime.formatIsoDateUtc(parsedDate.value) !== date
  ) {
    return new GlimmerScriptError({
      message: `请在 GLIMMER_CHANGELOG.md 最上方写好 ## v${version}（年-月-日）和本版更新内容。`,
    });
  }
  const notes = changelog
    .replace(/^\uFEFF/u, "")
    .slice(first.index, next?.index)
    .trim()
    .replace(/\r?\n[ \t]*---$/u, "")
    .trimEnd();
  if (!/^[-*][ \t]+\S/mu.test(notes)) {
    return new GlimmerScriptError({ message: `请在 v${version} 条目下写明使用者能看到的变化。` });
  }
  return notes;
}

export const glimmerAssetNames = (version: string) => ({
  win: `Glimmer-Windows-v${version}-x64-Setup.exe`,
  mac: `Glimmer-macOS-v${version}-arm64.dmg`,
  macZip: `Glimmer-macOS-v${version}-arm64.zip`,
  android: `Glimmer-Android-v${version}.apk`,
  ios: `Glimmer-iOS-v${version}.ipa`,
});

export function uploadedAsset(asset: unknown, name: string, hash: string) {
  const value = fields(asset);
  return (
    /^[a-f0-9]{64}$/iu.test(hash) &&
    value.name === name &&
    value.state === "uploaded" &&
    typeof value.size === "number" &&
    value.size > 0 &&
    value.digest === `sha256:${hash.toLowerCase()}`
  );
}

export function shouldMarkLatest(
  windowsAsset: unknown,
  version: string,
  hash: string,
  latest: string,
) {
  // A mobile-only rerun on another machine has no local Windows receipt.
  // Preserve an already-latest tag, but never use this exception to promote it.
  if (!hash && latest === `v${version}`) return true;
  return (
    uploadedAsset(windowsAsset, glimmerAssetNames(version).win, hash) &&
    (!/^v\d+\.\d+\.\d+$/u.test(latest) || compareVersions(latest.slice(1), version) <= 0)
  );
}

export const runTool = Effect.fn("Glimmer.runTool")(function* (
  tool: string,
  args: ReadonlyArray<string>,
  options: {
    readonly cwd?: string;
    readonly env?: NodeJS.ProcessEnv;
    readonly stream?: boolean;
    readonly allowFailure?: boolean;
    readonly rawStdout?: boolean;
  } = {},
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const resolved = yield* resolveSpawnCommand(
    tool,
    args,
    options.env === undefined
      ? {}
      : {
          env: options.env,
          extendEnv: true,
        },
  );
  const stdoutMode = options.stream ? "inherit" : "pipe";
  const command = ChildProcess.make(resolved.command, resolved.args, {
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    ...(options.env === undefined ? {} : { env: options.env, extendEnv: true }),
    shell: resolved.shell,
    stdin: options.stream ? "inherit" : "ignore",
    stdout: stdoutMode,
    stderr: stdoutMode,
    windowsHide: true,
  });
  const handle = yield* spawner.spawn(command);
  const [code, stdout, stderr] = yield* Effect.all(
    [
      handle.exitCode,
      options.stream
        ? Effect.succeed("")
        : handle.stdout.pipe(Stream.decodeText(), Stream.mkString),
      options.stream
        ? Effect.succeed("")
        : handle.stderr.pipe(Stream.decodeText(), Stream.mkString),
    ],
    { concurrency: "unbounded" },
  );
  if (code !== 0 && !options.allowFailure)
    return yield* new GlimmerScriptError({
      message: `${tool} 执行失败（退出码 ${code}）。${stderr.trim()}`,
    });
  return { code, stdout: options.rawStdout ? stdout : stdout.trim(), stderr: stderr.trim() };
}, Effect.scoped);

export const releaseDirtyFiles = Effect.fn("Glimmer.releaseDirtyFiles")(function* (
  root: string,
  allowed: ReadonlyArray<string>,
) {
  const { stdout } = yield* runTool(
    "git",
    ["status", "--porcelain=v1", "-z", "--untracked-files=all"],
    {
      cwd: root,
      rawStdout: true,
    },
  );
  const dirty = stdout.split("\0").filter(Boolean);
  if (dirty.some((line) => !/^[ MA][ MA] /u.test(line) || !allowed.includes(line.slice(3)))) {
    return yield* new GlimmerScriptError({
      message: "工作区还有其他改动，请先保存到独立提交，再发版。",
    });
  }
  return dirty;
});

export const mobileBuildProgress = Effect.fn("Glimmer.mobileBuildProgress")(function* (
  root: string,
  platform: "android" | "ios",
  version: string,
) {
  const environment = yield* HostProcess.Environment;
  const sourceThreadId = environment.T3CODE_THREAD_ID?.trim();
  const path = yield* Path.Path;
  const startedAt = yield* Clock.currentTimeMillis;
  const random = yield* SecureRandom.SecureRandom;
  const job = yield* random.uuidV4();
  let current = 0;
  let artifactPath: string | undefined;
  const report = (percent: number, stage: string, status: "running" | "succeeded" | "failed") =>
    runTool("node", [
      path.join(root, "scripts", "report-build-progress.mjs"),
      `--job-id=${job}`,
      "--project=Glimmer",
      `--platform=${platform}`,
      `--version=${version}`,
      `--stage=${stage}`,
      `--percent=${percent}`,
      `--status=${status}`,
      `--started-at-ms=${startedAt}`,
      `--pid=${process.pid}`,
      ...(sourceThreadId ? [`--source-thread-id=${sourceThreadId}`] : []),
      ...(status === "succeeded" && artifactPath ? [`--artifact-path=${artifactPath}`] : []),
      ...(status === "failed" ? ["--error=请查看打包日志。"] : []),
    ]).pipe(Effect.ignore);
  yield* Effect.addFinalizer((exit) =>
    Exit.isSuccess(exit)
      ? report(100, "打包完成", "succeeded")
      : report(current, "打包失败", "failed"),
  );
  return (percent: number, stage: string, outputPath?: string) =>
    Effect.sync(() => {
      current = percent;
      if (outputPath !== undefined) artifactPath = outputPath;
    }).pipe(Effect.andThen(outputPath ? Effect.void : report(percent, stage, "running")));
}, Effect.provide(SecureRandom.layerWebCrypto));

export const glimmerSessionToken = Effect.fn("Glimmer.sessionToken")(function* (stateDir: string) {
  const path = yield* Path.Path;
  const record = yield* readJson(path.join(stateDir, "secrets", "agent-shared-session.json")).pipe(
    Effect.mapError(() => new GlimmerScriptError({ message: "无法读取本地会话凭据。" })),
  );
  const { token } = fields(record);
  if (typeof token !== "string" || !/^[A-Za-z0-9._~+/=-]+$/u.test(token.trim()))
    return yield* new GlimmerScriptError({ message: "本地会话凭据无效。" });
  return token.trim();
});

export const localGlimmerClient = Effect.fn("Glimmer.localClient")(function* (
  port: number,
  token: string,
) {
  const http = yield* HttpClient.HttpClient;
  return http.pipe(
    HttpClient.mapRequest((request) =>
      request.pipe(
        HttpClientRequest.prependUrl(`http://127.0.0.1:${port}`),
        HttpClientRequest.bearerToken(token),
        HttpClientRequest.setHeader("x-t3-orchestration-protocol", "2"),
      ),
    ),
  );
});

export const localGlimmerRequest = Effect.fn("Glimmer.localRequest")(
  function* (port: number, endpoint: string, token: string) {
    const http = yield* localGlimmerClient(port, token);
    const response = yield* http.get(endpoint);
    if (response.status < 200 || response.status >= 300) {
      return yield* new GlimmerScriptError({
        message: `本机微光接口返回 HTTP ${response.status}。`,
      });
    }
    return fields(yield* response.json);
  },
  (effect) =>
    effect.pipe(
      Effect.timeout("5 minutes"),
      Effect.provide(NodeHttpClient.layerNodeHttp),
      Effect.mapError((error) =>
        isGlimmerScriptError(error)
          ? error
          : new GlimmerScriptError({ message: "无法读取本机微光接口。" }),
      ),
    ),
);

export function runGlimmerCommand<Name extends string, Input, Context, Error>(
  command: Command.Command<Name, Input, Context, Error, NodeServices.NodeServices>,
) {
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
