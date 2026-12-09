#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off globalTimers:off globalDate:off globalFetch:off - Host-side simulator capture uses Node subprocess, filesystem, sqlite, and fetch APIs directly.
/**
 * Screenshots Glimmer's main iOS screens in light and dark against a seeded fixture server.
 * Runs on macOS CI (glimmer-ios-screens.yml). Env: GLIMMER_APP_PATH (required), GLIMMER_BUNDLE_ID,
 * GLIMMER_SHOTS_DIR, GLIMMER_SHOTS_DEVICES, GLIMMER_SHOTS_APPEARANCES.
 */

import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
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
import { SHOWCASE_ENVIRONMENTS, SHOWCASE_THREADS } from "./mobile-showcase-environment.ts";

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
  doneThreadId: "remote-command-center",
  approvalThreadId: "pocket-command-center",
  runningThreadId: "glimmer-running-v3",
  subtaskChildThreadId: "glimmer-subtask-child-v3",
  archivedThreadId: "glimmer-archived-v3",
  butlerThreadId: "glimmer-butler-v3",
} as const;

export interface GlimmerFixtureContext {
  readonly environmentId: string;
  readonly doneThreadId: string;
  readonly approvalThreadId: string;
  readonly runningThreadId: string;
  readonly butlerThreadId: string;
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
const NO_ENVIRONMENT = /^(未连接任何环境|No environments connected)$/;

/** Waits until the home leaves its empty state; stops early when the pairing form shows an error. */
async function waitForPairing(udid: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const nodes = await describeUi(udid);
    const pairing =
      findNode(nodes, NO_ENVIRONMENT) ?? findNode(nodes, /^(添加环境|Add environment)$/);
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

/** Augments the seeded V2 fixture SQLite DB with running/subtask, approval, archived, butler, and scheduled fixtures. */
export function seedGlimmerShowcaseExtras(input: {
  readonly dbPath: string;
  readonly environmentId: string;
  readonly now?: number;
}): void {
  const now = input.now ?? Date.now();
  const database = new NodeSqlite.DatabaseSync(input.dbPath, { timeout: 30_000 });
  try {
    database.exec("BEGIN IMMEDIATE");

    const templateRow = database
      .prepare(
        "SELECT payload_json, created_at, updated_at FROM orchestration_v2_projection_threads WHERE thread_id = ?",
      )
      .get(GLIMMER_FIXTURE_IDS.doneThreadId) as
      | { readonly payload_json: string; readonly created_at: string; readonly updated_at: string }
      | undefined;

    if (!templateRow) {
      throw new Error(
        `Missing V2 imported thread '${GLIMMER_FIXTURE_IDS.doneThreadId}' in ${input.dbPath}.`,
      );
    }

    const templatePayload = JSON.parse(templateRow.payload_json) as Record<string, unknown>;
    const workspaceRoot =
      typeof templatePayload.worktreePath === "string" ? templatePayload.worktreePath : null;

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
              createdBy: "agent",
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
              status: streaming ? "running" : "completed",
              title: null,
              startedAt: params.createdAt,
              completedAt: streaming ? null : params.createdAt,
              updatedAt: params.createdAt,
              type: "assistant_message",
              messageId: params.messageId,
              text: params.text,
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

    // 1. Running thread with subtasks (phone-01-thread-running)
    const runningCreatedAt = isoOffsetMinutes(now, -18);
    const runningUpdatedAt = isoOffsetMinutes(now, -1);
    const runningModel = { instanceId: "claudeAgent", model: "claude-sonnet-4-6" };
    const runningThreadPayload = {
      ...templatePayload,
      id: GLIMMER_FIXTURE_IDS.runningThreadId,
      projectId: GLIMMER_FIXTURE_IDS.projectId,
      title: "适配手机第三版界面与抽屉导航",
      providerInstanceId: "claudeAgent",
      modelSelection: runningModel,
      branch: "feat/mobile-v3",
      worktreePath: workspaceRoot,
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
      GLIMMER_FIXTURE_IDS.projectId,
      "适配手机第三版界面与抽屉导航",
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
      text: "把手机端导航改成侧栏抽屉，并补齐「更多」里的 6 个子页与主题变量。",
      ordinal: 1,
      createdAt: isoOffsetMinutes(now, -16),
    });
    insertMessageAndTurnItem({
      messageId: "glimmer-running-msg-assistant",
      threadId: GLIMMER_FIXTURE_IDS.runningThreadId,
      runId: runningRunId,
      nodeId: runningRootNodeId,
      role: "assistant",
      text: "已完成侧栏抽屉与平板分栏统一，正在并行核对用量、定时任务与电脑性能页的深浅色数值。",
      ordinal: 2,
      createdAt: runningUpdatedAt,
      streaming: true,
    });
    upsertV2Run.run(
      runningRunId,
      GLIMMER_FIXTURE_IDS.runningThreadId,
      1,
      "claudeAgent",
      "claudeAgent",
      "running",
      isoOffsetMinutes(now, -15),
      null,
      JSON.stringify({
        id: runningRunId,
        threadId: GLIMMER_FIXTURE_IDS.runningThreadId,
        ordinal: 1,
        providerInstanceId: "claudeAgent",
        modelSelection: runningModel,
        providerThreadId: null,
        userMessageId: "glimmer-running-msg-user",
        rootNodeId: runningRootNodeId,
        activeAttemptId: null,
        status: "running",
        requestedAt: isoOffsetMinutes(now, -15),
        startedAt: isoOffsetMinutes(now, -15),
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
      isoOffsetMinutes(now, -15),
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
        startedAt: isoOffsetMinutes(now, -15),
        completedAt: null,
      }),
    );

    // Delegated child thread + 2 subagent rows attached to the running thread
    const subtaskPayload = {
      ...templatePayload,
      id: GLIMMER_FIXTURE_IDS.subtaskChildThreadId,
      projectId: GLIMMER_FIXTURE_IDS.projectId,
      title: "核对用量与性能页深浅色变量",
      providerInstanceId: "codex",
      modelSelection: { instanceId: "codex", model: "gpt-5.4" },
      branch: "feat/mobile-v3",
      worktreePath: workspaceRoot,
      delegatedFrom: {
        environmentId: input.environmentId,
        threadId: GLIMMER_FIXTURE_IDS.runningThreadId,
        title: "适配手机第三版界面与抽屉导航",
      },
      lineage: {
        parentThreadId: GLIMMER_FIXTURE_IDS.runningThreadId,
        relationshipToParent: "subagent",
        rootThreadId: GLIMMER_FIXTURE_IDS.runningThreadId,
      },
      createdAt: isoOffsetMinutes(now, -10),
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
      GLIMMER_FIXTURE_IDS.projectId,
      "核对用量与性能页深浅色变量",
      "codex",
      "codex",
      "full-access",
      "default",
      isoOffsetMinutes(now, -10),
      runningUpdatedAt,
      null,
      JSON.stringify(subtaskPayload),
    );

    upsertSubagent.run(
      "glimmer-subagent-1",
      GLIMMER_FIXTURE_IDS.runningThreadId,
      runningRunId,
      runningRootNodeId,
      "gemini",
      "gemini",
      "gemini",
      null,
      "completed",
      isoOffsetMinutes(now, -14),
      isoOffsetMinutes(now, -7),
      isoOffsetMinutes(now, -7),
      JSON.stringify({
        id: "glimmer-subagent-1",
        threadId: GLIMMER_FIXTURE_IDS.runningThreadId,
        runId: runningRunId,
        parentNodeId: runningRootNodeId,
        origin: "app_owned",
        createdBy: "agent",
        driver: "gemini",
        providerInstanceId: "gemini",
        providerThreadId: null,
        childThreadId: null,
        nativeTaskRef: null,
        prompt: "检查浅色与深色设计变量是否覆盖全部主题",
        title: "检查浅色与深色设计变量",
        model: "gemini-4-neon",
        status: "completed",
        result: "已完成全部主题变量核对",
        startedAt: isoOffsetMinutes(now, -14),
        completedAt: isoOffsetMinutes(now, -7),
        updatedAt: isoOffsetMinutes(now, -7),
      }),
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
      isoOffsetMinutes(now, -10),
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
        prompt: "核对用量与性能页深浅色变量及单测覆盖",
        title: "核对用量与性能页深浅色变量",
        model: "gpt-5.4",
        status: "running",
        progress: "正在校验折线图坐标映射与测试",
        result: null,
        startedAt: isoOffsetMinutes(now, -10),
        completedAt: null,
        updatedAt: runningUpdatedAt,
      }),
    );

