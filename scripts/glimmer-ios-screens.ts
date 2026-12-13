#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off globalTimers:off globalDate:off globalFetch:off - Host-side simulator capture uses Node subprocess, filesystem, sqlite, and fetch APIs directly.
/**
 * Screenshots Glimmer's main iOS screens in light and dark against a seeded fixture server.
 * Runs on macOS CI (glimmer-ios-screens.yml). Env: GLIMMER_APP_PATH (required), GLIMMER_BUNDLE_ID,
 * GLIMMER_SHOTS_DIR, GLIMMER_SHOTS_DEVICES, GLIMMER_SHOTS_APPEARANCES.
 */

import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";
import * as NodeSqlite from "node:sqlite";

import {
  buildShowcasePairingUrl,
  issuePairingCredential,
  startShowcaseEnvironments,
  stopProcess,
} from "./mobile-showcase.ts";
import { SHOWCASE_ENVIRONMENTS } from "./mobile-showcase-environment.ts";

const APP_PATH = NodeProcess.env.GLIMMER_APP_PATH ?? "";
const BUNDLE_ID = NodeProcess.env.GLIMMER_BUNDLE_ID ?? "com.siyu.glimmer";
const SCHEME = "glimmer";
const OUTPUT = NodePath.resolve(NodeProcess.env.GLIMMER_SHOTS_DIR ?? "artifacts/glimmer-ios-shots");
const DEVICES = (NodeProcess.env.GLIMMER_SHOTS_DEVICES ?? "iPhone 17 Pro")
  .split(",")
  .map((name) => name.trim())
  .filter(Boolean);
const APPEARANCES = (NodeProcess.env.GLIMMER_SHOTS_APPEARANCES ?? "light,dark")
  .split(",")
  .map((name) => name.trim())
  .filter((name): name is "light" | "dark" => name === "light" || name === "dark");

const log = (message: string) => NodeProcess.stderr.write(`[shots] ${message}\n`);
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const GLIMMER_FIXTURE_IDS = {
  projectId: "t3code",
  doneThreadId: "glimmer-done-v3",
  approvalThreadId: "glimmer-approval-v3",
  runningThreadId: "glimmer-running-v3",
  subtaskChildThreadId: "glimmer-subtask-child-v3",
  doneSubtaskChildThreadId: "glimmer-done-subtask-child-v3",
  archivedThreadId: "glimmer-archived-v3",
  butlerThreadId: "glimmer-butler-v3",
  specialistAssistantIds: [
    "glimmer-assistant-dev",
    "glimmer-assistant-writing",
    "glimmer-assistant-slides",
    "glimmer-assistant-intel",
    "glimmer-assistant-research",
    "glimmer-assistant-design",
  ],
  scheduledTaskIds: ["glimmer-sched-1", "glimmer-sched-2", "glimmer-sched-3"],
} as const;

export interface GlimmerFixtureContext {
  readonly environmentId: string;
  readonly projectId?: string;
  readonly doneThreadId: string;
  readonly approvalThreadId: string;
  readonly runningThreadId: string;
  readonly butlerThreadId: string;
}

export interface SeededGlimmerFixtures extends GlimmerFixtureContext {
  readonly projectId: string;
  readonly subtaskChildThreadId: string;
  readonly doneSubtaskChildThreadId: string;
  readonly archivedThreadId: string;
  readonly specialistAssistantIds: ReadonlyArray<string>;
  readonly scheduledTaskIds: ReadonlyArray<string>;
}

export interface GlimmerQuotaFixtureServer {
  readonly baseUrl: string;
  readonly close: () => Promise<void>;
}

/**
 * Starts a lightweight local HTTP server returning v3 showcase quota payloads matching
 * `HttpQuotaResponse`: Claude 68% (over-pace at 58%), Codex 38% (2-account pool), Gemini 22%.
 */
export async function startGlimmerQuotaFixtureServer(
  now: number = Date.now(),
): Promise<GlimmerQuotaFixtureServer> {
  const sessionResetIso = new Date(now + 126 * 60_000).toISOString();
  const backupSessionResetIso = new Date(now + 145 * 60_000).toISOString();
  const claudeWeeklyResetIso = new Date(now + 96 * 60 * 60_000).toISOString();
  const codexWeeklyResetIso = new Date(now + 120 * 60 * 60_000).toISOString();
  const geminiDailyResetIso = new Date(now + 18 * 60 * 60_000).toISOString();

  const payloads: Readonly<Record<string, unknown>> = {
    "/claude.json": {
      version: 1,
      accounts: [
        {
          id: "glimmer-claude-main",
          label: "Claude",
          providerInstanceId: "claudeAgent",
          windows: [
            { id: "5h", kind: "session", label: "5h", usedPercent: 68, resetsAt: sessionResetIso },
            {
              id: "weekly",
              kind: "weekly",
              label: "Weekly",
              usedPercent: 52,
              resetsAt: claudeWeeklyResetIso,
            },
          ],
        },
      ],
    },
    "/codex.json": {
      version: 1,
      accounts: [
        {
          id: "glimmer-codex-main",
          label: "主号",
          providerInstanceId: "codex",
          windows: [
            { id: "5h", kind: "session", label: "5h", usedPercent: 32, resetsAt: sessionResetIso },
            {
              id: "weekly",
              kind: "weekly",
              label: "Weekly",
              usedPercent: 26,
              resetsAt: codexWeeklyResetIso,
            },
          ],
        },
        {
          id: "glimmer-codex-backup",
          label: "备用 1",
          providerInstanceId: "codex",
          windows: [
            {
              id: "5h",
              kind: "session",
              label: "5h",
              usedPercent: 44,
              resetsAt: backupSessionResetIso,
            },
            {
              id: "weekly",
              kind: "weekly",
              label: "Weekly",
              usedPercent: 32,
              resetsAt: codexWeeklyResetIso,
            },
          ],
        },
      ],
    },
    "/gemini.json": {
      version: 1,
      accounts: [
        {
          id: "glimmer-gemini-main",
          label: "Gemini",
          providerInstanceId: "antigravity",
          windows: [
            {
              id: "gemini-5h",
              kind: "session",
              label: "5h",
              usedPercent: 22,
              resetsAt: sessionResetIso,
            },
            {
              id: "gemini-daily",
              kind: "other",
              label: "24h",
              usedPercent: 22,
              resetsAt: geminiDailyResetIso,
            },
          ],
        },
      ],
    },
  };

  const server = NodeHttp.createServer((request, response) => {
    const pathname = (request.url ?? "/").split("?")[0] ?? "/";
    const payload = payloads[pathname];
    if (!payload) {
      response.statusCode = 404;
      response.end("not found");
      return;
    }
    const body = JSON.stringify(payload);
    response.statusCode = 200;
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    response.end(body);
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Could not determine quota fixture server port.");
  }

  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

/**
 * Seeds pre-boot userdata files before `startShowcaseEnvironments` launches the server:
 * - `userdata/settings.json` configuring the 3 local HTTP quota sources (Claude / Gemini / Codex)
 * - `userdata/file-transfer/index.json` + backing files for 手机-11-互传
 */
export async function seedGlimmerShowcasePreBootFiles(input: {
  readonly baseDir: string;
  readonly quotaBaseUrl: string;
  readonly now?: number;
}): Promise<void> {
  const now = input.now ?? Date.now();
  const userdataDir = NodePath.join(input.baseDir, "userdata");
  const transferDir = NodePath.join(userdataDir, "file-transfer");
  const transferFilesDir = NodePath.join(transferDir, "files");
  await NodeFSP.mkdir(transferFilesDir, { recursive: true });

  const settingsPayload = {
    usageLimitSources: {
      "glimmer-claude": {
        kind: "http",
        label: "Claude",
        url: `${input.quotaBaseUrl}/claude.json`,
        enabled: true,
      },
      "glimmer-gemini": {
        kind: "http",
        label: "Gemini",
        url: `${input.quotaBaseUrl}/gemini.json`,
        enabled: true,
      },
      "glimmer-codex": {
        kind: "http",
        label: "Codex",
        url: `${input.quotaBaseUrl}/codex.json`,
        enabled: true,
      },
    },
  };
  await NodeFSP.writeFile(
    NodePath.join(userdataDir, "settings.json"),
    `${JSON.stringify(settingsPayload, null, 2)}\n`,
    "utf8",
  );

  const retentionMs = 7 * 24 * 60 * 60_000;
  const makeTimes = (deltaMinutes: number) => {
    const createdAtMs = now + deltaMinutes * 60_000;
    return {
      createdAt: new Date(createdAtMs).toISOString(),
      expiresAt: new Date(createdAtMs + retentionMs).toISOString(),
    };
  };

  const transferFiles = [
    {
      id: "11111111-1111-4111-8111-111111111101",
      storedFileName: "11111111-1111-4111-8111-111111111101.apk",
      name: "Glimmer-Android-v3.1.23.apk",
      mimeType: "application/vnd.android.package-archive",
      sizeBytes: 39_636_172,
      sourceClient: "windows-desktop",
      deltaMinutes: -14,
    },
    {
      id: "11111111-1111-4111-8111-111111111102",
      storedFileName: "11111111-1111-4111-8111-111111111102.xlsx",
      name: "实验汇总表.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      sizeBytes: 428_032,
      sourceClient: "windows-desktop",
      deltaMinutes: -52,
    },
    {
      id: "11111111-1111-4111-8111-111111111104",
      storedFileName: "11111111-1111-4111-8111-111111111104.docx",
      name: "开题报告定稿.docx",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      sizeBytes: 2_310_144,
      sourceClient: "windows-desktop",
      deltaMinutes: -180,
    },
    {
      id: "11111111-1111-4111-8111-111111111105",
      storedFileName: "11111111-1111-4111-8111-111111111105.ipa",
      name: "Glimmer-iOS-v3.1.22.ipa",
      mimeType: "application/octet-stream",
      sizeBytes: 29_989_274,
      sourceClient: "web",
      deltaMinutes: -26 * 60,
    },
  ] as const;

  for (const file of transferFiles) {
    await NodeFSP.writeFile(
      NodePath.join(transferFilesDir, file.storedFileName),
      `glimmer-showcase-placeholder:${file.name}\n`,
      "utf8",
    );
  }

  const transferIndex = {
    version: 1,
    items: [
      {
        id: transferFiles[0].id,
        kind: "file",
        name: transferFiles[0].name,
        storedFileName: transferFiles[0].storedFileName,
        mimeType: transferFiles[0].mimeType,
        sizeBytes: transferFiles[0].sizeBytes,
        sourceClient: transferFiles[0].sourceClient,
        ...makeTimes(transferFiles[0].deltaMinutes),
      },
      {
        id: transferFiles[1].id,
        kind: "file",
        name: transferFiles[1].name,
        storedFileName: transferFiles[1].storedFileName,
        mimeType: transferFiles[1].mimeType,
        sizeBytes: transferFiles[1].sizeBytes,
        sourceClient: transferFiles[1].sourceClient,
        ...makeTimes(transferFiles[1].deltaMinutes),
      },
      {
        id: "11111111-1111-4111-8111-111111111103",
        kind: "text",
        name: "部署命令速记",
        textContent: "ssh deploy@vps-tokyo 'cd /srv/glimmer && vp run check:changed'",
        sourceClient: "ios",
        ...makeTimes(-95),
      },
      {
        id: transferFiles[2].id,
        kind: "file",
        name: transferFiles[2].name,
        storedFileName: transferFiles[2].storedFileName,
        mimeType: transferFiles[2].mimeType,
        sizeBytes: transferFiles[2].sizeBytes,
        sourceClient: transferFiles[2].sourceClient,
        ...makeTimes(transferFiles[2].deltaMinutes),
      },
      {
        id: transferFiles[3].id,
        kind: "file",
        name: transferFiles[3].name,
        storedFileName: transferFiles[3].storedFileName,
        mimeType: transferFiles[3].mimeType,
        sizeBytes: transferFiles[3].sizeBytes,
        sourceClient: transferFiles[3].sourceClient,
        ...makeTimes(transferFiles[3].deltaMinutes),
      },
    ],
  };

  await NodeFSP.writeFile(
    NodePath.join(transferDir, "index.json"),
    `${JSON.stringify(transferIndex, null, 2)}\n`,
    "utf8",
  );
}

interface RunResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

function run(
  command: string,
  args: ReadonlyArray<string>,
  options: { readonly allowFailure?: boolean; readonly timeoutMs?: number } = {},
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = NodeChildProcess.spawn(command, args, {
      env: { ...NodeProcess.env, AXE_HID_STABILIZATION_MS: "1000" },
      stdio: ["ignore", "pipe", "pipe"],
      timeout: options.timeoutMs ?? 120_000,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0 && !options.allowFailure) {
        reject(
          new Error(
            `${command} ${args.join(" ")} failed (${code}): ${(stderr || stdout).slice(-600)}`,
          ),
        );
      } else {
        resolve({ code: code ?? 1, stdout, stderr });
      }
    });
  });
}

