#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off globalTimers:off globalDate:off globalFetch:off - Host-side simulator capture uses Node subprocess, filesystem and fetch APIs directly.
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

type Tab = "threads" | "assistants" | "board" | "usage" | "settings";

const TAB_LABELS: Record<Tab, RegExp> = {
  threads: /^(对话|会话|聊天|线程|Threads|Chats)$/,
  assistants: /^(助手|Assistants)$/,
  board: /^(看板|全景|Board)$/,
  usage: /^(额度|用量|Usage)$/,
  settings: /^(设置|Settings)$/,
};

interface Screen {
  readonly name: string;
  readonly tab?: Tab;
  readonly url?: string;
  /** Extra screenshots after scrolling the page up this many times. */
  readonly scrolls?: number;
  readonly then?: (udid: string, capture: (name: string) => Promise<void>) => Promise<void>;
}

const inBottomBand = (node: UiNode, size: { height: number }) => node.frame.y > size.height * 0.6;

function screens(environmentId: string, thread: { id: string; title: string }): Screen[] {
  const threadId = thread.id;
  return [
    {
      name: "home",
      tab: "threads",
      scrolls: 2,
      then: async (udid, capture) => {
        // Opening a thread from the list is the everyday path; the deep link below is the cold one.
        const row = new RegExp(`^${thread.title.slice(0, 16).replace(/[^\p{L}\p{N} ]/gu, ".")}`);
        if (!(await tapLabel(udid, row, (node, size) => !inBottomBand(node, size)))) {
          throw new Error("no row for the fixture thread on the home list");
        }
        await delay(3_000);
        await capture("thread-from-list");
      },
    },
    { name: "assistants", tab: "assistants", scrolls: 1 },
    { name: "board", tab: "board", scrolls: 2 },
    { name: "usage", tab: "usage", scrolls: 3 },
    { name: "settings", tab: "settings", scrolls: 4 },
    {
      name: "thread",
      url: `threads/${environmentId}/${threadId}`,
      scrolls: 1,
      then: async (udid, capture) => {
        // The composer's model chip opens the model picker.
        const opened = await tapLabel(
          udid,
          /GPT|Claude|Codex|Sol|Opus|Sonnet|模型|Model/,
          (node, size) => inBottomBand(node, size),
        );
        if (opened) {
          await delay(2_500);
          await capture("model-picker");
          const size = screenSize(await describeUi(udid));
          await swipeUp(udid, size);
          await delay(1_500);
          await capture("model-picker-scrolled");
          await simctl(["terminate", udid, BUNDLE_ID], true);
        }
      },
    },
    {
      name: "thread-composer",
      url: `threads/${environmentId}/${threadId}`,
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
    { name: "file-transfer", url: "file-transfer", scrolls: 1 },
    { name: "system-metrics", url: "system-metrics", scrolls: 1 },
    { name: "settings-usage", url: "settings/usage", scrolls: 2 },
    { name: "settings-provider-accounts", url: "settings/provider-accounts", scrolls: 1 },
    { name: "settings-quota-pool", url: "settings/quota-pool", scrolls: 1 },
    { name: "settings-appearance", url: "settings/appearance", scrolls: 1 },
    { name: "settings-notifications", url: "settings/notifications", scrolls: 1 },
    { name: "settings-navigation-tabs", url: "settings/navigation-tabs" },
    { name: "settings-environments", url: "settings/environments" },
    { name: "settings-language", url: "settings/language" },
    { name: "settings-about", url: "settings/about" },
    { name: "connections", url: "connections" },
  ];
}

async function captureAppearance(
  udid: string,
  appearance: "light" | "dark",
  directory: string,
  list: ReadonlyArray<Screen>,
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
      if (screen.tab) {
        await openApp(udid, null);
        await delay(7_000);
        await dismissSystemPrompts(udid);
        if (screen.tab !== "threads") {
          const tapped = await tapLabel(udid, TAB_LABELS[screen.tab], inBottomBand);
          if (!tapped) throw new Error(`no tab button for ${screen.tab}`);
          await delay(4_000);
        }
      } else if (screen.url) {
        await openApp(udid, screen.url);
        await delay(7_000);
        await dismissSystemPrompts(udid);
      }
      await capture(screen.name);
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
  list: ReadonlyArray<Screen>,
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
    const thread = SHOWCASE_THREADS.find((candidate) => candidate.projectId === "t3code");
    if (!thread) throw new Error("The fixture has no thread in its first project.");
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
    const list = screens(environment.environmentId, thread);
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