    // 2. Live pending command approval on pocket-command-center (phone-03-approval & phone-04-overview)
    const approvalCreatedAt = isoOffsetMinutes(now, -4);
    const approvalRunId = "glimmer-approval-run-1";
    const approvalRootNodeId = "glimmer-approval-root-node";
    const approvalReqNodeId = "glimmer-approval-req-node";
    const approvalReqId = "glimmer-approval-req-1";
    const approvalModel = { instanceId: "codex", model: "gpt-5.4" };

    upsertV2Run.run(
      approvalRunId,
      GLIMMER_FIXTURE_IDS.approvalThreadId,
      1,
      "codex",
      "codex",
      "running",
      isoOffsetMinutes(now, -8),
      null,
      JSON.stringify({
        id: approvalRunId,
        threadId: GLIMMER_FIXTURE_IDS.approvalThreadId,
        ordinal: 1,
        providerInstanceId: "codex",
        modelSelection: approvalModel,
        providerThreadId: null,
        userMessageId: `${GLIMMER_FIXTURE_IDS.approvalThreadId}-request`,
        rootNodeId: approvalRootNodeId,
        activeAttemptId: null,
        status: "running",
        requestedAt: isoOffsetMinutes(now, -8),
        startedAt: isoOffsetMinutes(now, -8),
        completedAt: null,
        checkpointId: null,
        contextHandoffId: null,
      }),
    );
    upsertV2Node.run(
      approvalRootNodeId,
      GLIMMER_FIXTURE_IDS.approvalThreadId,
      approvalRunId,
      null,
      approvalRootNodeId,
      "root_turn",
      "running",
      null,
      isoOffsetMinutes(now, -8),
      null,
      JSON.stringify({
        id: approvalRootNodeId,
        threadId: GLIMMER_FIXTURE_IDS.approvalThreadId,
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
        startedAt: isoOffsetMinutes(now, -8),
        completedAt: null,
      }),
    );
    upsertV2Node.run(
      approvalReqNodeId,
      GLIMMER_FIXTURE_IDS.approvalThreadId,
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
        threadId: GLIMMER_FIXTURE_IDS.approvalThreadId,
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
      GLIMMER_FIXTURE_IDS.approvalThreadId,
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
      GLIMMER_FIXTURE_IDS.approvalThreadId,
      approvalRunId,
      approvalReqNodeId,
      99,
      "approval_request",
      "pending",
      approvalCreatedAt,
      JSON.stringify({
        id: "glimmer-approval-turn-item-1",
        threadId: GLIMMER_FIXTURE_IDS.approvalThreadId,
        runId: approvalRunId,
        nodeId: approvalReqNodeId,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 99,
        status: "pending",
        title: "运行改动验收检查",
        startedAt: approvalCreatedAt,
        completedAt: null,
        updatedAt: approvalCreatedAt,
        type: "approval_request",
        requestId: approvalReqId,
        requestKind: "command",
        prompt: "vp run check:changed my-custom --concurrency 1",
        reason: "验证手机端第三版样式、国际化文案和组件单测",
      }),
    );

