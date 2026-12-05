// @effect-diagnostics cryptoRandomUUIDInEffect:off
// @effect-diagnostics cryptoRandomUUID:off
// @effect-diagnostics globalDate:off
// @effect-diagnostics globalFetch:off
// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, describe, expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as Pty from "@t3tools/shared/PtyAdapter";
import type { HookCallback, SDKMessage, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import {
  makeClaudeTerminalQueryFactory,
  type ClaudeTerminalQueryRuntime,
} from "./ClaudeTerminalQuery.ts";

const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const close of cleanup.splice(0).reverse()) close();
});

function prompts() {
  const values: SDKUserMessage[] = [];
  let notify: (() => void) | undefined;
  let closed = false;
  return {
    offer(content: SDKUserMessage["message"]["content"]) {
      const uuid = crypto.randomUUID();
      values.push({
        type: "user",
        session_id: "",
        parent_tool_use_id: null,
        uuid,
        message: { role: "user", content },
      });
      notify?.();
      return uuid;
    },
    [Symbol.asyncIterator]() {
      return {
        async next(): Promise<IteratorResult<SDKUserMessage>> {
          for (;;) {
            if (closed || values.length > 0) break;
            await new Promise<void>((resolve) => {
              notify = resolve;
            });
          }
          const value = values.shift();
          return value ? { done: false, value } : { done: true, value: undefined };
        },
        async return(): Promise<IteratorResult<SDKUserMessage>> {
          closed = true;
          notify?.();
          return { done: true, value: undefined };
        },
      };
    },
  };
}

async function nextResult(query: ClaudeTerminalQueryRuntime) {
  const messages: SDKMessage[] = [];
  for (;;) {
    const next = await query.next();
    if (next.done) throw new Error("The query closed before its result.");
    const message = next.value;
    messages.push(message);
    if (message.type === "result") return { result: message, messages };
  }
}

