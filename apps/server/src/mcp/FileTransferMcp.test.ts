// @effect-diagnostics nodeBuiltinImport:off -- File transfer MCP tests create isolated temp storage directories.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  OrchestratorMcpFileTransferListResult,
  OrchestratorMcpFileTransferReadResult,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { McpSchema, McpServer } from "effect/ai";
import { afterEach, describe } from "vite-plus/test";

import {
  FileTransferService,
  makeFileTransferServiceForDir,
} from "../custom/fileTransferService.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as PeerForwarding from "../peer/PeerForwarding.ts";
import * as PeerLinkRequests from "../peer/PeerLinkRequests.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as RemoteDelegation from "../peer/RemoteDelegation.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as SecretRequests from "../secrets/SecretRequests.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as UsageLimitSources from "../usage/UsageLimitSources.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as McpHttpServer from "./McpHttpServer.ts";
import * as McpInvocationContext from "./McpInvocationContext.ts";
import { idleThreadProjection, liveThreadShell } from "./McpToolAccess.testkit.ts";
import * as McpToolExposure from "./McpToolExposure.ts";
import { OrchestratorToolkit } from "./toolkits/orchestrator/tools.ts";

const tempDirs: string[] = [];

async function makeTempDir(prefix = "stardust-ft-mcp-"): Promise<string> {
  const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await NodeFSP.rm(dir, { recursive: true, force: true });
  }
});

const environmentId = EnvironmentId.make("ft-mcp-env");
const threadId = ThreadId.make("ft-mcp-thread");

const threadScope: McpInvocationContext.McpInvocationScope = {
  environmentId,
  capabilities: new Set(["orchestration"]),
  issuedAt: 0,
  requestNamespace: "ft-mcp-test",
  client: undefined,
  thread: {
    threadId,
    providerSessionId: "ft-mcp-test",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
};

const readOnlyClientScope: McpInvocationContext.McpInvocationScope = {
  environmentId,
  capabilities: new Set(["orchestration"]),
  issuedAt: 0,
  requestNamespace: "ft-mcp-client",
  client: {
    sessionId: "client-ro-1",
    label: "Read-only Client",
    access: "read-only",
  },
  thread: undefined,
};

const client = McpSchema.McpServerClient.of({
  clientId: 1,
  protocolVersion: "2025-06-18",
  clientCapabilities: {},
  clientInfo: { name: "ft-mcp-test", version: "1.0.0" },
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "ft-mcp-test", version: "1.0.0" },
  },
  getClient: Effect.die("unused"),
});

const decodeListResult = Schema.decodeUnknownEffect(OrchestratorMcpFileTransferListResult);
const decodeReadResult = Schema.decodeUnknownEffect(OrchestratorMcpFileTransferReadResult);

function declaredFailure(response: McpSchema.CallToolResult): { code?: string; message?: string } {
  const first = response.content[0];
  return first?.type === "text"
    ? (JSON.parse(first.text) as { code?: string; message?: string })
    : {};
}

function buildTestLayer(fileTransferLayer?: Layer.Layer<FileTransferService>) {
  const baseDeps = Layer.mergeAll(
    Layer.mock(ThreadManagement.ThreadManagementService)({
      getThreadRecords: () =>
        Effect.succeed(
          idleThreadProjection(
            liveThreadShell(threadId, {
              runtimeMode: "approval-required",
              interactionMode: "plan",
            }),
          ),
        ),
    }),
    Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([]) }),
    Layer.mock(UsageLimitSources.UsageLimitSources)({
      current: Effect.succeed([]),
      refresh: Effect.void,
    }),
    Layer.mock(ThreadLaunchService.ThreadLaunchService)({}),
    Layer.mock(GitVcsDriver.GitVcsDriver)({}),
    Layer.mock(ProviderAdapterRegistry.ProviderAdapterRegistryV2)({}),
    Layer.mock(ProjectService.ProjectService)({}),
    Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
    Layer.mock(SecretRequests.SecretRequests)({}),
    Layer.mock(PeerForwarding.PeerForwarding)({}),
    Layer.mock(PeerLinkRequests.PeerLinkRequests)({}),
    Layer.mock(PeerLinks.PeerLinks)({}),
    Layer.mock(RemoteDelegation.RemoteDelegation)({}),
    ServerSettings.layerTest(),
    NodeCrypto.layer,
  );
  const deps = fileTransferLayer ? Layer.merge(baseDeps, fileTransferLayer) : baseDeps;
  return McpHttpServer.layerOrchestratorToolkit.pipe(
    Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
    Layer.provide(deps),
  );
}

const callTool = (
  name: string,
  args: Record<string, unknown>,
  scope: McpInvocationContext.McpInvocationScope = threadScope,
) =>
  Effect.gen(function* () {
    const server = yield* McpServer.McpServer;
    return yield* server
      .callTool({ name, arguments: args })
      .pipe(
        Effect.provideService(McpInvocationContext.McpInvocationContext, scope),
        Effect.provideService(McpSchema.McpServerClient, client),
      );
  });