    // 3. Archived thread (for drawer "已归档" filter)
    const archivedAt = isoOffsetMinutes(now, -24 * 60);
    const archivedPayload = {
      ...templatePayload,
      id: GLIMMER_FIXTURE_IDS.archivedThreadId,
      projectId: GLIMMER_FIXTURE_IDS.projectId,
      title: "旧版底部标签栏归档记录",
      providerInstanceId: "codex",
      modelSelection: { instanceId: "codex", model: "gpt-5.4" },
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
      GLIMMER_FIXTURE_IDS.projectId,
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

    // 4. Resident Butler assistant thread (phone-07-assistants & phone-08-assistant-chat)
    const butlerCreatedAt = isoOffsetMinutes(now, -120);
    const butlerUpdatedAt = isoOffsetMinutes(now, -6);
    const butlerPayload = {
      ...templatePayload,
      id: GLIMMER_FIXTURE_IDS.butlerThreadId,
      projectId: GLIMMER_FIXTURE_IDS.projectId,
      title: "常驻管家",
      providerInstanceId: "claudeAgent",
      modelSelection: runningModel,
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
      GLIMMER_FIXTURE_IDS.projectId,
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
      text: "目前有 1 项待你批准（运行验收命令），1 个主会话正在推进第三版界面与抽屉导航，2 个定时巡检任务运行正常。",
      ordinal: 2,
      createdAt: butlerUpdatedAt,
    });