async function fixture(
  failStart = false,
  rejectSpawn = false,
  finishWithSteering = false,
  ignoreGracefulKill = false,
) {
  const root = NodeFS.realpathSync(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-tui-runtime-test-")),
  );
  cleanup.push(() => NodeFS.rmSync(root, { recursive: true, force: true }));
  for (const dir of ["home/.claude/projects/fake", "workspace", "tmp"])
    NodeFS.mkdirSync(NodePath.join(root, dir), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(root, ".t3-claude-tui-sandbox"), "1\n");
  const session = crypto.randomUUID();
  const transcript = NodePath.join(root, "home/.claude/projects/fake", `${session}.jsonl`);
  NodeFS.writeFileSync(transcript, "");
  const tracking = { started: 0, active: 0 };
  const trackAgent = () => {
    tracking.started++;
    tracking.active++;
    return () => {
      tracking.active--;
    };
  };
  const spawns: Pty.PtySpawnInput[] = [];
  const kills: number[] = [];
  const signals: Array<string | undefined> = [];
  const drains: Array<() => Promise<void>> = [];
  const submitted = Promise.withResolvers<void>();
  const approvals: unknown[] = [];
  let activeHook = "";
  const append = (row: object) =>
    NodeFS.appendFileSync(
      transcript,
      JSON.stringify({
        // oxlint-disable-next-line t3code/no-wall-clock-in-tests -- Transcript freshness is protocol data, not an elapsed-time assertion.
        timestamp: new Date().toISOString(),
        ...row,
      }) + "\n",
    );
  const hook = async (kind: string, data: object = {}) => {
    const response = await fetch(activeHook + kind, {
      method: "POST",
      body: JSON.stringify({
        session_id: session,
        transcript_path: transcript,
        model: "offline-model",
        ...data,
      }),
    });
    expect(response.status).toBe(200);
    return response.text();
  };
  const spawn = (input: Pty.PtySpawnInput) =>
    rejectSpawn
      ? Effect.fail(new Pty.PtySpawnError({ adapter: "fixture", cause: "spawn rejected" }))
      : Effect.sync(() => {
          spawns.push(input);
          const settingsAt = input.args!.indexOf("--settings");
          const settingsPath = input.args![settingsAt + 1]!;
          const settings = JSON.parse(NodeFS.readFileSync(settingsPath, "utf8"));
          const command: string = settings.hooks.SessionStart[0].hooks[0].command;
          activeHook = command.match(/http:\/\/[^ ]+/)![0].replace(/session-start$/, "");
          expect(NodeFS.statSync(settingsPath).mode & 0o777).toBe(0o600);
          let dataListener: ((data: string) => void) | undefined;
          const exitListeners = new Set<(event: Pty.PtyExitEvent) => void>();
          let typed = "";
          let waitingForSteering = false;
          let jobs = Promise.resolve();
          const enqueue = (run: () => Promise<void>) => {
            jobs = jobs.then(run);
            void jobs.catch(() => undefined);
          };
          drains.push(() => jobs);
          const child: Pty.PtyProcess = {
            pid: 12345 + spawns.length,
            onData(listener) {
              dataListener = listener;
              return () => {
                dataListener = undefined;
              };
            },
            onExit(listener) {
              exitListeners.add(listener);
              if (failStart) queueMicrotask(() => listener({ exitCode: 7, signal: null }));
              return () => {
                exitListeners.delete(listener);
              };
            },
            resize() {},
            kill(signal) {
              kills.push(child.pid);
              signals.push(signal);
              // A CLI that ignores the polite request ends only when it is killed outright.
              if (ignoreGracefulKill && signal !== "SIGKILL") return;
              for (const listener of exitListeners) listener({ exitCode: 0, signal: null });
            },
            write(data) {
              if (data === "\x1b") {
                enqueue(async () => {
                  append({
                    type: "user",
                    uuid: crypto.randomUUID(),
                    message: { role: "user", content: "[Request interrupted by user]" },
                  });
                  await hook("stop");
                });
              } else if (data === "\r") {
                const text = typed;
                typed = "";
                enqueue(async () => {
                  if (waitingForSteering) {
                    // A trailing standalone attachment paste can stay in the input box.
                    const absorbed = text.replace(/\n\n@[^\n]+$/, "");
                    append({
                      type: "queue-operation",
                      operation: "remove",
                      reason: "absorbed_mid_turn",
                      content: absorbed,
                    });
                    append({ type: "system", subtype: "turn_duration", durationMs: 10 });
                    await hook("stop");
                    return;
                  }
                  await hook("prompt-submit", { prompt: text });
                  append({
                    type: "user",
                    uuid: crypto.randomUUID(),
                    message: { role: "user", content: text },
                  });
                  submitted.resolve();
                  if (text === "WAIT") {
                    waitingForSteering = finishWithSteering;
                    return;
                  }
                  if (text === "BG") {
                    const shellId = crypto.randomUUID();
                    const shellInput = { command: "sleep 600", run_in_background: true };
                    await hook("pre-tool-use", {
                      tool_name: "Bash",
                      tool_use_id: shellId,
                      tool_input: shellInput,
                    });
                    append({
                      type: "assistant",
                      uuid: crypto.randomUUID(),
                      message: {
                        id: crypto.randomUUID(),
                        role: "assistant",
                        model: "offline-model",
                        content: [
                          { type: "tool_use", id: shellId, name: "Bash", input: shellInput },
                        ],
                        stop_reason: "tool_use",
                        usage: { input_tokens: 10, output_tokens: 2 },
                      },
                    });
                    append({
                      type: "user",
                      uuid: crypto.randomUUID(),
                      toolUseResult: { backgroundTaskId: "background-shell" },
                      message: {
                        role: "user",
                        content: [
                          { type: "tool_result", tool_use_id: shellId, content: "started" },
                        ],
                      },
                    });
                    append({
                      type: "assistant",
                      uuid: crypto.randomUUID(),
                      message: {
                        id: crypto.randomUUID(),
                        role: "assistant",
                        model: "offline-model",
                        content: [{ type: "text", text: "DONE:BG" }],
                        stop_reason: "end_turn",
                        usage: { input_tokens: 12, output_tokens: 3 },
                      },
                    });
                    append({ type: "system", subtype: "turn_duration", durationMs: 10 });
                    await hook("stop");
                    return;
                  }
                  const toolId = crypto.randomUUID();
                  await hook("pre-tool-use", {
                    tool_name: "Read",
                    tool_use_id: toolId,
                    tool_input: { file_path: "fixture.txt" },
                  });
                  const approval = JSON.parse(
                    await hook("permission", {
                      tool_name: "Read",
                      tool_use_id: toolId,
                      tool_input: { file_path: "fixture.txt" },
                    }),
                  );
                  approvals.push(approval.hookSpecificOutput.decision);
                  append({
                    type: "assistant",
                    uuid: crypto.randomUUID(),
                    message: {
                      id: crypto.randomUUID(),
                      role: "assistant",
                      model: "offline-model",
                      content: [
                        {
                          type: "tool_use",
                          id: toolId,
                          name: "Read",
                          input: { file_path: "fixture.txt" },
                        },
                      ],
                      stop_reason: "tool_use",
                      usage: { input_tokens: 10, output_tokens: 2 },
                    },
                  });
                  append({
                    type: "user",
                    uuid: crypto.randomUUID(),
                    message: {
                      role: "user",
                      content: [
                        { type: "tool_result", tool_use_id: toolId, content: "fixture only" },
                      ],
                    },
                  });
                  append({
                    type: "assistant",
                    uuid: crypto.randomUUID(),
                    message: {
                      id: crypto.randomUUID(),
                      role: "assistant",
                      model: "offline-model",
                      content: [{ type: "text", text: `DONE:${text}` }],
                      stop_reason: "end_turn",
                      usage: { input_tokens: 12, output_tokens: 3 },
                    },
                  });
                  append({ type: "system", subtype: "turn_duration", durationMs: 10 });
                  await hook("stop");
                });
              } else {
                typed += String(data).replace(/\x1b\[20[01]~/g, "");
              }
              dataListener?.("");
            },
          };
          if (!failStart)
            queueMicrotask(() =>
              enqueue(async () => {
                await hook("session-start");
                if (input.env?.CLAUDE_CODE_RESUME_INTERRUPTED_TURN === "1") {
                  append({
                    type: "assistant",
                    uuid: crypto.randomUUID(),
                    message: {
                      id: "resumed-answer",
                      role: "assistant",
                      model: "offline-model",
                      content: [{ type: "text", text: "Resumed without a user prompt" }],
                      stop_reason: "end_turn",
                      usage: { input_tokens: 3, output_tokens: 4 },
                    },
                  });
                  append({ type: "system", subtype: "turn_duration", durationMs: 10 });
                  await hook("stop");
                }
              }),
            );
          return child;
        });
  // oxlint-disable-next-line t3code/no-manual-effect-runtime-in-tests -- Native callbacks need a runtime independent of the awaiting test fiber.
  const factory = await Effect.runPromise(
    makeClaudeTerminalQueryFactory.pipe(Effect.provideService(Pty.PtyAdapter, { spawn })),
  );
  const open = (
    resume = false,
    terminalSubagentContext?: string,
    terminalOnStop?: HookCallback,
    nativeResume = false,
  ) => {
    const input = prompts();
    const query = factory({
      sandbox: root,
      trackAgent,
      prompt: input,
      options: {
        ...(terminalSubagentContext === undefined ? {} : { terminalSubagentContext }),
        ...(terminalOnStop === undefined ? {} : { terminalOnStop }),
        cwd: NodePath.join(root, "workspace"),
        env: {
          CLAUDE_CONFIG_DIR: NodePath.join(root, "home/.claude"),
          T3CODE_THREAD_ID: "fixture-thread",
          ...(nativeResume
            ? { CLAUDE_CODE_RESUME_INTERRUPTED_TURN: "1", CLAUDE_CODE_RESUME_REASON: "user_resume" }
            : {}),
        },
        ...(resume ? { resume: session } : { sessionId: session }),
        canUseTool: async (_name, toolInput) => ({ behavior: "allow", updatedInput: toolInput }),
      },
    });
    cleanup.push(query.close);
    return { input, query };
  };
  const recordCompletedTurn = () => {
    append({
      type: "assistant",
      message: {
        role: "assistant",
        stop_reason: "end_turn",
        content: [{ type: "text", text: "Already complete." }],
      },
    });
    append({ type: "system", subtype: "turn_duration", durationMs: 10 });
    append({ type: "cost-state" });
  };
  return {
    root,
    open,
    spawns,
    tracking,
    kills,
    signals,
    approvals,
    submitted,
    append,
    recordCompletedTurn,
    hook,
    drain: () => Promise.all(drains.map((drain) => drain())),
  };
}

describe("Claude terminal runtime (offline PTY fixture)", () => {
  it.live("reports an unprompted native resume and preserves the stop decision", () =>
    Effect.promise(async () => {
      const f = await fixture();
      f.recordCompletedTurn();
      f.append({
        type: "user",
        message: { role: "user", content: "[Request interrupted by user]" },
      });
      let stopCalls = 0;
      const { query } = f.open(
        true,
        undefined,
        async () => {
          stopCalls++;
          return { continue: false };
        },
        true,
      );
      const first = await query.next();
      expect(first.value).toMatchObject({ type: "system", subtype: "init" });
      const result = await nextResult(query);
      expect(result.result).toMatchObject({
        type: "result",
        subtype: "success",
        result: "Resumed without a user prompt",
      });
      expect(stopCalls).toBe(1);
      expect(JSON.parse(await f.hook("stop"))).toEqual({ continue: false });
      expect(f.spawns[0]?.args).toContain("--resume");
      await f.drain();
      query.close();
    }),
  );

  it.live("rejects native resume when Claude already finished the last recorded turn", () =>
    Effect.promise(async () => {
      const f = await fixture();
      f.recordCompletedTurn();
      const { input, query } = f.open(true, undefined, undefined, true);
      input.offer([]);
      await expect(query.next()).rejects.toThrow("Send a follow-up message to continue");
    }),
  );
  it.live("returns device context from the native SubagentStart hook", () =>
    Effect.promise(async () => {
      const f = await fixture();
      const { input, query } = f.open(false, "Device instructions");
      input.offer("ONE");
      await nextResult(query);
      expect(
        JSON.parse(
          await f.hook("subagent-start", {
            agent_id: "offline-agent",
            agent_type: "general-purpose",
          }),
        ),
      ).toEqual({
        hookSpecificOutput: {
          hookEventName: "SubagentStart",
          additionalContext: "Device instructions",
        },
      });
      await f.drain();
      query.close();
    }),
  );
  it.live("reports a failed TUI start without creating an SDK or print-mode child", () =>
    Effect.promise(async () => {
      const f = await fixture(true);
      const { query } = f.open();
      await expect(query.next()).rejects.toThrow("Claude exited with code 7");
      expect(f.spawns).toHaveLength(1);
      expect(f.spawns[0]!.args).not.toContain("-p");
      expect(f.tracking).toEqual({ started: 1, active: 0 });
      const rejected = await fixture(false, true);
      await expect(rejected.open().query.next()).rejects.toThrow(
        "Failed to spawn PTY process with fixture.",
      );
      expect(rejected.tracking).toEqual({ started: 1, active: 0 });
    }),
  );
  it.live("keeps tools, the second turn and resumed history on the isolated account", () =>
    Effect.promise(async () => {
      const f = await fixture();
      const first = f.open();
      first.input.offer("ONE");
      const one = await nextResult(first.query);
      expect(one.result).toMatchObject({ subtype: "success", result: "DONE:ONE" });
      expect(f.tracking).toEqual({ started: 1, active: 1 });
      expect(one.messages.some((m) => m.type === "assistant")).toBe(true);
      first.input.offer("TWO");
      expect((await nextResult(first.query)).result).toMatchObject({ result: "DONE:TWO" });
      await f.drain();
      await first.query[Symbol.asyncDispose]();
      expect(f.tracking.active).toBe(0);
      const resumed = f.open(true);
      resumed.input.offer("THREE");
      const three = await nextResult(resumed.query);
      expect(three.result).toMatchObject({ result: "DONE:THREE" });
      expect(JSON.stringify(three.messages)).not.toContain("DONE:ONE");
      expect(f.approvals).toHaveLength(3);
      expect(f.approvals.every((a) => (a as { behavior: string }).behavior === "allow")).toBe(true);
      expect(f.spawns[1]!.args).toContain("--resume");
      for (const spawn of f.spawns) {
        expect(spawn.args).not.toContain("-p");
        expect(spawn.env.HOME).toBe(NodePath.join(f.root, "home"));
        expect(spawn.env.CLAUDE_CODE_ENTRYPOINT).toBeUndefined();
        expect(spawn.env.T3CODE_THREAD_ID).toBe("fixture-thread");
      }
      await f.drain();
      resumed.query.close();
      expect(f.kills).toHaveLength(2);
    }),
  );

  it.live("interrupts a pending turn and closes only its own child", () =>
    Effect.promise(async () => {
      const f = await fixture();
      const { input, query } = f.open();
      input.offer("WAIT");
      await f.submitted.promise;
      const result = nextResult(query);
      await query.interrupt();
      expect((await result).result).toMatchObject({ terminal_reason: "aborted_streaming" });
      await f.drain();
      query.close();
      expect(f.spawns).toHaveLength(1);
      expect(f.kills).toEqual([12346]);
    }),
  );

  it.live("kills a terminal that outlives the close grace period", () =>
    Effect.promise(async () => {
      const f = await fixture(false, false, false, true);
      const { input, query } = f.open();
      input.offer("ONE");
      await nextResult(query);
      await f.drain();
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        query.close();
        expect(f.signals).toEqual(["SIGTERM"]);
        await vi.advanceTimersByTimeAsync(2_999);
        expect(f.signals).toEqual(["SIGTERM"]);
        await vi.advanceTimersByTimeAsync(1);
        expect(f.signals).toEqual(["SIGTERM", "SIGKILL"]);
        expect(f.tracking.active).toBe(0);
        await vi.advanceTimersByTimeAsync(10_000);
        expect(f.signals).toEqual(["SIGTERM", "SIGKILL"]);
      } finally {
        vi.useRealTimers();
      }
    }),
  );

  it.live("does not kill a terminal that exits within the close grace period", () =>
    Effect.promise(async () => {
      const f = await fixture();
      const { input, query } = f.open();
      input.offer("ONE");
      await nextResult(query);
      await f.drain();
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        query.close();
        await vi.advanceTimersByTimeAsync(10_000);
        expect(f.signals).toEqual(["SIGTERM"]);
      } finally {
        vi.useRealTimers();
      }
    }),
  );

  it.live("reports background tasks still running as stopped when the terminal closes", () =>
    Effect.promise(async () => {
      const f = await fixture();
      const { input, query } = f.open();
      input.offer("BG");
      const { result, messages } = await nextResult(query);
      expect(result).toMatchObject({ subtype: "success", result: "DONE:BG" });
      expect(messages).toContainEqual(
        expect.objectContaining({ subtype: "task_started", task_id: "background-shell" }),
      );
      await f.drain();
      query.close();
      const remaining: SDKMessage[] = [];
      for (let next = await query.next(); !next.done; next = await query.next())
        remaining.push(next.value);
      expect(remaining).toContainEqual(
        expect.objectContaining({
          subtype: "task_notification",
          task_id: "background-shell",
          status: "stopped",
        }),
      );
      expect(remaining.at(-1)).toMatchObject({ subtype: "background_tasks_changed", tasks: [] });
    }),
  );

  it.live("acknowledges an image follow-up absorbed by the ongoing Claude turn", () =>
    Effect.promise(async () => {
      const f = await fixture(false, false, true);
      const { input, query } = f.open();
      const first = input.offer("WAIT");
      await f.submitted.promise;
      const followup = input.offer([
        { type: "text", text: "Use this screenshot." },
        { type: "image", source: { type: "base64", media_type: "image/png", data: "AA==" } },
      ]);
      const { result } = await nextResult(query);
      expect(result).toMatchObject({
        subtype: "success",
        user_message_uuids: [first, followup],
      });
      await f.drain();
      query.close();
    }),
  );
});
