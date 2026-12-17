import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeUtil from "node:util";

const MAX_IDLE_MS = 25 * 60_000;

function resolveStateDir() {
  const explicit = process.env.T3CODE_BUILD_PROGRESS_STATE_DIR?.trim();
  if (explicit) return explicit;
  const home =
    process.env.T3CODE_HOME?.trim() ||
    process.env.STARDUST_CUSTOM_HOME?.trim() ||
    NodePath.join(NodeOS.homedir(), ".stardust-custom");
  const expanded =
    home === "~" ? NodeOS.homedir() : home.replace(/^~[/\\]/u, NodeOS.homedir() + NodePath.sep);
  return NodePath.join(expanded, "userdata");
}

async function post(stateDir, report) {
  const readJson = async (file) =>
    JSON.parse(
      (await NodeFSP.readFile(NodePath.join(stateDir, file), "utf8")).replace(/^\uFEFF/u, ""),
    );
  const { port } = await readJson("server-runtime.json");
  if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
  const { token } = await readJson("secrets/agent-shared-session.json");
  if (typeof token !== "string" || !token.trim()) return false;
  const body = JSON.stringify(report);
  // A dedicated agent keeps this request off the proxy even when Node enables proxy support.
  return new Promise((resolve, reject) => {
    const req = NodeHttp.request(
      `http://127.0.0.1:${port}/api/custom/build-progress/report`,
      {
        method: "POST",
        agent: new NodeHttp.Agent(),
        signal: AbortSignal.timeout(1_500),
        headers: {
          authorization: `Bearer ${token.trim()}`,
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body),
        },
      },
      (response) => {
        response.resume();
        resolve((response.statusCode ?? 0) >= 200 && (response.statusCode ?? 0) < 300);
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

async function writeFallback(stateDir, report) {
  const file = NodePath.join(stateDir, "build-progress", "build-progress.json");
  await NodeFSP.mkdir(NodePath.dirname(file), { recursive: true });
  const lock = `${file}.lock`;
  const temp = `${file}.${NodeCrypto.randomUUID()}.tmp`;
  // Desktop and mobile builds can report concurrently and must preserve each other's entries.
  let handle;
  for (let attempt = 0; attempt < 16; attempt += 1) {
    try {
      handle = await NodeFSP.open(lock, "wx");
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      const info = await NodeFSP.stat(lock).catch(() => null);
      if (info && Date.now() - info.mtimeMs > 30_000) {
        await NodeFSP.rm(lock, { force: true }).catch(() => undefined);
      }
      await NodeTimersPromises.setTimeout(10);
    }
  }
  if (!handle) return;
  try {
    const stored = await NodeFSP.readFile(file, "utf8")
      .then((raw) => JSON.parse(raw.replace(/^\uFEFF/u, "")))
      .catch(() => null);
    const reports = new Map();
    const until = Date.now() - MAX_IDLE_MS - 5 * 60_000;
    for (const item of Array.isArray(stored?.jobs) ? stored.jobs : stored ? [stored] : []) {
      if (typeof item?.jobId === "string" && item.updatedAtMs >= until) {
        reports.set(item.jobId, item);
      }
    }
    const previous = reports.get(report.jobId);
    if (previous?.updatedAtMs > report.updatedAtMs) return;
    reports.set(report.jobId, report);
    await NodeFSP.writeFile(temp, JSON.stringify({ jobs: [...reports.values()] }), { mode: 0o600 });
    await NodeFSP.rename(temp, file);
  } finally {
    await handle.close().catch(() => undefined);
    await Promise.allSettled([
      NodeFSP.rm(lock, { force: true }),
      NodeFSP.rm(temp, { force: true }),
    ]);
  }
}

/** @param {import("@t3tools/contracts").BuildProgressReport} input */
export async function reportBuildProgress(input) {
  const report = { ...input, updatedAtMs: input.updatedAtMs ?? Date.now() };
  const stateDir = resolveStateDir();
  if (!(await post(stateDir, report).catch(() => false))) {
    await writeFallback(stateDir, report).catch(() => undefined);
  }
}

async function runCli() {
  const { values } = NodeUtil.parseArgs({
    options: {
      "job-id": { type: "string" },
      project: { type: "string" },
      platform: { type: "string" },
      version: { type: "string" },
      label: { type: "string" },
      stage: { type: "string" },
      percent: { type: "string" },
      status: { type: "string" },
      "started-at-ms": { type: "string" },
      "updated-at-ms": { type: "string" },
      pid: { type: "string" },
      "source-thread-id": { type: "string" },
      "artifact-path": { type: "string" },
      error: { type: "string" },
    },
  });
  const { project, platform, version, label, stage, status, error } = values;
  const sourceThreadId = values["source-thread-id"];
  const artifactPath = values["artifact-path"];
  const jobId = values["job-id"];
  const percent = Number(values.percent);
  if (
    !jobId ||
    !project ||
    !platform ||
    !version ||
    !stage ||
    !status ||
    !Number.isInteger(percent) ||
    percent < 0 ||
    percent > 100
  ) {
    return;
  }
  await reportBuildProgress({
    jobId,
    project,
    platform,
    version,
    label,
    stage,
    percent,
    status,
    error,
    startedAtMs:
      values["started-at-ms"] === undefined ? undefined : Number(values["started-at-ms"]),
    updatedAtMs:
      values["updated-at-ms"] === undefined ? undefined : Number(values["updated-at-ms"]),
    pid: values.pid === undefined ? undefined : Number(values.pid),
    sourceThreadId,
    artifactPath,
  });
}

if (import.meta.main) await runCli().catch(() => undefined);