    // 5. Scheduled tasks (phone-12-schedule)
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
        id: "glimmer-sched-1",
        title: "微光项目巡检守望",
        prompt: "检查各分支构建状态与未处理告警",
        enabled: 1,
        schedule: { type: "interval", everyMs: 15 * 60_000 },
        modelSelection: { instanceId: "gemini", model: "gemini-4-neon" },
        nextRunAt: isoOffsetMinutes(now, 5),
        lastRunAt: isoOffsetMinutes(now, -10),
        lastRunStatus: "succeeded",
        lastRunError: null,
        runCount: 7,
      },
      {
        id: "glimmer-sched-2",
        title: "晚间论文进度与文献简报",
        prompt: "整理今日实验笔记与新增参考文献摘要",
        enabled: 1,
        schedule: { type: "fixed_time", timeOfDay: "21:00" },
        modelSelection: { instanceId: "claudeAgent", model: "claude-sonnet-4-6" },
        nextRunAt: isoOffsetMinutes(now, 180),
        lastRunAt: isoOffsetMinutes(now, -24 * 60),
        lastRunStatus: "failed",
        lastRunError: "网络超时",
        runCount: 7,
      },
      {
        id: "glimmer-sched-3",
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
        GLIMMER_FIXTURE_IDS.projectId,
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
  | "systemMetrics";

const DRAWER_BUTTON_LABEL = /^(打开侧栏导航|Open sidebar drawer)$/;
const DRAWER_MORE_TOGGLE_LABEL = /^(更多|More)$/;
const DRAWER_PRIMARY_LABELS: Record<DrawerPrimaryTarget, RegExp> = {
  overview: /^(总览|Overview)(\s+\d+)?$/,
  assistants: /^(助手|Assistants)$/,
};
const DRAWER_MORE_LABELS: Record<DrawerMoreTarget, RegExp> = {
  discussionRoom: /^(群聊|Group chat)$/,
  usage: /^(用量|Usage)$/,
  fileTransfer: /^(互传|Transfer)$/,
  scheduledTasks: /^(定时|Schedule)$/,
  workflows: /^(工作流|Workflows)$/,
  systemMetrics: /^(性能|Metrics)$/,
};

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
  readonly then?: (udid: string, capture: (name: string) => Promise<void>) => Promise<void>;
}

const inTopLeftBand = (node: UiNode, size: { width: number; height: number }) =>
  node.frame.y < size.height * 0.22 && node.frame.x < size.width * 0.35;
const inBottomBand = (node: UiNode, size: { height: number }) => node.frame.y > size.height * 0.6;