const simctl = (args: ReadonlyArray<string>, allowFailure = false) =>
  run("xcrun", ["simctl", ...args], { allowFailure, timeoutMs: 300_000 });

interface Frame {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface UiNode {
  readonly label: string;
  readonly value: string;
  readonly type: string;
  readonly frame: Frame;
}

function readFrame(value: unknown): Frame | null {
  if (!value || typeof value !== "object") return null;
  const frame = value as Record<string, unknown>;
  const numbers = ["x", "y", "width", "height"].map((key) => frame[key]);
  if (numbers.every((entry) => typeof entry === "number")) {
    const [x, y, width, height] = numbers as number[];
    return { x: x!, y: y!, width: width!, height: height! };
  }
  return null;
}

function flattenUi(tree: unknown): UiNode[] {
  const nodes: UiNode[] = [];
  const visit = (value: unknown) => {
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry);
      return;
    }
    if (!value || typeof value !== "object") return;
    const record = value as Record<string, unknown>;
    const frame = readFrame(record.frame);
    if (frame) {
      nodes.push({
        label: String(record.AXLabel ?? record.label ?? ""),
        value: String(record.AXValue ?? record.value ?? ""),
        type: String(record.type ?? record.role ?? ""),
        frame,
      });
    }
    visit(record.children);
  };
  visit(tree);
  return nodes;
}

async function describeUi(udid: string, dumpPath?: string): Promise<UiNode[]> {
  const result = await run("axe", ["describe-ui", "--udid", udid], {
    allowFailure: true,
    timeoutMs: 60_000,
  });
  const text = result.stdout;
  if (dumpPath) await NodeFSP.writeFile(dumpPath, text || result.stderr);
  const start = text.search(/[[{]/);
  if (start === -1) return [];
  try {
    return flattenUi(JSON.parse(text.slice(start)));
  } catch {
    return [];
  }
}

function screenSize(nodes: ReadonlyArray<UiNode>): { width: number; height: number } {
  const largest = nodes.reduce<Frame | null>(
    (best, node) =>
      best === null || node.frame.width * node.frame.height > best.width * best.height
        ? node.frame
        : best,
    null,
  );
  return largest ? { width: largest.width, height: largest.height } : { width: 402, height: 874 };
}

function findNode(
  nodes: ReadonlyArray<UiNode>,
  pattern: RegExp,
  where: (node: UiNode) => boolean = () => true,
): UiNode | undefined {
  return nodes.find(
    (node) =>
      node.frame.width > 0 &&
      node.frame.height > 0 &&
      where(node) &&
      (pattern.test(node.label) || pattern.test(node.value)),
  );
}

async function tapNode(udid: string, node: UiNode): Promise<void> {
  const x = Math.round(node.frame.x + node.frame.width / 2);
  const y = Math.round(node.frame.y + node.frame.height / 2);
  await run("axe", ["tap", "-x", String(x), "-y", String(y), "--udid", udid]);
}

async function tapLabel(
  udid: string,
  pattern: RegExp,
  where?: (node: UiNode, size: { width: number; height: number }) => boolean,
): Promise<boolean> {
  const nodes = await describeUi(udid);
  const size = screenSize(nodes);
  const node = findNode(nodes, pattern, where ? (candidate) => where(candidate, size) : undefined);
  if (!node) return false;
  await tapNode(udid, node);
  return true;
}

const PAIRING_FAILED = /超时|timed out|无法连接|could not connect|连接失败/i;
const NO_ENVIRONMENT =
  /^(未连接任何环境|尚未配对电脑|未连接电脑|离线|No environments connected|No computers paired|No computer connected|Offline)$/;
const ADD_ENVIRONMENT = /^(添加环境|Add [Ee]nvironment)$/;

/** Waits until the home leaves its empty state; stops early when the pairing form shows an error. */
async function waitForPairing(udid: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const nodes = await describeUi(udid);
    const pairing = findNode(nodes, NO_ENVIRONMENT) ?? findNode(nodes, ADD_ENVIRONMENT);
    if (nodes.length > 0 && !pairing) return true;
    if (nodes.some((node) => PAIRING_FAILED.test(node.label))) return false;
    await delay(2_000);
  }
  return false;
}

function pairingHosts(): string[] {
  const lan = Object.values(NodeOS.networkInterfaces())
    .flatMap((addresses) => addresses ?? [])
    .find(
      (address) =>
        address.family === "IPv4" && !address.internal && !address.address.startsWith("169.254."),
    )?.address;
  return ["127.0.0.1", ...(lan ? [lan] : []), "localhost"];
}

/** System prompts (notifications, local network) cover the app on first launch. */
async function dismissSystemPrompts(udid: string): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const tapped = await tapLabel(udid, /^(允许|Allow|好|OK|打开|Open|继续|Continue)$/);
    if (!tapped) return;
    await delay(1_200);
  }
}

async function swipeUp(udid: string, size: { width: number; height: number }): Promise<void> {
  const x = Math.round(size.width / 2);
  await run(
    "axe",
    [
      "swipe",
      "--start-x",
      String(x),
      "--start-y",
      String(Math.round(size.height * 0.72)),
      "--end-x",
      String(x),
      "--end-y",
      String(Math.round(size.height * 0.3)),
      "--duration",
      "0.35",
      "--udid",
      udid,
    ],
    { allowFailure: true },
  );
}

async function createSimulator(model: string): Promise<string> {
  const deviceTypes = (
    JSON.parse((await simctl(["list", "devicetypes", "-j"])).stdout) as {
      devicetypes: Array<{ name: string; identifier: string }>;
    }
  ).devicetypes;
  const deviceType =
    deviceTypes.find((candidate) => candidate.name === model) ??
    deviceTypes.findLast((candidate) => candidate.name.startsWith("iPhone"));
  if (!deviceType) throw new Error("No iPhone simulator device type is installed.");
  const runtimes = (
    JSON.parse((await simctl(["list", "runtimes", "-j"])).stdout) as {
      runtimes: Array<{ name: string; identifier: string; isAvailable: boolean }>;
    }
  ).runtimes.filter((runtime) => runtime.isAvailable && runtime.name.startsWith("iOS"));
  const runtime = runtimes.at(-1);
  if (!runtime) throw new Error("No iOS simulator runtime is installed.");
  log(`creating ${deviceType.name} on ${runtime.name}`);
  const udid = (
    await simctl([
      "create",
      `Glimmer ${deviceType.name}`,
      deviceType.identifier,
      runtime.identifier,
    ])
  ).stdout.trim();
  return udid;
}

async function bootInChinese(udid: string): Promise<void> {
  await simctl(["boot", udid]);
  await simctl(["bootstatus", udid, "-b"]);
  await simctl([
    "spawn",
    udid,
    "defaults",
    "write",
    "-g",
    "AppleLanguages",
    "-array",
    "zh-Hans-CN",
    "en",
  ]);
  await simctl(["spawn", udid, "defaults", "write", "-g", "AppleLocale", "-string", "zh_CN"]);
  await simctl(["shutdown", udid]);
  await simctl(["boot", udid]);
  await simctl(["bootstatus", udid, "-b"]);
  await simctl(
    [
      "status_bar",
      udid,
      "override",
      "--time",
      "9:41",
      "--batteryState",
      "charged",
      "--batteryLevel",
      "100",
      "--cellularBars",
      "4",
      "--wifiBars",
      "3",
    ],
    true,
  );
}

async function openApp(udid: string, path: string | null): Promise<void> {
  await simctl(["terminate", udid, BUNDLE_ID], true);
  await delay(600);
  if (path === null) await simctl(["launch", udid, BUNDLE_ID]);
  else await simctl(["openurl", udid, `${SCHEME}://${path}`]);
}

function isoOffsetMinutes(nowMs: number, deltaMinutes: number): string {
  return new Date(nowMs + deltaMinutes * 60_000).toISOString();
}

function isoOffsetSeconds(nowMs: number, deltaSeconds: number): string {
  return new Date(nowMs + deltaSeconds * 1_000).toISOString();
}

