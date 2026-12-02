import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import {
  OrchestratorMcpDelegateTaskInput,
  OrchestratorMcpDelegateTaskResult,
  OrchestratorMcpFileTransferListInput,
  OrchestratorMcpFileTransferListResult,
  OrchestratorMcpFileTransferReadInput,
  OrchestratorMcpFileTransferReadResult,
  OrchestratorMcpThreadSendInput,
  OrchestratorMcpThreadWaitResult,
} from "./orchestratorMcp.ts";

const decodeDelegateTaskInput = Schema.decodeUnknownSync(OrchestratorMcpDelegateTaskInput);
const decodeDelegateTaskResult = Schema.decodeUnknownSync(OrchestratorMcpDelegateTaskResult);
const decodeFileTransferListInput = Schema.decodeUnknownSync(OrchestratorMcpFileTransferListInput);
const decodeFileTransferListResult = Schema.decodeUnknownSync(
  OrchestratorMcpFileTransferListResult,
);
const decodeFileTransferReadInput = Schema.decodeUnknownSync(OrchestratorMcpFileTransferReadInput);
const decodeFileTransferReadResult = Schema.decodeUnknownSync(
  OrchestratorMcpFileTransferReadResult,
);
const decodeThreadSendInput = Schema.decodeUnknownSync(OrchestratorMcpThreadSendInput);
const decodeThreadWaitResult = Schema.decodeUnknownSync(OrchestratorMcpThreadWaitResult);

describe("orchestrator MCP contracts", () => {
  it("decodes cross-provider delegated task requests and durable results", () => {
    const request = decodeDelegateTaskInput({
      task: "Inspect the workspace and report the result.",
      target: {
        providerInstanceId: "claudeAgent",
        model: "claude-sonnet-4-6",
      },
      mode: "wait",
      timeoutMs: 5_000,
      clientRequestId: "delegate-1",
      runtimeMode: "inherit",
      interactionMode: "inherit",
    });
    const result = decodeDelegateTaskResult({
      taskId: "node-task-1",
      childThreadId: "thread-child-1",
      childRunId: "run-child-1",
      childNodeId: "node-task-1",
      status: "completed",
      workState: "result_available",
      hasPendingChildRuns: false,
      providerInstanceId: "claudeAgent",
      model: "claude-sonnet-4-6",
      summary: "Workspace inspected.",
      resultContextTransferId: "context-transfer-result-1",
      latestTerminalRunId: "run-child-1",
      latestTerminalStatus: "completed",
      latestTerminalSummary: "Workspace inspected.",
      latestTerminalResultContextTransferId: "context-transfer-result-1",
      hasPendingQuestion: false,
      pendingApproval: null,
      waitTimedOut: false,
    });

    expect(request.target?.providerInstanceId).toBe("claudeAgent");
    expect(result.status).toBe("completed");
    expect(result.summary).toBe("Workspace inspected.");
    expect(result.pendingApproval).toBeNull();
    const pendingApproval = {
      requestId: "request-approval-1",
      kind: "command",
      runId: "run-child-1",
    };
    expect(
      decodeDelegateTaskResult({
        ...result,
        pendingApproval: { ...pendingApproval, input: { command: "private command" } },
      }).pendingApproval,
    ).toEqual(pendingApproval);
    expect(() =>
      decodeDelegateTaskResult({
        ...result,
        pendingApproval: { ...pendingApproval, kind: "user_input" },
      }),
    ).toThrow();
  });

  it("decodes a running-task next written by another version", () => {
    const next = "Completion wakes this thread, so end your turn. Do not wait on it or poll it.";
    expect(
      decodeThreadWaitResult({
        threadId: "thread-child-1",
        runId: "run-child-1",
        status: "running",
        timedOut: true,
        next,
      }).next,
    ).toBe(next);
  });

  it("decodes file transfer MCP inputs with clamping and union read results", () => {
    expect(decodeFileTransferListInput({ limit: 500, kind: "file" })).toEqual({
      limit: 100,
      kind: "file",
    });
    expect(decodeFileTransferReadInput({ id: "  abc-123  ", maxBytes: 999_999 })).toEqual({
      id: "abc-123",
      maxBytes: 262_144,
    });
    expect(() => decodeFileTransferListInput({ limit: 0 })).toThrow();
    expect(() => decodeFileTransferReadInput({ id: "   " })).toThrow();

    const listed = decodeFileTransferListResult({
      items: [
        {
          id: "00000000-0000-4000-8000-000000000001",
          kind: "text",
          name: "Note",
          mimeType: "text/plain; charset=utf-8",
          sizeBytes: 12,
          isImage: false,
          sourceClient: "web",
          sourceLabel: "网页端",
          createdAt: "2026-12-01T00:00:00.000Z",
          expiresAt: "2026-12-08T00:00:00.000Z",
          textPreview: "hello",
        },
      ],
      total: 1,
      version: 3,
    });
    expect(listed.items).toHaveLength(1);
    expect(listed.version).toBe(3);

    const textRead = decodeFileTransferReadResult({
      id: "00000000-0000-4000-8000-000000000001",
      kind: "text",
      name: "Note",
      mimeType: "text/plain; charset=utf-8",
      sizeBytes: 12,
      isImage: false,
      sourceClient: "web",
      sourceLabel: "网页端",
      createdAt: "2026-12-01T00:00:00.000Z",
      expiresAt: "2026-12-08T00:00:00.000Z",
      content: "hello",
      truncated: false,
    });
    expect(textRead.kind).toBe("text");

    const binaryRead = decodeFileTransferReadResult({
      id: "00000000-0000-4000-8000-000000000002",
      kind: "file",
      binary: true,
      localPath: "/tmp/photo.png",
      name: "photo.png",
      mimeType: "image/png",
      sizeBytes: 2048,
      isImage: true,
      sourceClient: "ios",
      sourceLabel: "iPhone",
      createdAt: "2026-12-01T00:00:00.000Z",
      expiresAt: "2026-12-08T00:00:00.000Z",
    });
    expect(binaryRead).toMatchObject({ kind: "file", binary: true, localPath: "/tmp/photo.png" });
  });

  it("decodes optional awaitReply on t3_thread_send input", () => {
    expect(
      decodeThreadSendInput({
        threadId: "thread-peer-1",
        message: "FYI status update",
      }).awaitReply,
    ).toBeUndefined();
    expect(
      decodeThreadSendInput({
        threadId: "thread-peer-1",
        message: "Please review and reply",
        awaitReply: true,
      }).awaitReply,
    ).toBe(true);
    expect(
      decodeThreadSendInput({
        threadId: "thread-peer-1",
        message: "No wait",
        awaitReply: false,
      }).awaitReply,
    ).toBe(false);
  });
});