async function openDrawerFromCurrentScreen(udid: string): Promise<boolean> {
  const tapped =
    (await tapLabel(udid, DRAWER_BUTTON_LABEL, inTopLeftBand)) ||
    (await tapLabel(udid, DRAWER_BUTTON_LABEL));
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
      then: async (udid, capture) => {
        if (!(await openDrawerFromCurrentScreen(udid))) {
          throw new Error("could not find drawer menu button on overview");
        }
        await capture("phone-05-drawer");
        const expanded = await tapLabel(udid, DRAWER_MORE_TOGGLE_LABEL);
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
      then: async (udid, capture) => {
        // Tap permanent quota bar to open the subscription quota detail sheet (手机-额度详情).
        const openedQuota = await tapLabel(udid, /订阅额度|Subscription quota/i);
        if (openedQuota) {
          await delay(1_800);
          await capture("phone-quota-detail");
          await tapLabel(udid, /关闭订阅额度|Close subscription quota|^(关闭|Close)$/i);
          await delay(1_000);
        }
        // Tap model pill in header (or composer) to open model picker.
        const openedModel = await tapLabel(
          udid,
          /GPT|Claude|Codex|Gemini|Sol|Opus|Sonnet|模型|Model/,
        );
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
      then: async (udid, capture) => {
        const openedButler = await tapLabel(udid, /常驻管家|Resident Butler|总控管家|Butler/i);
        if (openedButler) {
          await delay(2_500);
          await capture("phone-08-assistant-chat");
          return;
        }
        await openApp(udid, `assistants/chat/${environmentId}/${butlerThreadId}/${butlerThreadId}`);
        await delay(5_500);
        await dismissSystemPrompts(udid);
        await capture("phone-08-assistant-chat");
      },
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
      then: async (udid, capture) => {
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
        const tapped = await tapLabel(udid, DRAWER_PRIMARY_LABELS[screen.drawer]);
        if (tapped) {
          await delay(3_500);
          return;
        }
      } else if (screen.drawerMore) {
        const expanded = await tapLabel(udid, DRAWER_MORE_TOGGLE_LABEL);
        if (expanded) {
          await delay(1_200);
          const tapped = await tapLabel(udid, DRAWER_MORE_LABELS[screen.drawerMore]);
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
      // phone-05-drawer captures both drawer states inside `then` after opening the drawer.
      if (screen.name !== "phone-05-drawer") {
        await capture(screen.name);
      }
      for (let scroll = 1; scroll <= (screen.scrolls ?? 0); scroll += 1) {
        const size = screenSize(await describeUi(udid));
        await swipeUp(udid, size);
        await delay(1_500);
        await capture(`${screen.name}-scroll${scroll}`);
      }
      if (screen.then) await screen.then(udid, capture);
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
  try {
    log("starting the fixture server");
    const [environment] = await startShowcaseEnvironments(
      rootDir,
      (server) => servers.push(server),
      SHOWCASE_ENVIRONMENTS.slice(0, 1),
    );
    if (!environment) throw new Error("The fixture server did not start.");
    const doneThread = SHOWCASE_THREADS.find((candidate) => candidate.projectId === "t3code");
    if (!doneThread) throw new Error("The fixture has no thread in its first project.");

    const dbPath = NodePath.join(environment.baseDir, "userdata", "statev2.sqlite");
    seedGlimmerShowcaseExtras({ dbPath, environmentId: environment.environmentId });
    log(
      "seeded Glimmer v3 extra fixtures (running, subtask, approval, archived, butler, scheduled)",
    );

    // Warm the endpoint the app checks first, so its 10 s timeout does not cover a cold start.
    const warmStarted = Date.now();
    const warm = await fetch(
      `http://127.0.0.1:${environment.port}/.well-known/t3/environment`,
    ).catch((error: unknown) => error);
    log(
      `fixture endpoint answered ${warm instanceof Response ? warm.status : String(warm)} in ${Date.now() - warmStarted} ms`,
    );
    const pairingUrl = async (host: string) =>
      buildShowcasePairingUrl(
        host,
        environment.port,
        await issuePairingCredential(environment.baseDir),
      );
    const list = buildGlimmerScreens({
      environmentId: environment.environmentId,
      doneThreadId: doneThread.id,
      approvalThreadId: GLIMMER_FIXTURE_IDS.approvalThreadId,
      runningThreadId: GLIMMER_FIXTURE_IDS.runningThreadId,
      butlerThreadId: GLIMMER_FIXTURE_IDS.butlerThreadId,
    });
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
    await NodeFSP.rm(rootDir, { recursive: true, force: true });
    await NodeFSP.writeFile(
      NodePath.join(OUTPUT, "failures.txt"),
      failures.length > 0 ? `${failures.join("\n")}\n` : "none\n",
    );
  }
  log(failures.length > 0 ? `${failures.length} screens failed` : "all screens captured");
}

if (import.meta.main) {
  await main();
}