/** Polls the showcase server until startup migrations and V1→V2 imports finish (`200 OK`). */
export async function waitForShowcaseServerReady(
  port: number,
  timeoutMs = 60_000,
): Promise<Response> {
  const deadline = Date.now() + timeoutMs;
  let lastStatus = "unreachable";
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/.well-known/t3/environment`);
      if (response.ok) return response;
      lastStatus = `HTTP ${response.status}`;
    } catch (error) {
      lastStatus = error instanceof Error ? error.message : String(error);
    }
    await delay(250);
  }
  throw new Error(
    `Showcase server on port ${port} did not become ready within ${timeoutMs}ms (last: ${lastStatus}).`,
  );
}

interface ExistingProjectRow {
  readonly project_id: string;
  readonly title: string;
  readonly workspace_root: string;
}

interface ExistingV2ThreadRow {
  readonly thread_id: string;
  readonly project_id: string;
  readonly title: string;
  readonly archived_at: string | null;
  readonly payload_json: string;
}

function parseJsonObject(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function isSubagentPayload(payload: Record<string, unknown> | null): boolean {
  const lineage = payload?.lineage;
  if (!lineage || typeof lineage !== "object") return false;
  return (lineage as Record<string, unknown>).relationshipToParent === "subagent";
}

function defaultV2ThreadPayload(input: {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly providerInstanceId: string;
  readonly model: string;
  readonly branch: string | null;
  readonly worktreePath: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}): Record<string, unknown> {
  return {
    createdBy: "system",
    creationSource: "server",
    id: input.id,
    projectId: input.projectId,
    title: input.title,
    providerInstanceId: input.providerInstanceId,
    modelSelection: { instanceId: input.providerInstanceId, model: input.model },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: input.branch,
    worktreePath: input.worktreePath,
    activeProviderThreadId: null,
    lineage: {
      parentThreadId: null,
      relationshipToParent: null,
      rootThreadId: input.id,
    },
    forkedFrom: null,
    createdAt: input.createdAt,
    updatedAt: input.updatedAt,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: null,
  };
}

/**
 * Inspects actual projects/threads in `statev2.sqlite` and augments (or creates from scratch)
 * the v3 fixtures: done thread, running thread + subtasks, live command approval, archived thread,
 * Resident Butler assistant, and 3 scheduled tasks. Never assumes fixed imported IDs exist.
 */
export function seedGlimmerShowcaseExtras(input: {
  readonly dbPath: string;
  readonly environmentId: string;
  readonly now?: number;
}): SeededGlimmerFixtures {
  const now = input.now ?? Date.now();
  const database = new NodeSqlite.DatabaseSync(input.dbPath, { timeout: 30_000 });
  try {
    database.exec("BEGIN IMMEDIATE");

    const existingProjects = database
      .prepare(
        `SELECT project_id, title, workspace_root
         FROM projection_projects
         WHERE deleted_at IS NULL
         ORDER BY updated_at DESC, project_id ASC`,
      )
      .all() as unknown as ExistingProjectRow[];

    let targetProject =
      existingProjects.find((project) => project.project_id === GLIMMER_FIXTURE_IDS.projectId) ??
      existingProjects[0];

    if (!targetProject) {
      const fallbackWorkspace = NodePath.join(
        NodePath.dirname(NodePath.dirname(input.dbPath)),
        "workspace",
        GLIMMER_FIXTURE_IDS.projectId,
      );
      const createdAt = isoOffsetMinutes(now, -60 * 24 * 30);
      const updatedAt = isoOffsetMinutes(now, -5);
      database
        .prepare(
          `INSERT OR REPLACE INTO projection_projects (
            project_id, title, workspace_root, default_model_selection_json, scripts_json,
            created_at, updated_at, deleted_at
          ) VALUES (?, ?, ?, ?, '[]', ?, ?, NULL)`,
        )
        .run(
          GLIMMER_FIXTURE_IDS.projectId,
          "T3 Code",
          fallbackWorkspace,
          JSON.stringify({ instanceId: "codex", model: "gpt-5.4" }),
          createdAt,
          updatedAt,
        );
      targetProject = {
        project_id: GLIMMER_FIXTURE_IDS.projectId,
        title: "T3 Code",
        workspace_root: fallbackWorkspace,
      };
    }

    const projectId = targetProject.project_id;
    const workspaceRoot = targetProject.workspace_root || null;

    const existingV2Threads = database
      .prepare(
        `SELECT thread_id, project_id, title, archived_at, payload_json
         FROM orchestration_v2_projection_threads
         WHERE deleted_at IS NULL
         ORDER BY updated_at DESC, thread_id ASC`,
      )
      .all() as unknown as ExistingV2ThreadRow[];

    const parsedExistingThreads = existingV2Threads.map((row) => ({
      row,
      payload: parseJsonObject(row.payload_json),
    }));

    const projectRootThreads = parsedExistingThreads.filter(
      (entry) =>
        entry.row.project_id === projectId &&
        entry.row.archived_at === null &&
        !isSubagentPayload(entry.payload) &&
        entry.row.thread_id !== GLIMMER_FIXTURE_IDS.runningThreadId &&
        entry.row.thread_id !== GLIMMER_FIXTURE_IDS.subtaskChildThreadId &&
        entry.row.thread_id !== GLIMMER_FIXTURE_IDS.archivedThreadId &&
        entry.row.thread_id !== GLIMMER_FIXTURE_IDS.butlerThreadId,
    );

    const templateEntry =
      projectRootThreads.find(
        (entry) => entry.row.thread_id === GLIMMER_FIXTURE_IDS.doneThreadId,
      ) ??
      projectRootThreads.find((entry) => entry.payload !== null) ??
      parsedExistingThreads.find((entry) => entry.payload !== null);

    const templatePayload =
      templateEntry?.payload ??
      defaultV2ThreadPayload({
        id: GLIMMER_FIXTURE_IDS.doneThreadId,
        projectId,
        title: "Make remote coding feel local",
        providerInstanceId: "codex",
        model: "gpt-5.4",
        branch: "feat/remote-command-center",
        worktreePath: workspaceRoot,
        createdAt: isoOffsetMinutes(now, -30),
        updatedAt: isoOffsetMinutes(now, -3),
      });

    const resolvedWorkspaceRoot =
      typeof templatePayload.worktreePath === "string"
        ? templatePayload.worktreePath
        : workspaceRoot;

    const upsertV2Thread = database.prepare(`
      INSERT OR REPLACE INTO orchestration_v2_projection_threads (
        thread_id, project_id, title, default_provider, provider_instance_id,
        runtime_mode, interaction_mode, active_provider_thread_id,
        created_at, updated_at, archived_at, deleted_at, payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, NULL, ?)
    `);

    const upsertV2Message = database.prepare(`
      INSERT OR REPLACE INTO orchestration_v2_projection_messages (
        message_id, thread_id, run_id, node_id, role, streaming,
        created_at, updated_at, payload_json, search_text
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const upsertV2TurnItem = database.prepare(`
      INSERT OR REPLACE INTO orchestration_v2_projection_turn_items (
        turn_item_id, thread_id, run_id, node_id, provider_thread_id,
        provider_turn_id, parent_item_id, ordinal, type, status, updated_at, payload_json
      ) VALUES (?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?, ?, ?)
    `);

    const upsertV2Run = database.prepare(`
      INSERT OR REPLACE INTO orchestration_v2_projection_runs (
        run_id, thread_id, ordinal, provider, provider_instance_id,
        provider_thread_id, status, requested_at, completed_at, payload_json
      ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)
    `);

    const upsertV2Node = database.prepare(`
      INSERT OR REPLACE INTO orchestration_v2_projection_nodes (
        node_id, thread_id, run_id, parent_node_id, root_node_id, kind, status,
        provider_thread_id, provider_turn_id, runtime_request_id, checkpoint_scope_id,
        started_at, completed_at, payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, NULL, ?, ?, ?)
    `);

    const upsertRuntimeRequest = database.prepare(`
      INSERT OR REPLACE INTO orchestration_v2_projection_runtime_requests (
        runtime_request_id, thread_id, node_id, provider_turn_id, kind, status,
        created_at, resolved_at, payload_json
      ) VALUES (?, ?, ?, NULL, ?, ?, ?, NULL, ?)
    `);

    const upsertSubagent = database.prepare(`
      INSERT OR REPLACE INTO orchestration_v2_projection_subagents (
        subagent_id, thread_id, run_id, parent_node_id, provider, driver,
        provider_instance_id, provider_thread_id, child_thread_id, origin, status,
        started_at, completed_at, updated_at, completion_delivery_state, payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, 'app_owned', ?, ?, ?, ?, NULL, ?)
    `);

    const insertMessageAndTurnItem = (params: {
      readonly messageId: string;
      readonly threadId: string;
      readonly runId: string | null;
      readonly nodeId: string | null;
      readonly role: "user" | "assistant";
      readonly text: string;
      readonly ordinal: number;
      readonly createdAt: string;
      readonly streaming?: boolean;
    }) => {
      const streaming = params.streaming === true;
      const messagePayload = {
        createdBy: params.role === "user" ? "user" : "agent",
        creationSource: "server",
        id: params.messageId,
        threadId: params.threadId,
        runId: params.runId,
        nodeId: params.nodeId,
        role: params.role,
        text: params.text,
        attachments: [],
        streaming,
        createdAt: params.createdAt,
        updatedAt: params.createdAt,
      };
      upsertV2Message.run(
        params.messageId,
        params.threadId,
        params.runId,
        params.nodeId,
        params.role,
        streaming ? 1 : 0,
        params.createdAt,
        params.createdAt,
        JSON.stringify(messagePayload),
        params.text,
      );
      const turnItemId = `glimmer-ti:${params.messageId}`;
      const turnItemPayload =
        params.role === "user"
          ? {
              createdBy: "user",
              creationSource: "server",
              id: turnItemId,
              threadId: params.threadId,
              runId: params.runId,
              nodeId: params.nodeId,
              providerThreadId: null,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: params.ordinal,
              status: "completed",
              title: null,
              startedAt: params.createdAt,
              completedAt: params.createdAt,
              updatedAt: params.createdAt,
              type: "user_message",
              messageId: params.messageId,
              inputIntent: "turn_start",
              text: params.text,
              attachments: [],
            }
          : {
              id: turnItemId,
              threadId: params.threadId,
              runId: params.runId,
              nodeId: params.nodeId,
              providerThreadId: null,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: params.ordinal,
              status: streaming ? "running" : "completed",
              title: null,
              startedAt: params.createdAt,
              completedAt: streaming ? null : params.createdAt,
              updatedAt: params.createdAt,
              type: "assistant_message",
              messageId: params.messageId,
              text: params.text,
              streaming,
            };
      upsertV2TurnItem.run(
        turnItemId,
        params.threadId,
        params.runId,
        params.nodeId,
        params.ordinal,
        params.role === "user" ? "user_message" : "assistant_message",
        streaming ? "running" : "completed",
        params.createdAt,
        JSON.stringify(turnItemPayload),
      );
    };

    const insertStandaloneTurnItem = (params: {
      readonly id: string;
      readonly threadId: string;
      readonly runId: string | null;
      readonly nodeId: string | null;
      readonly ordinal: number;
      readonly type: string;
      readonly status: string;
      readonly title: string | null;
      readonly startedAt: string;
      readonly completedAt: string | null;
      readonly updatedAt: string;
      readonly extra: Readonly<Record<string, unknown>>;
    }) => {
      const payload = {
        id: params.id,
        threadId: params.threadId,
        runId: params.runId,
        nodeId: params.nodeId,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: params.ordinal,
        status: params.status,
        title: params.title,
        startedAt: params.startedAt,
        completedAt: params.completedAt,
        updatedAt: params.updatedAt,
        type: params.type,
        ...params.extra,
      };
      upsertV2TurnItem.run(
        params.id,
        params.threadId,
        params.runId,
        params.nodeId,
        params.ordinal,
        params.type,
        params.status,
        params.updatedAt,
        JSON.stringify(payload),
      );
    };

    const opusHighModel = {
      instanceId: "claudeAgent",
      model: "claude-opus-4-6",
      options: [{ id: "reasoningEffort", value: "high" }],
    };
    const sonnetHighModel = {
      instanceId: "claudeAgent",
      model: "claude-sonnet-4-6",
      options: [{ id: "reasoningEffort", value: "high" }],
    };

    // 0. Dedicated Chinese completed thread for phone-02-thread-done (preserves existing English threads)
    const doneThreadId = GLIMMER_FIXTURE_IDS.doneThreadId;
    const doneRunId = "glimmer-done-run-1";
    const doneRootNodeId = "glimmer-done-root-node-1";
    const doneCreatedAt = isoOffsetMinutes(now, -28);
    const doneStartedAt = isoOffsetSeconds(now, -(8 * 60));
    const doneCompletedAt = isoOffsetSeconds(now, -(8 * 60) + 74);
    const donePayload = {
      ...templatePayload,
      id: doneThreadId,
      projectId,
      title: "修复窄屏底栏额度条（已验收）",
      providerInstanceId: "claudeAgent",
      modelSelection: opusHighModel,
      branch: "feat/narrow-status-bar",
      worktreePath: resolvedWorkspaceRoot,
      lineage: {
        parentThreadId: null,
        relationshipToParent: null,
        rootThreadId: doneThreadId,
      },
      createdAt: doneCreatedAt,
      updatedAt: doneCompletedAt,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      snoozedUntil: null,
      snoozedAt: null,
      deletedAt: null,
    };
    upsertV2Thread.run(
      doneThreadId,
      projectId,
      "修复窄屏底栏额度条（已验收）",
      "claudeAgent",
      "claudeAgent",
      "full-access",
      "default",
      doneCreatedAt,
      doneCompletedAt,
      null,
      JSON.stringify(donePayload),
    );
    insertMessageAndTurnItem({
      messageId: `${doneThreadId}-request`,
      threadId: doneThreadId,
      runId: doneRunId,
      nodeId: doneRootNodeId,
      role: "user",
      text: "1280 宽下底栏额度条把标题挤没了，帮我修一下，顺便让 Codex 核对发布脚本里有没有漏掉同步项。",
      ordinal: 1,
      createdAt: doneStartedAt,
    });
    insertStandaloneTurnItem({
      id: "glimmer-done-ti-reasoning",
      threadId: doneThreadId,
      runId: doneRunId,
      nodeId: doneRootNodeId,
      ordinal: 2,
      type: "reasoning",
      status: "completed",
      title: null,
      startedAt: isoOffsetSeconds(now, -(8 * 60) + 4),
      completedAt: isoOffsetSeconds(now, -(8 * 60) + 12),
      updatedAt: isoOffsetSeconds(now, -(8 * 60) + 12),
      extra: {
        text: "先看 StatusBar.tsx 里窄屏下的断点，顺手让 Codex 帮查发布脚本。",
        streaming: false,
      },
    });
    insertStandaloneTurnItem({
      id: "glimmer-done-ti-read",
      threadId: doneThreadId,
      runId: doneRunId,
      nodeId: doneRootNodeId,
      ordinal: 3,
      type: "dynamic_tool",
      status: "completed",
      title: "Read StatusBar.tsx",
      startedAt: isoOffsetSeconds(now, -(8 * 60) + 13),
      completedAt: isoOffsetSeconds(now, -(8 * 60) + 16),
      updatedAt: isoOffsetSeconds(now, -(8 * 60) + 16),
      extra: {
        toolName: "Read",
        input: { file_path: "apps/web/src/components/StatusBar.tsx" },
      },
    });
    insertStandaloneTurnItem({
      id: "glimmer-done-ti-fc-1",
      threadId: doneThreadId,
      runId: doneRunId,
      nodeId: doneRootNodeId,
      ordinal: 4,
      type: "file_change",
      status: "completed",
      title: "1280 宽下额度条改为自动换行",
      startedAt: isoOffsetSeconds(now, -(8 * 60) + 18),
      completedAt: isoOffsetSeconds(now, -(8 * 60) + 28),
      updatedAt: isoOffsetSeconds(now, -(8 * 60) + 28),
      extra: {
        fileName: "apps/web/src/components/StatusBar.tsx",
        additions: 26,
        deletions: 9,
      },
    });
    insertStandaloneTurnItem({
      id: "glimmer-done-ti-fc-2",
      threadId: doneThreadId,
      runId: doneRunId,
      nodeId: doneRootNodeId,
      ordinal: 5,
      type: "file_change",
      status: "completed",
      title: "收窄间距并保证标题最小宽度",
      startedAt: isoOffsetSeconds(now, -(8 * 60) + 30),
      completedAt: isoOffsetSeconds(now, -(8 * 60) + 40),
      updatedAt: isoOffsetSeconds(now, -(8 * 60) + 40),
      extra: {
        fileName: "apps/web/src/components/StatusBar.css",
        additions: 9,
        deletions: 5,
      },
    });
    insertStandaloneTurnItem({
      id: "glimmer-done-ti-fc-3",
      threadId: doneThreadId,
      runId: doneRunId,
      nodeId: doneRootNodeId,
      ordinal: 6,
      type: "file_change",
      status: "completed",
      title: "补齐 1280 宽断点回归测试",
      startedAt: isoOffsetSeconds(now, -(8 * 60) + 42),
      completedAt: isoOffsetSeconds(now, -(8 * 60) + 54),
      updatedAt: isoOffsetSeconds(now, -(8 * 60) + 54),
      extra: {
        fileName: "apps/web/src/components/StatusBar.test.tsx",
        additions: 6,
        deletions: 0,
      },
    });
    const doneSubagentStartedAt = isoOffsetSeconds(now, -(8 * 60) + 10);
    const doneSubagentCompletedAt = isoOffsetSeconds(now, -(8 * 60) + 62);
    const doneSubtaskPayload = {
      ...templatePayload,
      id: GLIMMER_FIXTURE_IDS.doneSubtaskChildThreadId,
      projectId,
      title: "核对发布脚本同步项",
      providerInstanceId: "codex",
      modelSelection: { instanceId: "codex", model: "gpt-5.4" },
      branch: "feat/narrow-status-bar",
      worktreePath: resolvedWorkspaceRoot,
      delegatedFrom: {
        environmentId: input.environmentId,
        threadId: doneThreadId,
        title: "修复窄屏底栏额度条（已验收）",
      },
      lineage: {
        parentThreadId: doneThreadId,
        relationshipToParent: "subagent",
        rootThreadId: doneThreadId,
      },
      createdAt: doneSubagentStartedAt,
      updatedAt: doneSubagentCompletedAt,
      archivedAt: null,
      settledOverride: "settled",
      settledAt: doneSubagentCompletedAt,
      snoozedUntil: null,
      snoozedAt: null,
      deletedAt: null,
    };
    upsertV2Thread.run(
      GLIMMER_FIXTURE_IDS.doneSubtaskChildThreadId,
      projectId,
      "核对发布脚本同步项",
      "codex",
      "codex",
      "full-access",
      "default",
      doneSubagentStartedAt,
      doneSubagentCompletedAt,
      null,
      JSON.stringify(doneSubtaskPayload),
    );
    upsertSubagent.run(
      "glimmer-done-subagent-1",
      doneThreadId,
      doneRunId,
      doneRootNodeId,
      "codex",
      "codex",
      "codex",
      GLIMMER_FIXTURE_IDS.doneSubtaskChildThreadId,
      "completed",
      doneSubagentStartedAt,
      doneSubagentCompletedAt,
      doneSubagentCompletedAt,
      JSON.stringify({
        id: "glimmer-done-subagent-1",
        threadId: doneThreadId,
        runId: doneRunId,
        parentNodeId: doneRootNodeId,
        origin: "app_owned",
        createdBy: "agent",
        driver: "codex",
        providerInstanceId: "codex",
        providerThreadId: null,
        childThreadId: GLIMMER_FIXTURE_IDS.doneSubtaskChildThreadId,
        nativeTaskRef: null,
        prompt: "核对 scripts/release.ps1 里的版本号与产物清单同步项",
        title: "核对发布脚本同步项",
        model: "gpt-5.4",
        status: "completed",
        result: "发布脚本与清单一致，未发现遗漏",
        startedAt: doneSubagentStartedAt,
        completedAt: doneSubagentCompletedAt,
        updatedAt: doneSubagentCompletedAt,
      }),
    );
    insertStandaloneTurnItem({
      id: "glimmer-done-ti-subagent",
      threadId: doneThreadId,
      runId: doneRunId,
      nodeId: doneRootNodeId,
      ordinal: 7,
      type: "subagent",
      status: "completed",
      title: "核对发布脚本同步项",
      startedAt: doneSubagentStartedAt,
      completedAt: doneSubagentCompletedAt,
      updatedAt: doneSubagentCompletedAt,
      extra: {
        subagentId: "glimmer-done-subagent-1",
        origin: "app_owned",
        driver: "codex",
        providerInstanceId: "codex",
        childThreadId: GLIMMER_FIXTURE_IDS.doneSubtaskChildThreadId,
        prompt: "核对 scripts/release.ps1 里的版本号与产物清单同步项",
        result: "发布脚本与清单一致，未发现遗漏",
      },
    });
    insertMessageAndTurnItem({
      messageId: `${doneThreadId}-answer`,
      threadId: doneThreadId,
      runId: doneRunId,
      nodeId: doneRootNodeId,
      role: "assistant",
      text: "已经修好了，并让 Codex 核对完发布脚本：\n\n- 1280 宽下底栏额度条改为自动换行，不再挤掉标题\n- 补齐了 1280 宽断点回归测试，`StatusBar.test.tsx` 全部通过\n- Codex 确认 `scripts/release.ps1` 与产物清单一致，没有遗漏同步项",
      ordinal: 8,
      createdAt: doneCompletedAt,
    });
    upsertV2Run.run(
      doneRunId,
      doneThreadId,
      1,
      "claudeAgent",
      "claudeAgent",
      "completed",
      doneStartedAt,
      doneCompletedAt,
      JSON.stringify({
        id: doneRunId,
        threadId: doneThreadId,
        ordinal: 1,
        providerInstanceId: "claudeAgent",
        modelSelection: opusHighModel,
        providerThreadId: null,
        userMessageId: `${doneThreadId}-request`,
        rootNodeId: doneRootNodeId,
        activeAttemptId: null,
        status: "completed",
        requestedAt: doneStartedAt,
        startedAt: doneStartedAt,
        completedAt: doneCompletedAt,
        checkpointId: null,
        contextHandoffId: null,
      }),
    );
    upsertV2Node.run(
      doneRootNodeId,
      doneThreadId,
      doneRunId,
      null,
      doneRootNodeId,
      "root_turn",
      "completed",
      null,
      doneStartedAt,
      doneCompletedAt,
      JSON.stringify({
        id: doneRootNodeId,
        threadId: doneThreadId,
        runId: doneRunId,
        parentNodeId: null,
        rootNodeId: doneRootNodeId,
        kind: "root_turn",
        status: "completed",
        countsForRun: true,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        runtimeRequestId: null,
        checkpointScopeId: null,
        startedAt: doneStartedAt,
        completedAt: doneCompletedAt,
      }),
    );

    // 1. Running thread with flat process steps, 1 active Codex subtask, and 1 queued follow-up (phone-01-thread-running)
    const runningCreatedAt = isoOffsetMinutes(now, -5);
    const runningStartedAt = isoOffsetSeconds(now, -58);
    const runningUpdatedAt = isoOffsetSeconds(now, -3);
    const runningThreadPayload = {
      ...templatePayload,
      id: GLIMMER_FIXTURE_IDS.runningThreadId,
      projectId,
      title: "修复窄屏底栏额度条",
      providerInstanceId: "claudeAgent",
      modelSelection: opusHighModel,
      branch: "feat/mobile-v3",
      worktreePath: resolvedWorkspaceRoot,
      lineage: {
        parentThreadId: null,
        relationshipToParent: null,
        rootThreadId: GLIMMER_FIXTURE_IDS.runningThreadId,
      },
      createdAt: runningCreatedAt,
      updatedAt: runningUpdatedAt,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      snoozedUntil: null,
      snoozedAt: null,
      deletedAt: null,
    };
    upsertV2Thread.run(
      GLIMMER_FIXTURE_IDS.runningThreadId,
      projectId,
      "修复窄屏底栏额度条",
      "claudeAgent",
      "claudeAgent",
      "full-access",
      "default",
      runningCreatedAt,
      runningUpdatedAt,
      null,
      JSON.stringify(runningThreadPayload),
    );
    const runningRunId = "glimmer-running-run-1";
    const runningRootNodeId = "glimmer-running-root-node-1";
    insertMessageAndTurnItem({
      messageId: "glimmer-running-msg-user",
      threadId: GLIMMER_FIXTURE_IDS.runningThreadId,
      runId: runningRunId,
      nodeId: runningRootNodeId,
      role: "user",
      text: "1280 宽下底栏额度条把标题挤没了，帮我修一下，顺便让 Codex 核对发布脚本里有没有漏掉同步项。",
      ordinal: 1,
      createdAt: runningStartedAt,
    });
    insertStandaloneTurnItem({
      id: "glimmer-running-ti-reasoning",
      threadId: GLIMMER_FIXTURE_IDS.runningThreadId,
      runId: runningRunId,
      nodeId: runningRootNodeId,
      ordinal: 2,
      type: "reasoning",
      status: "completed",
      title: null,
      startedAt: isoOffsetSeconds(now, -54),
      completedAt: isoOffsetSeconds(now, -47),
      updatedAt: isoOffsetSeconds(now, -47),
      extra: {
        text: "先看 StatusBar.tsx 里窄屏下的断点，顺手让 Codex 帮查发布脚本。",
        streaming: false,
      },
    });
    insertStandaloneTurnItem({
      id: "glimmer-running-ti-read",
      threadId: GLIMMER_FIXTURE_IDS.runningThreadId,
      runId: runningRunId,
      nodeId: runningRootNodeId,
      ordinal: 3,
      type: "dynamic_tool",
      status: "completed",
      title: "Read StatusBar.tsx",
      startedAt: isoOffsetSeconds(now, -46),
      completedAt: isoOffsetSeconds(now, -41),
      updatedAt: isoOffsetSeconds(now, -41),
      extra: {
        toolName: "Read",
        input: { file_path: "apps/web/src/components/StatusBar.tsx" },
      },
    });
    insertStandaloneTurnItem({
      id: "glimmer-running-ti-edit",
      threadId: GLIMMER_FIXTURE_IDS.runningThreadId,
      runId: runningRunId,
      nodeId: runningRootNodeId,
      ordinal: 4,
      type: "file_change",
      status: "completed",
      title: "1280 宽下额度条改为自动换行",
      startedAt: isoOffsetSeconds(now, -38),
      completedAt: isoOffsetSeconds(now, -22),
      updatedAt: isoOffsetSeconds(now, -22),
      extra: {
        fileName: "apps/web/src/components/StatusBar.tsx",
        additions: 26,
        deletions: 9,
      },
    });
    insertStandaloneTurnItem({
      id: "glimmer-running-ti-check",
      threadId: GLIMMER_FIXTURE_IDS.runningThreadId,
      runId: runningRunId,
      nodeId: runningRootNodeId,
      ordinal: 5,
      type: "command_execution",
      status: "running",
      title: "vp test run StatusBar.test.tsx",
      startedAt: isoOffsetSeconds(now, -18),
      completedAt: null,
      updatedAt: runningUpdatedAt,
      extra: {
        input: "vp test run StatusBar.test.tsx",
      },
    });
    upsertV2Run.run(
      runningRunId,
      GLIMMER_FIXTURE_IDS.runningThreadId,
      1,
      "claudeAgent",
      "claudeAgent",
      "running",
      runningStartedAt,
      null,
      JSON.stringify({
        id: runningRunId,
        threadId: GLIMMER_FIXTURE_IDS.runningThreadId,
        ordinal: 1,
        providerInstanceId: "claudeAgent",
        modelSelection: opusHighModel,
        providerThreadId: null,
        userMessageId: "glimmer-running-msg-user",
        rootNodeId: runningRootNodeId,
        activeAttemptId: null,
        status: "running",
        requestedAt: runningStartedAt,
        startedAt: runningStartedAt,
        completedAt: null,
        checkpointId: null,
        contextHandoffId: null,
      }),
    );
    upsertV2Node.run(
      runningRootNodeId,
      GLIMMER_FIXTURE_IDS.runningThreadId,
      runningRunId,
      null,
      runningRootNodeId,
      "root_turn",
      "running",
      null,
      runningStartedAt,
      null,
      JSON.stringify({
        id: runningRootNodeId,
        threadId: GLIMMER_FIXTURE_IDS.runningThreadId,
        runId: runningRunId,
        parentNodeId: null,
        rootNodeId: runningRootNodeId,
        kind: "root_turn",
        status: "running",
        countsForRun: true,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        runtimeRequestId: null,
        checkpointScopeId: null,
        startedAt: runningStartedAt,
        completedAt: null,
      }),
    );

    // Queued follow-up message rendered as the "这轮做完后发送 / 现在发" bubble
    const queuedRunId = "glimmer-running-run-2";
    const queuedMessageId = "glimmer-running-msg-queued";
    const queuedCreatedAt = isoOffsetSeconds(now, -12);
    const queuedText = "顺便确认 1280 宽下额度条有没有对齐。";
    upsertV2Message.run(
      queuedMessageId,
      GLIMMER_FIXTURE_IDS.runningThreadId,
      queuedRunId,
      null,
      "user",
      0,
      queuedCreatedAt,
      queuedCreatedAt,
      JSON.stringify({
        createdBy: "user",
        creationSource: "mobile",
        id: queuedMessageId,
        threadId: GLIMMER_FIXTURE_IDS.runningThreadId,
        runId: queuedRunId,
        nodeId: null,
        role: "user",
        text: queuedText,
        attachments: [],
        streaming: false,
        createdAt: queuedCreatedAt,
        updatedAt: queuedCreatedAt,
      }),
      queuedText,
    );
    upsertV2Run.run(
      queuedRunId,
      GLIMMER_FIXTURE_IDS.runningThreadId,
      2,
      "claudeAgent",
      "claudeAgent",
      "queued",
      queuedCreatedAt,
      null,
      JSON.stringify({
        id: queuedRunId,
        threadId: GLIMMER_FIXTURE_IDS.runningThreadId,
        ordinal: 2,
        providerInstanceId: "claudeAgent",
        modelSelection: opusHighModel,
        providerThreadId: null,
        userMessageId: queuedMessageId,
        rootNodeId: null,
        activeAttemptId: null,
        status: "queued",
        queuePosition: 1,
        requestedAt: queuedCreatedAt,
        startedAt: null,
        completedAt: null,
        checkpointId: null,
        contextHandoffId: null,
      }),
    );

    // Delegated child thread + 1 running Codex subagent (2 active total: primary + 1 subtask)
    const subtaskStartedAt = isoOffsetSeconds(now, -46);
    const subtaskPayload = {
      ...templatePayload,
      id: GLIMMER_FIXTURE_IDS.subtaskChildThreadId,
      projectId,
      title: "核对发布脚本同步项",
      providerInstanceId: "codex",
      modelSelection: { instanceId: "codex", model: "gpt-5.4" },
      branch: "feat/mobile-v3",
      worktreePath: resolvedWorkspaceRoot,
      delegatedFrom: {
        environmentId: input.environmentId,
        threadId: GLIMMER_FIXTURE_IDS.runningThreadId,
        title: "修复窄屏底栏额度条",
      },
      lineage: {
        parentThreadId: GLIMMER_FIXTURE_IDS.runningThreadId,
        relationshipToParent: "subagent",
        rootThreadId: GLIMMER_FIXTURE_IDS.runningThreadId,
      },
      createdAt: subtaskStartedAt,
      updatedAt: runningUpdatedAt,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      snoozedUntil: null,
      snoozedAt: null,
      deletedAt: null,
    };
    upsertV2Thread.run(
      GLIMMER_FIXTURE_IDS.subtaskChildThreadId,
      projectId,
      "核对发布脚本同步项",
      "codex",
      "codex",
      "full-access",
      "default",
      subtaskStartedAt,
      runningUpdatedAt,
      null,
      JSON.stringify(subtaskPayload),
    );
    upsertSubagent.run(
      "glimmer-subagent-2",
      GLIMMER_FIXTURE_IDS.runningThreadId,
      runningRunId,
      runningRootNodeId,
      "codex",
      "codex",
      "codex",
      GLIMMER_FIXTURE_IDS.subtaskChildThreadId,
      "running",
      subtaskStartedAt,
      null,
      runningUpdatedAt,
      JSON.stringify({
        id: "glimmer-subagent-2",
        threadId: GLIMMER_FIXTURE_IDS.runningThreadId,
        runId: runningRunId,
        parentNodeId: runningRootNodeId,
        origin: "app_owned",
        createdBy: "agent",
        driver: "codex",
        providerInstanceId: "codex",
        providerThreadId: null,
        childThreadId: GLIMMER_FIXTURE_IDS.subtaskChildThreadId,
        nativeTaskRef: null,
        prompt: "核对 scripts/release.ps1 里的版本号同步",
        title: "核对发布脚本同步项",
        model: "gpt-5.4",
        status: "running",
        progress: "已查 scripts/release.ps1",
        result: null,
        startedAt: subtaskStartedAt,
        completedAt: null,
        updatedAt: runningUpdatedAt,
      }),
    );
    insertStandaloneTurnItem({
      id: "glimmer-running-ti-subagent",
      threadId: GLIMMER_FIXTURE_IDS.runningThreadId,
      runId: runningRunId,
      nodeId: runningRootNodeId,
      ordinal: 6,
      type: "subagent",
      status: "running",
      title: "核对发布脚本同步项",
      startedAt: subtaskStartedAt,
      completedAt: null,
      updatedAt: runningUpdatedAt,
      extra: {
        subagentId: "glimmer-subagent-2",
        origin: "app_owned",
        driver: "codex",
        providerInstanceId: "codex",
        childThreadId: GLIMMER_FIXTURE_IDS.subtaskChildThreadId,
        prompt: "核对 scripts/release.ps1 里的版本号同步",
        progress: "核对 scripts/release.ps1 里的版本号同步",
        result: null,
      },
    });

    // 2. Dedicated Chinese pending command approval thread (phone-03-approval & phone-04-overview)
    const approvalThreadId = GLIMMER_FIXTURE_IDS.approvalThreadId;
    const approvalThreadCreatedAt = isoOffsetMinutes(now, -16);
    const approvalStartedAt = isoOffsetMinutes(now, -4);
    const approvalCreatedAt = isoOffsetMinutes(now, -2);
    const approvalRunId = "glimmer-approval-run-1";
    const approvalRootNodeId = "glimmer-approval-root-node";
    const approvalReqNodeId = "glimmer-approval-req-node";
    const approvalReqId = "glimmer-approval-req-1";
    const approvalThreadPayload = {
      ...templatePayload,
      id: approvalThreadId,
      projectId,
      title: "补齐手机操控脱敏护栏",
      providerInstanceId: "claudeAgent",
      modelSelection: sonnetHighModel,
      branch: "feat/mobile-control-guard",
      worktreePath: resolvedWorkspaceRoot,
      lineage: {
        parentThreadId: null,
        relationshipToParent: null,
        rootThreadId: approvalThreadId,
      },
      createdAt: approvalThreadCreatedAt,
      updatedAt: approvalCreatedAt,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      snoozedUntil: null,
      snoozedAt: null,
      deletedAt: null,
    };
    upsertV2Thread.run(
      approvalThreadId,
      projectId,
      "补齐手机操控脱敏护栏",
      "claudeAgent",
      "claudeAgent",
      "full-access",
      "default",
      approvalThreadCreatedAt,
      approvalCreatedAt,
      null,
      JSON.stringify(approvalThreadPayload),
    );
    const approvalUserMessageId = `${approvalThreadId}-request`;
    insertMessageAndTurnItem({
      messageId: approvalUserMessageId,
      threadId: approvalThreadId,
      runId: approvalRunId,
      nodeId: approvalRootNodeId,
      role: "user",
      text: "补齐手机操控脱敏护栏，改完只跑改动文件检查，别跑全仓。",
      ordinal: 1,
      createdAt: approvalStartedAt,
    });
    insertStandaloneTurnItem({
      id: "glimmer-approval-ti-read",
      threadId: approvalThreadId,
      runId: approvalRunId,
      nodeId: approvalRootNodeId,
      ordinal: 2,
      type: "dynamic_tool",
      status: "completed",
      title: "Read mobile-control.ts",
      startedAt: isoOffsetSeconds(now, -210),
      completedAt: isoOffsetSeconds(now, -198),
      updatedAt: isoOffsetSeconds(now, -198),
      extra: {
        toolName: "Read",
        input: { file_path: "apps/server/src/custom/mobile-control.ts" },
      },
    });
    insertStandaloneTurnItem({
      id: "glimmer-approval-ti-edit",
      threadId: approvalThreadId,
      runId: approvalRunId,
      nodeId: approvalRootNodeId,
      ordinal: 3,
      type: "file_change",
      status: "completed",
      title: "手机号与令牌脱敏",
      startedAt: isoOffsetSeconds(now, -190),
      completedAt: isoOffsetSeconds(now, -145),
      updatedAt: isoOffsetSeconds(now, -145),
      extra: {
        fileName: "apps/server/src/custom/mobile-control.ts",
        additions: 18,
        deletions: 4,
      },
    });
    insertMessageAndTurnItem({
      messageId: `${approvalThreadId}-answer`,
      threadId: approvalThreadId,
      runId: approvalRunId,
      nodeId: approvalRootNodeId,
      role: "assistant",
      text: "敏感字段脱敏已经改好，准备只跑本次改动文件的测试与检查。",
      ordinal: 4,
      createdAt: isoOffsetSeconds(now, -130),
    });

    upsertV2Run.run(
      approvalRunId,
      approvalThreadId,
      1,
      "claudeAgent",
      "claudeAgent",
      "running",
      approvalStartedAt,
      null,
      JSON.stringify({
        id: approvalRunId,
        threadId: approvalThreadId,
        ordinal: 1,
        providerInstanceId: "claudeAgent",
        modelSelection: sonnetHighModel,
        providerThreadId: null,
        userMessageId: approvalUserMessageId,
        rootNodeId: approvalRootNodeId,
        activeAttemptId: null,
        status: "running",
        requestedAt: approvalStartedAt,
        startedAt: approvalStartedAt,
        completedAt: null,
        checkpointId: null,
        contextHandoffId: null,
      }),
    );
    upsertV2Node.run(
      approvalRootNodeId,
      approvalThreadId,
      approvalRunId,
      null,
      approvalRootNodeId,
      "root_turn",
      "running",
      null,
      approvalStartedAt,
      null,
      JSON.stringify({
        id: approvalRootNodeId,
        threadId: approvalThreadId,
        runId: approvalRunId,
        parentNodeId: null,
        rootNodeId: approvalRootNodeId,
        kind: "root_turn",
        status: "running",
        countsForRun: true,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        runtimeRequestId: null,
        checkpointScopeId: null,
        startedAt: approvalStartedAt,
        completedAt: null,
      }),
    );
    upsertV2Node.run(
      approvalReqNodeId,
      approvalThreadId,
      approvalRunId,
      approvalRootNodeId,
      approvalRootNodeId,
      "approval_request",
      "waiting",
      approvalReqId,
      approvalCreatedAt,
      null,
      JSON.stringify({
        id: approvalReqNodeId,
        threadId: approvalThreadId,
        runId: approvalRunId,
        parentNodeId: approvalRootNodeId,
        rootNodeId: approvalRootNodeId,
        kind: "approval_request",
        status: "waiting",
        countsForRun: true,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        runtimeRequestId: approvalReqId,
        checkpointScopeId: null,
        startedAt: approvalCreatedAt,
        completedAt: null,
      }),
    );
    upsertRuntimeRequest.run(
      approvalReqId,
      approvalThreadId,
      approvalReqNodeId,
      "command",
      "pending",
      approvalCreatedAt,
      JSON.stringify({
        id: approvalReqId,
        nodeId: approvalReqNodeId,
        providerTurnId: null,
        nativeRequestRef: null,
        kind: "command",
        status: "pending",
        responseCapability: {
          type: "live",
          providerSessionId: "glimmer-approval-session",
        },
        createdAt: approvalCreatedAt,
        resolvedAt: null,
      }),
    );
    upsertV2TurnItem.run(
      "glimmer-approval-turn-item-1",
      approvalThreadId,
      approvalRunId,
      approvalReqNodeId,
      99,
      "approval_request",
      "pending",
      approvalCreatedAt,
      JSON.stringify({
        id: "glimmer-approval-turn-item-1",
        threadId: approvalThreadId,
        runId: approvalRunId,
        nodeId: approvalReqNodeId,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 99,
        status: "pending",
        title: "运行改动文件检查",
        startedAt: approvalCreatedAt,
        completedAt: null,
        updatedAt: approvalCreatedAt,
        type: "approval_request",
        requestId: approvalReqId,
        requestKind: "command",
        prompt: "vp run check:changed",
        reason: "仅校验本次改动的 2 个文件，不改远端也不动线上。",
      }),
    );

    // 3. Archived thread (for drawer "已归档" filter)
    const archivedAt = isoOffsetMinutes(now, -24 * 60);
    const archivedPayload = {
      ...templatePayload,
      id: GLIMMER_FIXTURE_IDS.archivedThreadId,
      projectId,
      title: "旧版底部标签栏归档记录",
      providerInstanceId: "codex",
      modelSelection: { instanceId: "codex", model: "gpt-5.4" },
      worktreePath: resolvedWorkspaceRoot,
      lineage: {
        parentThreadId: null,
        relationshipToParent: null,
        rootThreadId: GLIMMER_FIXTURE_IDS.archivedThreadId,
      },
      createdAt: isoOffsetMinutes(now, -48 * 60),
      updatedAt: archivedAt,
      archivedAt,
      settledOverride: "settled",
      settledAt: archivedAt,
      snoozedUntil: null,
      snoozedAt: null,
      deletedAt: null,
    };
    upsertV2Thread.run(
      GLIMMER_FIXTURE_IDS.archivedThreadId,
      projectId,
      "旧版底部标签栏归档记录",
      "codex",
      "codex",
      "full-access",
      "default",
      isoOffsetMinutes(now, -48 * 60),
      archivedAt,
      archivedAt,
      JSON.stringify(archivedPayload),
    );

    // 4. Resident Butler + 6 Chinese specialist assistants (phone-07-assistants, phone-08-assistant-chat, phone-09-group-chat)
    const butlerCreatedAt = isoOffsetMinutes(now, -120);
    const butlerUpdatedAt = isoOffsetMinutes(now, -6);
    const butlerPayload = {
      ...templatePayload,
      id: GLIMMER_FIXTURE_IDS.butlerThreadId,
      projectId,
      title: "常驻管家",
      providerInstanceId: "claudeAgent",
      modelSelection: opusHighModel,
      worktreePath: resolvedWorkspaceRoot,
      assistantProfile: {
        kind: "butler",
        preset: "butler",
        avatarPreset: "butler",
        role: "常驻管家",
        instructions: "汇总各项目会话进度、审批待办和后台任务状态。",
        allowDelegation: true,
      },
      lineage: {
        parentThreadId: null,
        relationshipToParent: null,
        rootThreadId: GLIMMER_FIXTURE_IDS.butlerThreadId,
      },
      createdAt: butlerCreatedAt,
      updatedAt: butlerUpdatedAt,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      snoozedUntil: null,
      snoozedAt: null,
      deletedAt: null,
    };
    upsertV2Thread.run(
      GLIMMER_FIXTURE_IDS.butlerThreadId,
      projectId,
      "常驻管家",
      "claudeAgent",
      "claudeAgent",
      "full-access",
      "default",
      butlerCreatedAt,
      butlerUpdatedAt,
      null,
      JSON.stringify(butlerPayload),
    );
    insertMessageAndTurnItem({
      messageId: "glimmer-butler-msg-user",
      threadId: GLIMMER_FIXTURE_IDS.butlerThreadId,
      runId: null,
      nodeId: null,
      role: "user",
      text: "帮我看下今天有哪些任务卡住了，哪些已经做完？",
      ordinal: 1,
      createdAt: isoOffsetMinutes(now, -9),
    });
    insertMessageAndTurnItem({
      messageId: "glimmer-butler-msg-assistant",
      threadId: GLIMMER_FIXTURE_IDS.butlerThreadId,
      runId: null,
      nodeId: null,
      role: "assistant",
      text: "目前有 1 项待你批准（补齐手机操控脱敏护栏，需要运行 `vp run check:changed`），1 个主会话正在修复窄屏底栏额度条并派给 Codex 核对发布脚本，2 个定时巡检任务运行正常。",
      ordinal: 2,
      createdAt: butlerUpdatedAt,
    });

    const specialistFixtures = [
      {
        id: GLIMMER_FIXTURE_IDS.specialistAssistantIds[0],
        title: "代码开发",
        preset: "development",
        role: "代码开发",
        instructions: "负责独立模块开发、修 bug、写测试和代码重构。",
        provider: "codex",
        model: "gpt-5.4",
        updatedDeltaMinutes: -18,
        lastUser: "帮我检查一下移动端测试环境有没有漏配 jsdom。",
        lastAssistant: "已核对完测试配置，渲染测试都带了 jsdom 标注，可以直接跑单测。",
      },
      {
        id: GLIMMER_FIXTURE_IDS.specialistAssistantIds[1],
        title: "写作",
        preset: "writing",
        role: "写作",
        instructions: "负责中文论文、实验报告、更新日志和对外文案润色。",
        provider: "claudeAgent",
        model: "claude-opus-4-6",
        updatedDeltaMinutes: -65,
        lastUser: "把这次手机端改版的更新日志写成给用户看的简单中文。",
        lastAssistant: "草稿已整理成 3 条要点：侧栏抽屉导航、常驻额度条与一步批准体验。",
      },
      {
        id: GLIMMER_FIXTURE_IDS.specialistAssistantIds[2],
        title: "PPT 助手",
        preset: "slides",
        role: "PPT 助手",
        instructions: "负责汇报提纲、页面排版和演示文稿溢出检查。",
        provider: "antigravity",
        model: "gemini-4-neon",
        updatedDeltaMinutes: -130,
        lastUser: "组会汇报 10 页大纲帮我按结论先行排一下。",
        lastAssistant: "已按「背景—核心实验—误差分析—下周计划」排好 10 页结构。",
      },
      {
        id: GLIMMER_FIXTURE_IDS.specialistAssistantIds[3],
        title: "情报员",
        preset: "intelligence",
        role: "情报员",
        instructions: "负责查最新接口文档、版本变更和对比调研。",
        provider: "antigravity",
        model: "gemini-4-neon",
        updatedDeltaMinutes: -310,
        lastUser: "查下 Expo 最新版的原生侧滑手势和阴影支持。",
        lastAssistant: "已核对官方文档，推荐直接用 React Native 阴影加 Reanimated 平滑过渡。",
      },
      {
        id: GLIMMER_FIXTURE_IDS.specialistAssistantIds[4],
        title: "科研助理",
        preset: "research",
        role: "科研助理",
        instructions: "负责整理文献摘要、实验数据对比和复现笔记。",
        provider: "claudeAgent",
        model: "claude-sonnet-4-6",
        updatedDeltaMinutes: -22 * 60,
        lastUser: "把最近三篇基线模型的对比指标整理成一张表。",
        lastAssistant: "三篇论文的精度、时延与显存占用已按统一数据集口径汇总完成。",
      },
      {
        id: GLIMMER_FIXTURE_IDS.specialistAssistantIds[5],
        title: "设计与调研",
        preset: "design",
        role: "设计与调研",
        instructions: "负责页面配色、信息层级、视觉规范和交互细节核对。",
        provider: "antigravity",
        model: "gemini-4-neon",
        updatedDeltaMinutes: -28 * 60,
        lastUser: "核对一下浅色和深色主题下的边框透明度与字号层级。",
        lastAssistant: "已对照第三版设计变量完成全部页面字号、圆角和对比度核验。",
      },
    ] as const;

    for (const assistant of specialistFixtures) {
      const createdAt = isoOffsetMinutes(now, assistant.updatedDeltaMinutes - 60);
      const updatedAt = isoOffsetMinutes(now, assistant.updatedDeltaMinutes);
      const modelSelection = { instanceId: assistant.provider, model: assistant.model };
      const payload = {
        ...templatePayload,
        id: assistant.id,
        projectId,
        title: assistant.title,
        providerInstanceId: assistant.provider,
        modelSelection,
        worktreePath: resolvedWorkspaceRoot,
        assistantProfile: {
          kind: "assistant",
          preset: assistant.preset,
          avatarPreset: assistant.preset,
          role: assistant.role,
          instructions: assistant.instructions,
          allowDelegation: true,
        },
        lineage: {
          parentThreadId: null,
          relationshipToParent: null,
          rootThreadId: assistant.id,
        },
        createdAt,
        updatedAt,
        archivedAt: null,
        settledOverride: null,
        settledAt: null,
        snoozedUntil: null,
        snoozedAt: null,
        deletedAt: null,
      };
      upsertV2Thread.run(
        assistant.id,
        projectId,
        assistant.title,
        assistant.provider,
        assistant.provider,
        "full-access",
        "default",
        createdAt,
        updatedAt,
        null,
        JSON.stringify(payload),
      );
      insertMessageAndTurnItem({
        messageId: `${assistant.id}-msg-user`,
        threadId: assistant.id,
        runId: null,
        nodeId: null,
        role: "user",
        text: assistant.lastUser,
        ordinal: 1,
        createdAt: isoOffsetMinutes(now, assistant.updatedDeltaMinutes - 5),
      });
      insertMessageAndTurnItem({
        messageId: `${assistant.id}-msg-assistant`,
        threadId: assistant.id,
        runId: null,
        nodeId: null,
        role: "assistant",
        text: assistant.lastAssistant,
        ordinal: 2,
        createdAt: updatedAt,
      });
    }

    // 5. Scheduled tasks (phone-12-schedule); nextRunAt stays hours ahead so the fixture server won't fire mid-capture.
    const upsertScheduledTask = database.prepare(`
      INSERT OR REPLACE INTO scheduled_tasks (
        task_id, title, prompt, enabled, schedule_json, project_id, thread_id,
        workspace_strategy_json, model_selection_json, runtime_mode, interaction_mode,
        created_by, creation_source, created_at, updated_at, next_run_at,
        last_run_at, last_run_status, last_run_error, run_count, thread_mode
      ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, 'full-access', 'default', 'user', 'mobile', ?, ?, ?, ?, ?, ?, ?, 'new_thread')
    `);

    const scheduledFixtures = [
      {
        id: GLIMMER_FIXTURE_IDS.scheduledTaskIds[0],
        title: "微光项目巡检守望",
        prompt: "检查各分支构建状态与未处理告警",
        enabled: 1,
        schedule: { type: "interval", everyMs: 15 * 60_000 },
        modelSelection: { instanceId: "antigravity", model: "gemini-4-neon" },
        nextRunAt: isoOffsetMinutes(now, 180),
        lastRunAt: isoOffsetMinutes(now, -10),
        lastRunStatus: "succeeded",
        lastRunError: null,
        runCount: 7,
      },
      {
        id: GLIMMER_FIXTURE_IDS.scheduledTaskIds[1],
        title: "晚间论文进度与文献简报",
        prompt: "整理今日实验笔记与新增参考文献摘要",
        enabled: 1,
        schedule: { type: "fixed_time", timeOfDay: "21:00" },
        modelSelection: { instanceId: "claudeAgent", model: "claude-sonnet-4-6" },
        nextRunAt: isoOffsetMinutes(now, 360),
        lastRunAt: isoOffsetMinutes(now, -24 * 60),
        lastRunStatus: "failed",
        lastRunError: "网络超时",
        runCount: 7,
      },
      {
        id: GLIMMER_FIXTURE_IDS.scheduledTaskIds[2],
        title: "依赖更新与安全检查",
        prompt: "检查过时依赖与已知安全漏洞",
        enabled: 0,
        schedule: { type: "fixed_time", timeOfDay: "09:00", weekdays: [1] },
        modelSelection: { instanceId: "codex", model: "gpt-5.4" },
        nextRunAt: null,
        lastRunAt: isoOffsetMinutes(now, -48 * 60),
        lastRunStatus: "succeeded",
        lastRunError: null,
        runCount: 4,
      },
    ] as const;

    for (const task of scheduledFixtures) {
      upsertScheduledTask.run(
        task.id,
        task.title,
        task.prompt,
        task.enabled,
        JSON.stringify(task.schedule),
        projectId,
        JSON.stringify({ type: "root" }),
        JSON.stringify(task.modelSelection),
        isoOffsetMinutes(now, -7 * 24 * 60),
        isoOffsetMinutes(now, -10),
        task.nextRunAt,
        task.lastRunAt,
        task.lastRunStatus,
        task.lastRunError,
        task.runCount,
      );
    }

    database.exec("COMMIT");
    return {
      environmentId: input.environmentId,
      projectId,
      doneThreadId,
      approvalThreadId,
      runningThreadId: GLIMMER_FIXTURE_IDS.runningThreadId,
      subtaskChildThreadId: GLIMMER_FIXTURE_IDS.subtaskChildThreadId,
      doneSubtaskChildThreadId: GLIMMER_FIXTURE_IDS.doneSubtaskChildThreadId,
      archivedThreadId: GLIMMER_FIXTURE_IDS.archivedThreadId,
      butlerThreadId: GLIMMER_FIXTURE_IDS.butlerThreadId,
      specialistAssistantIds: [...GLIMMER_FIXTURE_IDS.specialistAssistantIds],
      scheduledTaskIds: [...GLIMMER_FIXTURE_IDS.scheduledTaskIds],
    };
  } catch (error) {
    try {
      database.exec("ROLLBACK");
    } catch {}
    throw error;
  } finally {
    database.close();
  }
}