describe("File transfer read-only MCP tools", () => {
  it.effect(
    "registers file_transfer_list and file_transfer_read as read-only and discoverable via tool search",
    () =>
      Effect.gen(function* () {
        const server = yield* McpServer.McpServer;
        const names = server.tools.map(({ tool }) => tool.name);
        expect(names).toContain("file_transfer_list");
        expect(names).toContain("file_transfer_read");
        expect(names.toSorted()).toEqual(Object.keys(OrchestratorToolkit.tools).toSorted());

        for (const name of ["file_transfer_list", "file_transfer_read"]) {
          expect(
            server.tools.find(({ tool }) => tool.name === name)?.tool.annotations,
          ).toMatchObject({
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
          });
        }

        const exposure = McpToolExposure.make(
          () =>
            server.tools.map(({ tool }) => ({
              name: tool.name,
              description: tool.description ?? "",
            })),
          () => Effect.void,
        );
        const found = (yield* exposure.search("agent-1", "file_transfer")).map((tool) => tool.name);
        expect(found).toContain("file_transfer_list");
        expect(found).toContain("file_transfer_read");
      }).pipe(Effect.provide(buildTestLayer())),
  );

  it.effect(
    "returns explicit OrchestratorMcpFailure when FileTransferService is not registered",
    () =>
      Effect.gen(function* () {
        const listRes = yield* callTool("file_transfer_list", {});
        expect(listRes.isError).toBe(true);
        expect(declaredFailure(listRes)).toMatchObject({ code: "orchestration_error" });

        const readRes = yield* callTool("file_transfer_read", {
          id: "00000000-0000-4000-8000-000000000001",
        });
        expect(readRes.isError).toBe(true);
        expect(declaredFailure(readRes)).toMatchObject({ code: "orchestration_error" });
      }).pipe(Effect.provide(buildTestLayer())),
  );

  it.effect("enforces orchestration capability on both read-only tools", () =>
    Effect.gen(function* () {
      const noCapScope: McpInvocationContext.McpInvocationScope = {
        ...threadScope,
        capabilities: new Set<never>(),
      };
      const listRes = yield* callTool("file_transfer_list", {}, noCapScope);
      expect(listRes.isError).toBe(true);
      expect(declaredFailure(listRes)).toMatchObject({ code: "capability_denied" });

      const readRes = yield* callTool(
        "file_transfer_read",
        { id: "00000000-0000-4000-8000-000000000001" },
        noCapScope,
      );
      expect(readRes.isError).toBe(true);
      expect(declaredFailure(readRes)).toMatchObject({ code: "capability_denied" });
    }).pipe(Effect.provide(buildTestLayer())),
  );

  it.effect(
    "lists items with kind filter & limit and reads text, bounded UTF-8, text files, images, and NUL-binary files",
    () =>
      Effect.gen(function* () {
        const stateDir = yield* Effect.promise(() => makeTempDir());
        const fileTransfer = yield* makeFileTransferServiceForDir(stateDir, {
          enableBackgroundCleanup: false,
          inlineTextMaxBytes: 64,
        });

        const shortText = yield* fileTransfer.createTextItem({
          text: "你好，微光中转箱！",
          title: "中文便签",
          sourceClient: "ios",
        });
        const longTextPayload = "你好世界-".repeat(200);
        const longText = yield* fileTransfer.createTextItem({
          text: longTextPayload,
          title: "长文本片段",
          sourceClient: "web",
        });
        const codeFile = yield* fileTransfer.uploadFileStream({
          name: "deploy.ts",
          mimeType: "application/octet-stream",
          sourceClient: "windows-desktop",
          stream: Stream.make(Buffer.from("export const version = '2.7.0';\n// 日志中文测试\n")),
        });
        const pngFile = yield* fileTransfer.uploadFileStream({
          name: "screenshot.png",
          mimeType: "image/png",
          sourceClient: "ios",
          stream: Stream.make(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
        });
        const rawBinaryFile = yield* fileTransfer.uploadFileStream({
          name: "opaque.dat",
          mimeType: "application/octet-stream",
          sourceClient: "android",
          stream: Stream.make(new Uint8Array([0x48, 0x45, 0x4c, 0x00, 0xff, 0xfe])),
        });
        const mpegTsBinary = yield* fileTransfer.uploadFileStream({
          name: "clip.ts",
          mimeType: "video/mp2t",
          sourceClient: "ios",
          stream: Stream.make(new Uint8Array([0x47, 0x40, 0x00, 0x10, 0x00, 0x00])),
        });

        const layer = buildTestLayer(Layer.succeed(FileTransferService, fileTransfer));

        yield* Effect.gen(function* () {
          // Read-only outside client and plan-mode thread both work.
          const allRes = yield* callTool("file_transfer_list", {}, readOnlyClientScope);
          expect(allRes.isError).not.toBe(true);
          const listed = yield* decodeListResult(allRes.structuredContent);
          expect(listed.total).toBe(6);
          expect(listed.items).toHaveLength(6);
          expect(listed.version).toBeGreaterThan(0);
          expect(listed.items.find((item) => item.id === shortText.item.id)).toMatchObject({
            kind: "text",
            name: "中文便签",
            sourceClient: "ios",
            sourceLabel: "iPhone",
            textPreview: "你好，微光中转箱！",
          });

          // Filter by kind and bound by limit.
          const filesOnlyRes = yield* callTool("file_transfer_list", { kind: "file", limit: 2 });
          const filesOnly = yield* decodeListResult(filesOnlyRes.structuredContent);
          expect(filesOnly.total).toBe(4);
          expect(filesOnly.items).toHaveLength(2);
          expect(filesOnly.items.every((item) => item.kind === "file")).toBe(true);

          // Read full inline text item.
          const shortReadRes = yield* callTool("file_transfer_read", { id: shortText.item.id });
          const shortRead = yield* decodeReadResult(shortReadRes.structuredContent);
          expect(shortRead).toMatchObject({
            id: shortText.item.id,
            kind: "text",
            content: "你好，微光中转箱！",
            truncated: false,
          });

          // Read split-file text item with tight maxBytes right across a 3-byte UTF-8 boundary.
          const longReadRes = yield* callTool("file_transfer_read", {
            id: longText.item.id,
            maxBytes: 14,
          });
          const longRead = yield* decodeReadResult(longReadRes.structuredContent);
          expect(longRead.kind).toBe("text");
          if (longRead.kind === "text") {
            expect(longRead.truncated).toBe(true);
            expect(longRead.sizeBytes).toBe(Buffer.byteLength(longTextPayload, "utf8"));
            expect(Buffer.byteLength(longRead.content, "utf8")).toBeLessThanOrEqual(14);
            expect(longRead.content).not.toContain("\uFFFD");
            expect(longTextPayload.startsWith(longRead.content)).toBe(true);
          }

          // Read readable text file -> returns bounded content + localPath + binary: false.
          const codeReadRes = yield* callTool("file_transfer_read", { id: codeFile.item.id });
          const codeRead = yield* decodeReadResult(codeReadRes.structuredContent);
          expect(codeRead.kind).toBe("file");
          if (codeRead.kind === "file") {
            expect(codeRead.binary).toBe(false);
            expect(NodePath.isAbsolute(codeRead.localPath)).toBe(true);
            expect(codeRead.name).toBe("deploy.ts");
            if (!codeRead.binary) {
              expect(codeRead.content).toContain("export const version = '2.7.0';");
              expect(codeRead.truncated).toBe(false);
            }
          }

          // Read image file -> binary: true, no garbled text content.
          const pngReadRes = yield* callTool("file_transfer_read", { id: pngFile.item.id });
          const pngRead = yield* decodeReadResult(pngReadRes.structuredContent);
          expect(pngRead).toMatchObject({
            id: pngFile.item.id,
            kind: "file",
            binary: true,
            isImage: true,
            name: "screenshot.png",
            mimeType: "image/png",
            sizeBytes: 8,
          });
          expect(pngRead).not.toHaveProperty("content");

          // Read opaque binary file containing NUL byte -> binary: true, no garbled text content.
          const binReadRes = yield* callTool("file_transfer_read", { id: rawBinaryFile.item.id });
          const binRead = yield* decodeReadResult(binReadRes.structuredContent);
          expect(binRead).toMatchObject({
            id: rawBinaryFile.item.id,
            kind: "file",
            binary: true,
            isImage: false,
            name: "opaque.dat",
            sizeBytes: 6,
          });
          expect(binRead).not.toHaveProperty("content");

          // Real MPEG-2 .ts video containing NUL bytes is still detected as binary.
          const mpegReadRes = yield* callTool("file_transfer_read", { id: mpegTsBinary.item.id });
          const mpegRead = yield* decodeReadResult(mpegReadRes.structuredContent);
          expect(mpegRead).toMatchObject({
            id: mpegTsBinary.item.id,
            kind: "file",
            binary: true,
            name: "clip.ts",
          });
          expect(mpegRead).not.toHaveProperty("content");

          // Invalid UUID and unknown UUID return invalid_request.
          const badIdRes = yield* callTool("file_transfer_read", { id: "not-a-uuid" });
          expect(badIdRes.isError).toBe(true);
          expect(declaredFailure(badIdRes)).toMatchObject({ code: "invalid_request" });

          const missingIdRes = yield* callTool("file_transfer_read", {
            id: "00000000-0000-4000-8000-000000000099",
          });
          expect(missingIdRes.isError).toBe(true);
          expect(declaredFailure(missingIdRes)).toMatchObject({ code: "invalid_request" });
        }).pipe(Effect.provide(layer));
      }),
  );
});
