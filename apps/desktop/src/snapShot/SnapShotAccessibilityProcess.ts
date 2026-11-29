// @effect-diagnostics globalTimers:off -- Helper timeouts run at child-process callback boundaries outside Effect fibers.
// @effect-diagnostics nodeBuiltinImport:off -- This desktop-only helper owns a Node child process.

import * as NodeChildProcess from "node:child_process";

import type {
  CapturedWindowAccessibilityContext,
  SnapShotAccessibilityRequest,
} from "./SnapShotAccessibility.ts";

const START_TIMEOUT_MS = 1_000;
const RESULT_TIMEOUT_MS = 4_000;
const STANDBY_IDLE_COOL_MS = 60_000;
const SNAPSHOT_HELPER_EXEC_ARGV = ["--max-old-space-size=64"];

export type AccessibilityRead = {
  readonly started: Promise<void>;
  readonly result: Promise<CapturedWindowAccessibilityContext | undefined>;
};

export type AccessibilityProcess = {
  readonly alive: boolean;
  readonly read: (request: SnapShotAccessibilityRequest) => AccessibilityRead;
  readonly close: () => void;
};

export type AccessibilityProcessPool = {
  readonly warm: () => void;
  readonly cool: () => void;
  readonly read: (request: SnapShotAccessibilityRequest) => AccessibilityRead;
  readonly close: () => void;
};

type AccessibilityMessage =
  | "ready"
  | "started"
  | { readonly type: "result"; readonly context?: CapturedWindowAccessibilityContext };

const completedRead = (context?: CapturedWindowAccessibilityContext): AccessibilityRead => ({
  started: Promise.resolve(),
  result: Promise.resolve(context),
});

const unavailableProcess = (): AccessibilityProcess => ({
  alive: false,
  read: () => completedRead(),
  close: () => undefined,
});

export function startSnapShotAccessibilityProcess(workerPath: string): AccessibilityProcess {
  let worker: NodeChildProcess.ChildProcess;
  try {
    worker = NodeChildProcess.fork(workerPath, ["read"], {
      // Electron's default macOS Helper executable lacks the main app's Accessibility grant.
      execPath: process.execPath,
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: "1",
      },
      execArgv: SNAPSHOT_HELPER_EXEC_ARGV,
      stdio: ["ignore", "ignore", "inherit", "ipc"],
    });
  } catch {
    return unavailableProcess();
  }

  let ready = false;
  let request: SnapShotAccessibilityRequest | undefined;
  let startedResolve: (() => void) | undefined;
  let resultResolve: ((value: CapturedWindowAccessibilityContext | undefined) => void) | undefined;
  let startTimeout: ReturnType<typeof setTimeout> | undefined;
  let resultTimeout: ReturnType<typeof setTimeout> | undefined;
  let settled = false;
  let settledContext: CapturedWindowAccessibilityContext | undefined;

  const clearTimers = () => {
    if (startTimeout) clearTimeout(startTimeout);
    if (resultTimeout) clearTimeout(resultTimeout);
  };
  const finish = (context?: CapturedWindowAccessibilityContext) => {
    if (settled) return;
    settled = true;
    settledContext = context;
    clearTimers();
    startedResolve?.();
    resultResolve?.(context);
    worker.kill();
  };
  const sendRequest = () => {
    if (!ready || !request || settled) return;
    startTimeout ??= setTimeout(() => finish(), START_TIMEOUT_MS);
    startTimeout.unref();
    try {
      worker.send(request, (error) => {
        if (error) finish();
      });
    } catch {
      finish();
    }
  };

  worker.on("message", (rawMessage) => {
    const message = rawMessage as AccessibilityMessage;
    if (message === "ready") {
      ready = true;
      sendRequest();
    } else if (message === "started") {
      if (startTimeout) clearTimeout(startTimeout);
      startedResolve?.();
    } else {
      finish(message.context);
    }
  });
  worker.once("error", () => finish());
  worker.once("exit", () => finish());

  return {
    get alive() {
      return !settled;
    },
    read: (nextRequest) => {
      if (settled) return completedRead(settledContext);
      request = nextRequest;
      const started = Promise.withResolvers<void>();
      const result = Promise.withResolvers<CapturedWindowAccessibilityContext | undefined>();
      startedResolve = started.resolve;
      resultResolve = result.resolve;
      resultTimeout = setTimeout(() => finish(), RESULT_TIMEOUT_MS);
      resultTimeout.unref();
      sendRequest();
      return { started: started.promise, result: result.promise };
    },
    close: () => finish(),
  };
}

export function makeSnapShotAccessibilityProcessPool(
  workerPath: string,
  idleCoolMs = STANDBY_IDLE_COOL_MS,
): AccessibilityProcessPool {
  let standby: AccessibilityProcess | undefined;
  const active = new Set<AccessibilityProcess>();
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;

  const clearIdleTimer = () => {
    if (idleTimer !== undefined) {
      clearTimeout(idleTimer);
      idleTimer = undefined;
    }
  };
  const cool = () => {
    clearIdleTimer();
    standby?.close();
    standby = undefined;
  };
  const scheduleIdleCool = () => {
    clearIdleTimer();
    if (idleCoolMs <= 0) return;
    idleTimer = setTimeout(() => {
      idleTimer = undefined;
      if (active.size > 0) return;
      cool();
    }, idleCoolMs);
    idleTimer.unref?.();
  };
  const warm = () => {
    if (closed || standby?.alive) return;
    standby = startSnapShotAccessibilityProcess(workerPath);
    scheduleIdleCool();
  };

  return {
    warm,
    cool,
    read: (request) => {
      if (closed) return completedRead();
      clearIdleTimer();
      const workerProcess = standby?.alive
        ? standby
        : startSnapShotAccessibilityProcess(workerPath);
      standby = undefined;
      warm();
      active.add(workerProcess);
      const read = workerProcess.read(request);
      void read.result.then(
        () => {
          active.delete(workerProcess);
          if (active.size === 0 && standby?.alive) scheduleIdleCool();
        },
        () => {
          active.delete(workerProcess);
          if (active.size === 0 && standby?.alive) scheduleIdleCool();
        },
      );
      return read;
    },
    close: () => {
      if (closed) return;
      closed = true;
      cool();
      for (const workerProcess of active) workerProcess.close();
      active.clear();
    },
  };
}