export type DrawerPrimaryTarget = "overview" | "assistants";
export type DrawerMoreTarget =
  | "discussionRoom"
  | "usage"
  | "fileTransfer"
  | "scheduledTasks"
  | "workflows"
  | "systemMetrics"
  | "pullRequests"
  | "issues";

export const DRAWER_UI_LABELS = {
  drawerButton: /^(打开侧栏抽屉|打开侧栏导航|显示侧边栏|Open sidebar drawer|Show sidebar)$/,
  moreToggle: /^(更多|More)$/,
  primary: {
    overview: /^(总览|Overview)(?:[，,\s].*)?$/,
    assistants: /^(助手|Assistants)$/,
  } satisfies Record<DrawerPrimaryTarget, RegExp>,
  more: {
    discussionRoom: /(?:^|,\s*)(群聊|Group chat)$/,
    usage: /(?:^|,\s*)(用量|Usage)$/,
    fileTransfer: /(?:^|,\s*)(互传|Transfer)$/,
    scheduledTasks: /(?:^|,\s*)(定时|Schedule)$/,
    workflows: /(?:^|,\s*)(工作流|Workflows)$/,
    systemMetrics: /(?:^|,\s*)(性能|Metrics)$/,
    pullRequests: /(?:^|,\s*)(拉取请求|Pull requests)$/,
    issues: /(?:^|,\s*)(议题|Issues)$/,
  } satisfies Record<DrawerMoreTarget, RegExp>,
  quotaBar: /订阅额度|Subscription quota/i,
  quotaClose: /^(关闭|Close)$/i,
  modelPill: /^(切换模型|Switch model)/i,
  butlerEntry: /常驻管家|Resident Butler|Butler/i,
} as const;

export interface GlimmerScreenSpec {
  readonly name: string;
  /** Launch the app home screen (Overview list). */
  readonly home?: boolean;
  /** Open a top-level item from the v3 sidebar drawer. */
  readonly drawer?: DrawerPrimaryTarget;
  /** Expand "更多 / More" in the drawer and tap one of the 2×4 sub-page tiles. */
  readonly drawerMore?: DrawerMoreTarget;
  /** Open the screen directly via glimmer:// deep link (also acts as fallback when drawer tap misses). */
  readonly url?: string;
  /** Extra screenshots after scrolling the page up this many times. */
  readonly scrolls?: number;
  readonly afterCapture?: (udid: string, capture: (name: string) => Promise<void>) => Promise<void>;
}

const inTopLeftBand = (node: UiNode, size: { width: number; height: number }) =>
  node.frame.y < size.height * 0.22 && node.frame.x < size.width * 0.35;
const inTopBand = (node: UiNode, size: { height: number }) => node.frame.y < size.height * 0.22;
const inBottomBand = (node: UiNode, size: { height: number }) => node.frame.y > size.height * 0.6;

async function openDrawerFromCurrentScreen(udid: string): Promise<boolean> {
  const tapped =
    (await tapLabel(udid, DRAWER_UI_LABELS.drawerButton, inTopLeftBand)) ||
    (await tapLabel(udid, DRAWER_UI_LABELS.drawerButton));
  if (!tapped) return false;
  await delay(1_500);
  return true;
}

export function buildGlimmerScreens(
  fixtures: GlimmerFixtureContext,
): ReadonlyArray<GlimmerScreenSpec> {
  const { environmentId, doneThreadId, approvalThreadId, runningThreadId, butlerThreadId } =
    fixtures;

  return [
    {
      name: "phone-04-overview-list",
      home: true,
      scrolls: 1,
    },
    {
      name: "phone-04-overview-board",
      url: "overview/board",
      scrolls: 1,
    },
    {
      name: "phone-05-drawer",
      home: true,
      afterCapture: async (udid, capture) => {
        if (!(await openDrawerFromCurrentScreen(udid))) {
          throw new Error("could not find drawer menu button on overview");
        }
        await capture("phone-05-drawer");
        const expanded = await tapLabel(udid, DRAWER_UI_LABELS.moreToggle);
        if (!expanded) {
          throw new Error("could not find '更多 / More' toggle inside sidebar drawer");
        }
        await delay(1_200);
        await capture("phone-05-drawer-more");
      },
    },
    {
      name: "phone-01-thread-running",
      url: `threads/${environmentId}/${runningThreadId}`,
      scrolls: 1,
    },
    {
      name: "phone-02-thread-done",
      url: `threads/${environmentId}/${doneThreadId}`,
      scrolls: 1,
      afterCapture: async (udid, capture) => {
        // Tap permanent quota bar to open the subscription quota detail sheet (手机-额度详情).
        const openedQuota = await tapLabel(udid, DRAWER_UI_LABELS.quotaBar);
        if (openedQuota) {
          await delay(1_800);
          await capture("phone-quota-detail");
          await tapLabel(udid, DRAWER_UI_LABELS.quotaClose);
          await delay(1_000);
        }
        // Tap model pill in header to open model picker without accidentally tapping message text.
        const openedModel =
          (await tapLabel(udid, DRAWER_UI_LABELS.modelPill)) ||
          (await tapLabel(udid, /GPT|Claude|Codex|Gemini|Sol|Opus|Sonnet/, inTopBand));
        if (openedModel) {
          await delay(2_000);
          await capture("model-picker");
          const size = screenSize(await describeUi(udid));
          await swipeUp(udid, size);
          await delay(1_200);
          await capture("model-picker-scrolled");
        }
      },
    },
    {
      name: "phone-03-approval",
      url: `threads/${environmentId}/${approvalThreadId}`,
    },
    {
      name: "phone-06-appearance",
      url: "settings/appearance",
      scrolls: 1,
    },
    {
      name: "phone-07-assistants",
      drawer: "assistants",
      url: "assistants",
      scrolls: 1,
    },
    {
      name: "phone-08-assistant-chat",
      url: `assistants/chat/${environmentId}/${butlerThreadId}/${butlerThreadId}`,
      scrolls: 1,
    },
    {
      name: "phone-09-group-chat",
      drawerMore: "discussionRoom",
      url: `assistants/rooms/${environmentId}`,
      scrolls: 1,
    },
    {
      name: "phone-10-usage",
      drawerMore: "usage",
      url: "settings/usage",
      scrolls: 2,
    },
    {
      name: "phone-11-transfer",
      drawerMore: "fileTransfer",
      url: "file-transfer",
      scrolls: 1,
    },
    {
      name: "phone-12-schedule",
      drawerMore: "scheduledTasks",
      url: "settings/scheduled-tasks",
      scrolls: 1,
    },
    {
      name: "phone-13-workflows",
      drawerMore: "workflows",
    },
    {
      name: "phone-14-metrics",
      drawerMore: "systemMetrics",
      url: "system-metrics",
      scrolls: 1,
    },
    {
      name: "thread-composer",
      url: `threads/${environmentId}/${doneThreadId}`,
      afterCapture: async (udid, capture) => {
        const nodes = await describeUi(udid);
        const size = screenSize(nodes);
        const field = nodes
          .filter(
            (node) => /TextField|TextView|TextArea/i.test(node.type) && inBottomBand(node, size),
          )
          .toSorted((a, b) => b.frame.y - a.frame.y)[0];
        if (field) {
          await tapNode(udid, field);
          await delay(2_000);
          await capture("thread-keyboard");
        }
      },
    },
    { name: "new-task", url: "new", scrolls: 1 },
    { name: "settings", url: "settings", scrolls: 3 },
    { name: "settings-provider-accounts", url: "settings/provider-accounts", scrolls: 1 },
    { name: "settings-quota-pool", url: "settings/quota-pool", scrolls: 1 },
    { name: "settings-notifications", url: "settings/notifications", scrolls: 1 },
    { name: "settings-environments", url: "settings/environments" },
    { name: "settings-language", url: "settings/language" },
    { name: "settings-about", url: "settings/about" },
    { name: "connections", url: "connections" },
  ];
}

async function navigateToScreen(udid: string, screen: GlimmerScreenSpec): Promise<void> {
  if (screen.drawer || screen.drawerMore) {
    await openApp(udid, null);
    await delay(6_000);
    await dismissSystemPrompts(udid);
    const openedDrawer = await openDrawerFromCurrentScreen(udid);
    if (openedDrawer) {
      if (screen.drawer) {
        const tapped = await tapLabel(udid, DRAWER_UI_LABELS.primary[screen.drawer]);
        if (tapped) {
          await delay(3_500);
          return;
        }
      } else if (screen.drawerMore) {
        const expanded = await tapLabel(udid, DRAWER_UI_LABELS.moreToggle);
        if (expanded) {
          await delay(1_200);
          const tapped = await tapLabel(udid, DRAWER_UI_LABELS.more[screen.drawerMore]);
          if (tapped) {
            await delay(3_500);
            return;
          }
        }
      }
    }
    if (screen.url) {
      log(`drawer navigation fallback to deep link ${screen.url} for ${screen.name}`);
      await openApp(udid, screen.url);
      await delay(6_500);
      await dismissSystemPrompts(udid);
      return;
    }
    throw new Error(
      `could not navigate via sidebar drawer to ${screen.drawer ?? screen.drawerMore}`,
    );
  }

  if (screen.home) {
    await openApp(udid, null);
    await delay(6_500);
    await dismissSystemPrompts(udid);
    return;
  }

  if (screen.url) {
    await openApp(udid, screen.url);
    await delay(6_500);
    await dismissSystemPrompts(udid);
  }
}

async function captureAppearance(
  udid: string,
  appearance: "light" | "dark",
  directory: string,
  list: ReadonlyArray<GlimmerScreenSpec>,
  failures: string[],
): Promise<void> {
  await NodeFSP.mkdir(directory, { recursive: true });
  await simctl(["ui", udid, "appearance", appearance]);
  let index = 0;
  const capture = async (name: string) => {
    index += 1;
    const base = NodePath.join(directory, `${String(index).padStart(2, "0")}-${name}`);
    await simctl(["io", udid, "screenshot", "--type=png", `${base}.png`]);
    await describeUi(udid, `${base}.ui.json`);
  };

  for (const screen of list) {
    try {
      await navigateToScreen(udid, screen);
      // phone-05-drawer captures both drawer states inside `afterCapture` after opening the drawer.
      if (screen.name !== "phone-05-drawer") {
        await capture(screen.name);
      }
      for (let scroll = 1; scroll <= (screen.scrolls ?? 0); scroll += 1) {
        const size = screenSize(await describeUi(udid));
        await swipeUp(udid, size);
        await delay(1_500);
        await capture(`${screen.name}-scroll${scroll}`);
      }
      if (screen.afterCapture) await screen.afterCapture(udid, capture);
    } catch (error) {
      const message = `${appearance}/${screen.name}: ${error instanceof Error ? error.message : String(error)}`;
      log(`FAILED ${message}`);
      failures.push(message);
      await capture(`${screen.name}-failed`).catch(() => undefined);
    }
  }
}

async function captureDevice(
  model: string,
  pairingUrl: (host: string) => Promise<string>,
  list: ReadonlyArray<GlimmerScreenSpec>,
  failures: string[],
): Promise<void> {
  const deviceDirectory = NodePath.join(OUTPUT, model.replaceAll(/[^\w.-]+/g, "-"));
  const setupDirectory = NodePath.join(deviceDirectory, "setup");
  await NodeFSP.mkdir(setupDirectory, { recursive: true });
  const udid = await createSimulator(model);
  try {
    await bootInChinese(udid);
    await simctl(["ui", udid, "appearance", "light"]);
    await simctl(["install", udid, APP_PATH]);
    await simctl(["privacy", udid, "grant", "all", BUNDLE_ID], true);
    const setupShot = async (name: string) => {
      await simctl([
        "io",
        udid,
        "screenshot",
        "--type=png",
        NodePath.join(setupDirectory, `${name}.png`),
      ]);
      await describeUi(udid, NodePath.join(setupDirectory, `${name}.ui.json`));
    };

    log(`${model}: first launch`);
    await simctl(["launch", udid, BUNDLE_ID]);
    await delay(10_000);
    await setupShot("01-first-launch");
    await dismissSystemPrompts(udid);

    // A cold fixture server can take longer than the app's 10 s endpoint timeout on a busy
    // runner, and loopback is not always reachable from the simulator: retry other hosts.
    let paired = false;
    for (const [attempt, host] of pairingHosts().entries()) {
      log(`${model}: pairing through ${host}`);
      await openApp(udid, null);
      await delay(5_000);
      const link = `connections/new?pairingUrl=${encodeURIComponent(await pairingUrl(host))}&autoConnect=1`;
      await simctl(["openurl", udid, `${SCHEME}://${link}`]);
      await delay(4_000);
      await dismissSystemPrompts(udid);
      await setupShot(`02-pairing-${attempt + 1}`);
      paired = await waitForPairing(udid, 30_000);
      await setupShot(`03-paired-${attempt + 1}`);
      if (paired) break;
    }
    if (!paired) failures.push(`${model}: could not pair with the fixture server`);

    for (const appearance of APPEARANCES) {
      log(`${model}: capturing ${appearance}`);
      await captureAppearance(
        udid,
        appearance,
        NodePath.join(deviceDirectory, appearance),
        list,
        failures,
      );
    }
  } finally {
    await simctl(["shutdown", udid], true);
    await simctl(["delete", udid], true);
  }
}

async function main(): Promise<void> {
  if (!APP_PATH) throw new Error("Set GLIMMER_APP_PATH to the simulator .app to capture.");
  await NodeFSP.mkdir(OUTPUT, { recursive: true });
  const rootDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "glimmer-shots-"));
  const servers: NodeChildProcess.ChildProcess[] = [];
  const failures: string[] = [];
  let quotaServer: GlimmerQuotaFixtureServer | null = null;
  try {
    const selectedEnvironments = SHOWCASE_ENVIRONMENTS.slice(0, 1);
    const primarySpec = selectedEnvironments[0];
    if (!primarySpec) throw new Error("No showcase environment configured.");

    quotaServer = await startGlimmerQuotaFixtureServer();
    log(`quota fixture server listening at ${quotaServer.baseUrl}`);
    await seedGlimmerShowcasePreBootFiles({
      baseDir: NodePath.join(rootDir, "environments", primarySpec.id),
      quotaBaseUrl: quotaServer.baseUrl,
    });

    log("starting the fixture server");
    const [environment] = await startShowcaseEnvironments(
      rootDir,
      (server) => servers.push(server),
      selectedEnvironments,
    );
    if (!environment) throw new Error("The fixture server did not start.");

    // Wait until startup migrations and legacy V1→V2 imports finish before reading/seeding statev2.sqlite.
    const warmStarted = Date.now();
    const warm = await waitForShowcaseServerReady(environment.port);
    log(`fixture endpoint answered ${warm.status} in ${Date.now() - warmStarted} ms`);

    const dbPath = NodePath.join(environment.baseDir, "userdata", "statev2.sqlite");
    const fixtures = seedGlimmerShowcaseExtras({
      dbPath,
      environmentId: environment.environmentId,
    });
    log(
      `seeded Glimmer v3 extra fixtures in project=${fixtures.projectId} (done=${fixtures.doneThreadId}, running=${fixtures.runningThreadId}, approval=${fixtures.approvalThreadId}, archived=${fixtures.archivedThreadId}, butler=${fixtures.butlerThreadId}, specialists=${fixtures.specialistAssistantIds.length}, scheduled=${fixtures.scheduledTaskIds.length})`,
    );

    const pairingUrl = async (host: string) =>
      buildShowcasePairingUrl(
        host,
        environment.port,
        await issuePairingCredential(environment.baseDir),
      );
    const list = buildGlimmerScreens(fixtures);
    for (const model of DEVICES) {
      try {
        await captureDevice(model, pairingUrl, list, failures);
      } catch (error) {
        const message = `${model}: ${error instanceof Error ? error.message : String(error)}`;
        log(`FAILED ${message}`);
        failures.push(message);
      }
    }
  } finally {
    await Promise.all(servers.map((server) => stopProcess(server)));
    await quotaServer?.close();
    await NodeFSP.rm(rootDir, { recursive: true, force: true });
    await NodeFSP.writeFile(
      NodePath.join(OUTPUT, "failures.txt"),
      failures.length > 0 ? `${failures.join("\n")}\n` : "none\n",
    );
  }
  if (failures.length > 0) process.exitCode = 1;
  log(failures.length > 0 ? `${failures.length} screens failed` : "all screens captured");
}

if (import.meta.main) {
  await main();
}
