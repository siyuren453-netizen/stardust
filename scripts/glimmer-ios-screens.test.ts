// @effect-diagnostics nodeBuiltinImport:off globalTimers:off globalFetch:off - Script integration test boots the local fixture server and inspects sqlite/HTTP fixtures in a temp directory.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import {
  HttpQuotaResponse,
  ModelSelection,
  OrchestrationV2AppThreadJson,
  OrchestrationV2ConversationMessageJson,
  OrchestrationV2ExecutionNodeJson,
  OrchestrationV2RunJson,
  OrchestrationV2RuntimeRequestJson,
  OrchestrationV2SubagentJson,
  OrchestrationV2ThreadLaunchWorkspaceStrategy,
  OrchestrationV2TurnItemJson,
  ScheduledTask,
  ScheduledTaskSchedule,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  buildGlimmerScreens,
  DRAWER_UI_LABELS,
  GLIMMER_FIXTURE_IDS,
  seedGlimmerShowcaseExtras,
  seedGlimmerShowcasePreBootFiles,
  startGlimmerQuotaFixtureServer,
  waitForShowcaseServerReady,
  type GlimmerQuotaFixtureServer,
  type SeededGlimmerFixtures,
} from "./glimmer-ios-screens.ts";
import { startShowcaseEnvironments, stopProcess } from "./mobile-showcase.ts";
import { SHOWCASE_ENVIRONMENTS } from "./mobile-showcase-environment.ts";

const decodeHttpQuotaResponse = Schema.decodeUnknownSync(Schema.fromJsonString(HttpQuotaResponse));

const decodeAppThread = Schema.decodeUnknownSync(
  Schema.fromJsonString(OrchestrationV2AppThreadJson),
);
const decodeMessage = Schema.decodeUnknownSync(
  Schema.fromJsonString(OrchestrationV2ConversationMessageJson),
);
const decodeTurnItem = Schema.decodeUnknownSync(Schema.fromJsonString(OrchestrationV2TurnItemJson));
const decodeRun = Schema.decodeUnknownSync(Schema.fromJsonString(OrchestrationV2RunJson));
const decodeNode = Schema.decodeUnknownSync(
  Schema.fromJsonString(OrchestrationV2ExecutionNodeJson),
);
const decodeRuntimeRequest = Schema.decodeUnknownSync(
  Schema.fromJsonString(OrchestrationV2RuntimeRequestJson),
);
const decodeSubagent = Schema.decodeUnknownSync(Schema.fromJsonString(OrchestrationV2SubagentJson));
const decodeSchedule = Schema.decodeUnknownSync(Schema.fromJsonString(ScheduledTaskSchedule));
const decodeWorkspaceStrategy = Schema.decodeUnknownSync(
  Schema.fromJsonString(OrchestrationV2ThreadLaunchWorkspaceStrategy),
);
const decodeModelSelection = Schema.decodeUnknownSync(Schema.fromJsonString(ModelSelection));
const decodeScheduledTask = Schema.decodeUnknownSync(ScheduledTask);

function createEmptyShowcaseSchema(db: NodeSqlite.DatabaseSync): void {
  db.exec(`
    CREATE TABLE projection_projects (
      project_id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      workspace_root TEXT NOT NULL,
      default_model_selection_json TEXT,
      scripts_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );
    CREATE TABLE orchestration_v2_projection_threads (
      thread_id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      title TEXT NOT NULL,
      default_provider TEXT NOT NULL,
      provider_instance_id TEXT,
      runtime_mode TEXT NOT NULL,
      interaction_mode TEXT NOT NULL,
      active_provider_thread_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      archived_at TEXT,
      deleted_at TEXT,
      payload_json TEXT NOT NULL
    );
    CREATE TABLE orchestration_v2_projection_messages (
      message_id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      run_id TEXT,
      node_id TEXT,
      role TEXT NOT NULL,
      streaming INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      search_text TEXT
    );
    CREATE TABLE orchestration_v2_projection_turn_items (
      turn_item_id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      run_id TEXT,
      node_id TEXT,
      provider_thread_id TEXT,
      provider_turn_id TEXT,
      parent_item_id TEXT,
      ordinal INTEGER NOT NULL,
      type TEXT NOT NULL,
      status TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      payload_json TEXT NOT NULL
    );
    CREATE TABLE orchestration_v2_projection_runs (
      run_id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      ordinal INTEGER NOT NULL,
      provider TEXT NOT NULL,
      provider_instance_id TEXT,
      provider_thread_id TEXT,
      status TEXT NOT NULL,
      requested_at TEXT NOT NULL,
      completed_at TEXT,
      payload_json TEXT NOT NULL
    );
    CREATE TABLE orchestration_v2_projection_nodes (
      node_id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      run_id TEXT,
      parent_node_id TEXT,
      root_node_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      status TEXT NOT NULL,
      provider_thread_id TEXT,
      provider_turn_id TEXT,
      runtime_request_id TEXT,
      checkpoint_scope_id TEXT,
      started_at TEXT,
      completed_at TEXT,
      payload_json TEXT NOT NULL
    );
    CREATE TABLE orchestration_v2_projection_runtime_requests (
      runtime_request_id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      node_id TEXT NOT NULL,
      provider_turn_id TEXT,
      kind TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      resolved_at TEXT,
      payload_json TEXT NOT NULL
    );
    CREATE TABLE orchestration_v2_projection_subagents (
      subagent_id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      run_id TEXT,
      parent_node_id TEXT NOT NULL,
      provider TEXT NOT NULL,
      driver TEXT NOT NULL,
      provider_instance_id TEXT,
      provider_thread_id TEXT,
      child_thread_id TEXT,
      origin TEXT NOT NULL,
      status TEXT NOT NULL,
      started_at TEXT,
      completed_at TEXT,
      updated_at TEXT NOT NULL,
      completion_delivery_state TEXT,
      payload_json TEXT NOT NULL
    );
    CREATE TABLE scheduled_tasks (
      task_id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      prompt TEXT NOT NULL,
      enabled INTEGER NOT NULL,
      schedule_json TEXT NOT NULL,
      project_id TEXT NOT NULL,
      thread_id TEXT,
      workspace_strategy_json TEXT NOT NULL,
      model_selection_json TEXT NOT NULL,
      runtime_mode TEXT NOT NULL,
      interaction_mode TEXT NOT NULL,
      created_by TEXT NOT NULL,
      creation_source TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      next_run_at TEXT,
      last_run_at TEXT,
      last_run_status TEXT NOT NULL,
      last_run_error TEXT,
      run_count INTEGER NOT NULL,
      thread_mode TEXT NOT NULL
    );
  `);
}

function assertAllSeededFixturesDecodeAndExist(
  dbPath: string,
  fixtures: SeededGlimmerFixtures,
): void {
  const db = new NodeSqlite.DatabaseSync(dbPath, { timeout: 15_000 });
  try {
    // Project exists
    const projectRow = db
      .prepare("SELECT project_id, workspace_root FROM projection_projects WHERE project_id = ?")
      .get(fixtures.projectId) as
      | { readonly project_id: string; readonly workspace_root: string }
      | undefined;
    expect(projectRow?.project_id).toBe(fixtures.projectId);

    // Every V2 thread row decodes against OrchestrationV2AppThreadJson
    const threadRows = db
      .prepare(
        "SELECT thread_id, project_id, archived_at, payload_json FROM orchestration_v2_projection_threads WHERE deleted_at IS NULL",
      )
      .all() as unknown as Array<{
      readonly thread_id: string;
      readonly project_id: string;
      readonly archived_at: string | null;
      readonly payload_json: string;
    }>;
    const decodedThreads = new Map(
      threadRows.map((row) => [row.thread_id, decodeAppThread(row.payload_json)] as const),
    );

    expect(decodedThreads.has(fixtures.doneThreadId)).toBe(true);
    expect(decodedThreads.has(fixtures.runningThreadId)).toBe(true);
    expect(decodedThreads.has(fixtures.subtaskChildThreadId)).toBe(true);
    expect(decodedThreads.has(fixtures.doneSubtaskChildThreadId)).toBe(true);
    expect(decodedThreads.has(fixtures.approvalThreadId)).toBe(true);
    expect(decodedThreads.has(fixtures.archivedThreadId)).toBe(true);
    expect(decodedThreads.has(fixtures.butlerThreadId)).toBe(true);
    for (const assistantId of fixtures.specialistAssistantIds) {
      expect(decodedThreads.has(assistantId)).toBe(true);
      expect(decodedThreads.get(assistantId)?.assistantProfile?.kind).toBe("assistant");
    }

    // Dedicated screenshot threads have Chinese titles and compact effort options
    expect(decodedThreads.get(fixtures.runningThreadId)?.title).toBe("修复窄屏底栏额度条");
    expect(decodedThreads.get(fixtures.doneThreadId)?.title).toBe("修复窄屏底栏额度条（已验收）");
    expect(decodedThreads.get(fixtures.approvalThreadId)?.title).toBe("补齐手机操控脱敏护栏");

    // Subtask child threads point to their parent threads
    const childThread = decodedThreads.get(fixtures.subtaskChildThreadId);
    expect(childThread?.lineage.relationshipToParent).toBe("subagent");
    expect(childThread?.lineage.parentThreadId).toBe(fixtures.runningThreadId);

    const doneChildThread = decodedThreads.get(fixtures.doneSubtaskChildThreadId);
    expect(doneChildThread?.lineage.relationshipToParent).toBe("subagent");
    expect(doneChildThread?.lineage.parentThreadId).toBe(fixtures.doneThreadId);

    // Archived thread has archivedAt set
    const archivedRow = threadRows.find((row) => row.thread_id === fixtures.archivedThreadId);
    expect(archivedRow?.archived_at).not.toBeNull();
    expect(decodedThreads.get(fixtures.archivedThreadId)?.archivedAt).not.toBeNull();

    // Butler thread has kind === "butler"
    const butlerThread = decodedThreads.get(fixtures.butlerThreadId);
    expect(butlerThread?.assistantProfile?.kind).toBe("butler");

    // All seeded messages & turn items decode cleanly
    const seededThreadIds = [
      fixtures.doneThreadId,
      fixtures.runningThreadId,
      fixtures.approvalThreadId,
      fixtures.butlerThreadId,
      ...fixtures.specialistAssistantIds,
    ];
    for (const threadId of seededThreadIds) {
      const messages = db
        .prepare(
          "SELECT message_id, payload_json FROM orchestration_v2_projection_messages WHERE thread_id = ?",
        )
        .all(threadId) as unknown as Array<{
        readonly message_id: string;
        readonly payload_json: string;
      }>;
      for (const message of messages) {
        decodeMessage(message.payload_json);
      }
      const turnItems = db
        .prepare(
          "SELECT turn_item_id, type, payload_json FROM orchestration_v2_projection_turn_items WHERE thread_id = ?",
        )
        .all(threadId) as unknown as Array<{
        readonly turn_item_id: string;
        readonly type: string;
        readonly payload_json: string;
      }>;
      for (const item of turnItems) {
        decodeTurnItem(item.payload_json);
      }
    }

    // Running thread has 1 active run, 1 queued follow-up run, flat process steps, and 1 running Codex subagent
    const runningRuns = db
      .prepare("SELECT payload_json FROM orchestration_v2_projection_runs WHERE thread_id = ?")
      .all(fixtures.runningThreadId) as unknown as Array<{ readonly payload_json: string }>;
    const runningRunStatuses = runningRuns.map((row) => decodeRun(row.payload_json).status);
    expect(runningRunStatuses).toContain("running");
    expect(runningRunStatuses).toContain("queued");

    const runningItemTypes = (
      db
        .prepare("SELECT type FROM orchestration_v2_projection_turn_items WHERE thread_id = ?")
        .all(fixtures.runningThreadId) as unknown as Array<{ readonly type: string }>
    ).map((row) => row.type);
    expect(runningItemTypes).toContain("reasoning");
    expect(runningItemTypes).toContain("dynamic_tool");
    expect(runningItemTypes).toContain("file_change");
    expect(runningItemTypes).toContain("command_execution");
    expect(runningItemTypes).toContain("subagent");

    const subagentRows = db
      .prepare("SELECT payload_json FROM orchestration_v2_projection_subagents WHERE thread_id = ?")
      .all(fixtures.runningThreadId) as unknown as Array<{ readonly payload_json: string }>;
    const decodedSubagents = subagentRows.map((row) => decodeSubagent(row.payload_json));
    expect(decodedSubagents.map((entry) => entry.status)).toEqual(["running"]);

    // Completed thread has 3 file changes and 1 completed Codex subagent
    const doneFileChanges = db
      .prepare(
        "SELECT turn_item_id FROM orchestration_v2_projection_turn_items WHERE thread_id = ? AND type = 'file_change'",
      )
      .all(fixtures.doneThreadId);
    expect(doneFileChanges).toHaveLength(3);

    const doneSubagents = (
      db
        .prepare(
          "SELECT payload_json FROM orchestration_v2_projection_subagents WHERE thread_id = ?",
        )
        .all(fixtures.doneThreadId) as unknown as Array<{ readonly payload_json: string }>
    ).map((row) => decodeSubagent(row.payload_json));
    expect(doneSubagents.map((entry) => entry.status)).toEqual(["completed"]);

    // Approval thread has active run, waiting node, pending command runtime request, and approval turn item
    const approvalNodes = db
      .prepare("SELECT payload_json FROM orchestration_v2_projection_nodes WHERE thread_id = ?")
      .all(fixtures.approvalThreadId) as unknown as Array<{ readonly payload_json: string }>;
    expect(approvalNodes.map((row) => decodeNode(row.payload_json).kind)).toContain(
      "approval_request",
    );

    const requestRows = db
      .prepare(
        "SELECT payload_json FROM orchestration_v2_projection_runtime_requests WHERE thread_id = ?",
      )
      .all(fixtures.approvalThreadId) as unknown as Array<{ readonly payload_json: string }>;
    const decodedRequests = requestRows.map((row) => decodeRuntimeRequest(row.payload_json));
    expect(decodedRequests.some((req) => req.kind === "command" && req.status === "pending")).toBe(
      true,
    );

    // 3 scheduled tasks (2 enabled, 1 paused; succeeded + failed) all decode against ScheduledTask
    const scheduledRows = db
      .prepare("SELECT * FROM scheduled_tasks WHERE project_id = ? ORDER BY task_id")
      .all(fixtures.projectId) as unknown as Array<{
      readonly task_id: string;
      readonly title: string;
      readonly prompt: string;
      readonly enabled: number;
      readonly schedule_json: string;
      readonly project_id: string;
      readonly thread_id: string | null;
      readonly thread_mode: string;
      readonly workspace_strategy_json: string;
      readonly model_selection_json: string;
      readonly runtime_mode: string;
      readonly interaction_mode: string;
      readonly created_by: string;
      readonly creation_source: string;
      readonly created_at: string;
      readonly updated_at: string;
      readonly next_run_at: string | null;
      readonly last_run_at: string | null;
      readonly last_run_status: string;
      readonly last_run_error: string | null;
      readonly run_count: number;
    }>;
    expect(scheduledRows).toHaveLength(3);
    const decodedTasks = scheduledRows.map((row) =>
      decodeScheduledTask({
        id: row.task_id,
        title: row.title,
        prompt: row.prompt,
        enabled: row.enabled === 1,
        schedule: decodeSchedule(row.schedule_json),
        projectId: row.project_id,
        threadId: row.thread_id,
        threadMode: row.thread_mode,
        workspaceStrategy: decodeWorkspaceStrategy(row.workspace_strategy_json),
        modelSelection: decodeModelSelection(row.model_selection_json),
        runtimeMode: row.runtime_mode,
        interactionMode: row.interaction_mode,
        createdBy: row.created_by,
        creationSource: row.creation_source,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        nextRunAt: row.next_run_at,
        lastRunAt: row.last_run_at,
        lastRunStatus: row.last_run_status,
        lastRunError: row.last_run_error,
        runCount: row.run_count,
      }),
    );
    expect(decodedTasks.filter((task) => task.enabled)).toHaveLength(2);
    expect(decodedTasks.filter((task) => !task.enabled)).toHaveLength(1);
    expect(decodedTasks.some((task) => task.lastRunStatus === "succeeded")).toBe(true);
    expect(decodedTasks.some((task) => task.lastRunStatus === "failed")).toBe(true);
  } finally {
    db.close();
  }
}

describe("glimmer-ios-screens", () => {
  it("covers all 14 v3 mobile mockup screens without legacy bottom tabs or navigation-tabs", () => {
    const screens = buildGlimmerScreens({
      environmentId: "env-moonbase",
      doneThreadId: GLIMMER_FIXTURE_IDS.doneThreadId,
      approvalThreadId: GLIMMER_FIXTURE_IDS.approvalThreadId,
      runningThreadId: GLIMMER_FIXTURE_IDS.runningThreadId,
      butlerThreadId: GLIMMER_FIXTURE_IDS.butlerThreadId,
    });

    const names = screens.map((screen) => screen.name);
    for (const required of [
      "phone-01-thread-running",
      "phone-02-thread-done",
      "phone-03-approval",
      "phone-04-overview-list",
      "phone-04-overview-board",
      "phone-05-drawer",
      "phone-06-appearance",
      "phone-07-assistants",
      "phone-08-assistant-chat",
      "phone-09-group-chat",
      "phone-10-usage",
      "phone-11-transfer",
      "phone-12-schedule",
      "phone-13-workflows",
      "phone-14-metrics",
    ]) {
      expect(names).toContain(required);
    }

    // Removed legacy settings screen must not remain in the manifest.
    expect(names).not.toContain("settings-navigation-tabs");
    expect(screens.some((screen) => screen.url?.includes("navigation-tabs"))).toBe(false);

    // Drawer navigation covers Assistants and all 6 More sub-pages.
    expect(screens.find((s) => s.name === "phone-07-assistants")?.drawer).toBe("assistants");
    expect(screens.filter((s) => s.drawerMore !== undefined).map((s) => s.drawerMore)).toEqual([
      "discussionRoom",
      "usage",
      "fileTransfer",
      "scheduledTasks",
      "workflows",
      "systemMetrics",
    ]);
  });

  it("matches the real mobile zh/en i18n accessibility labels for drawer and controls", async () => {
    const repoRoot = NodePath.resolve(import.meta.dirname, "..");
    const en = JSON.parse(
      await NodeFSP.readFile(
        NodePath.join(repoRoot, "apps/mobile/src/i18n/translations/en.json"),
        "utf8",
      ),
    ) as Record<string, string>;
    const zh = JSON.parse(
      await NodeFSP.readFile(
        NodePath.join(repoRoot, "apps/mobile/src/i18n/translations/zh.json"),
        "utf8",
      ),
    ) as Record<string, string>;

    const zhValuesFor = (english: string) =>
      Object.entries(en)
        .filter(([, value]) => value === english)
        .map(([key]) => zh[key])
        .filter((value): value is string => typeof value === "string");

    const expectBothLocalesMatch = (english: string, pattern: RegExp) => {
      expect(pattern.test(english)).toBe(true);
      const translations = zhValuesFor(english);
      expect(translations.length).toBeGreaterThan(0);
      expect(translations.some((label) => pattern.test(label))).toBe(true);
    };

    expectBothLocalesMatch("Open sidebar drawer", DRAWER_UI_LABELS.drawerButton);
    expectBothLocalesMatch("Show sidebar", DRAWER_UI_LABELS.drawerButton);
    expectBothLocalesMatch("More", DRAWER_UI_LABELS.moreToggle);
    expectBothLocalesMatch("Overview", DRAWER_UI_LABELS.primary.overview);
    expect(
      DRAWER_UI_LABELS.primary.overview.test(
        (zhValuesFor("Overview, {count} waiting for approval")[0] ?? "").replace("{count}", "1"),
      ),
    ).toBe(true);
    expectBothLocalesMatch("Assistants", DRAWER_UI_LABELS.primary.assistants);
    expectBothLocalesMatch("Group chat", DRAWER_UI_LABELS.more.discussionRoom);
    expectBothLocalesMatch("Usage", DRAWER_UI_LABELS.more.usage);
    expectBothLocalesMatch("Transfer", DRAWER_UI_LABELS.more.fileTransfer);
    expectBothLocalesMatch("Schedule", DRAWER_UI_LABELS.more.scheduledTasks);
    expectBothLocalesMatch("Workflows", DRAWER_UI_LABELS.more.workflows);
    expect(
      DRAWER_UI_LABELS.more.workflows.test("point.3.connected.trianglepath.dotted, 工作流"),
    ).toBe(true);
    expectBothLocalesMatch("Metrics", DRAWER_UI_LABELS.more.systemMetrics);
    expectBothLocalesMatch("Pull requests", DRAWER_UI_LABELS.more.pullRequests);
    expectBothLocalesMatch("Issues", DRAWER_UI_LABELS.more.issues);
    expectBothLocalesMatch("Subscription quota, tap to view details", DRAWER_UI_LABELS.quotaBar);
    expectBothLocalesMatch("Close subscription quota", DRAWER_UI_LABELS.quotaClose);
    expect(
      DRAWER_UI_LABELS.modelPill.test(
        (zhValuesFor("Switch model: {model}")[0] ?? "").replace("{model}", "GPT-5.4"),
      ),
    ).toBe(true);
    expectBothLocalesMatch("Butler", DRAWER_UI_LABELS.butlerEntry);
  });

  it("self-seeds cleanly when the showcase DB is empty or uses custom project/thread IDs", async () => {
    const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "glimmer-shots-empty-"));
    const emptyDbPath = NodePath.join(dir, "empty.sqlite");
    const customDbPath = NodePath.join(dir, "custom.sqlite");
    try {
      // Case 1: completely empty schema (no projects, no imported threads)
      const emptyDb = new NodeSqlite.DatabaseSync(emptyDbPath);
      createEmptyShowcaseSchema(emptyDb);
      emptyDb.close();

      const fromEmpty = seedGlimmerShowcaseExtras({
        dbPath: emptyDbPath,
        environmentId: "env-empty",
        now: Date.parse("2026-12-09T12:00:00.000Z"),
      });
      assertAllSeededFixturesDecodeAndExist(emptyDbPath, fromEmpty);

      // Case 2: non-standard project & thread IDs (no 't3code' or 'remote-command-center')
      const customDb = new NodeSqlite.DatabaseSync(customDbPath);
      createEmptyShowcaseSchema(customDb);
      customDb
        .prepare(
          `INSERT INTO projection_projects (
            project_id, title, workspace_root, default_model_selection_json, scripts_json,
            created_at, updated_at, deleted_at
          ) VALUES (?, ?, ?, ?, '[]', ?, ?, NULL)`,
        )
        .run(
          "custom-proj",
          "Custom Repo",
          "/tmp/custom-repo",
          JSON.stringify({ instanceId: "codex", model: "gpt-5.4" }),
          "2026-12-08T00:00:00.000Z",
          "2026-12-09T11:00:00.000Z",
        );
      customDb
        .prepare(
          `INSERT INTO orchestration_v2_projection_threads (
            thread_id, project_id, title, default_provider, provider_instance_id,
            runtime_mode, interaction_mode, active_provider_thread_id,
            created_at, updated_at, archived_at, deleted_at, payload_json
          ) VALUES (?, ?, ?, 'codex', 'codex', 'full-access', 'default', NULL, ?, ?, NULL, NULL, ?)`,
        )
        .run(
          "custom-thread-1",
          "custom-proj",
          "Existing Custom Thread",
          "2026-12-09T10:00:00.000Z",
          "2026-12-09T11:00:00.000Z",
          JSON.stringify({
            createdBy: "system",
            creationSource: "server",
            id: "custom-thread-1",
            projectId: "custom-proj",
            title: "Existing Custom Thread",
            providerInstanceId: "codex",
            modelSelection: { instanceId: "codex", model: "gpt-5.4" },
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: "main",
            worktreePath: "/tmp/custom-repo",
            activeProviderThreadId: null,
            lineage: {
              parentThreadId: null,
              relationshipToParent: null,
              rootThreadId: "custom-thread-1",
            },
            forkedFrom: null,
            createdAt: "2026-12-09T10:00:00.000Z",
            updatedAt: "2026-12-09T11:00:00.000Z",
            archivedAt: null,
            settledOverride: null,
            settledAt: null,
            lastVisitedAt: null,
            deletedAt: null,
          }),
        );
      customDb.close();

      const fromCustom = seedGlimmerShowcaseExtras({
        dbPath: customDbPath,
        environmentId: "env-custom",
        now: Date.parse("2026-12-09T12:00:00.000Z"),
      });
      expect(fromCustom.projectId).toBe("custom-proj");
      expect(fromCustom.doneThreadId).toBe(GLIMMER_FIXTURE_IDS.doneThreadId);
      assertAllSeededFixturesDecodeAndExist(customDbPath, fromCustom);
      // Preserves existing English/custom threads untouched alongside Chinese showcase fixtures.
      const verifyCustom = new NodeSqlite.DatabaseSync(customDbPath);
      try {
        const preserved = verifyCustom
          .prepare("SELECT thread_id FROM orchestration_v2_projection_threads WHERE thread_id = ?")
          .get("custom-thread-1") as { readonly thread_id: string } | undefined;
        expect(preserved?.thread_id).toBe("custom-thread-1");
      } finally {
        verifyCustom.close();
      }
    } finally {
      await NodeFSP.rm(dir, { recursive: true, force: true });
    }
  });

  it("serves decodable HTTP quota payloads for Claude, Codex, and Gemini", async () => {
    const quotaServer = await startGlimmerQuotaFixtureServer(
      Date.parse("2026-12-09T12:00:00.000Z"),
    );
    try {
      const [claudeRes, codexRes, geminiRes] = await Promise.all([
        fetch(`${quotaServer.baseUrl}/claude.json`),
        fetch(`${quotaServer.baseUrl}/codex.json`),
        fetch(`${quotaServer.baseUrl}/gemini.json`),
      ]);
      expect(claudeRes.status).toBe(200);
      expect(codexRes.status).toBe(200);
      expect(geminiRes.status).toBe(200);

      const claude = decodeHttpQuotaResponse(await claudeRes.text());
      const codex = decodeHttpQuotaResponse(await codexRes.text());
      const gemini = decodeHttpQuotaResponse(await geminiRes.text());

      expect(claude.accounts[0]?.providerInstanceId).toBe("claudeAgent");
      expect(claude.accounts[0]?.windows[0]?.usedPercent).toBe(68);
      expect(codex.accounts).toHaveLength(2);
      expect(codex.accounts[0]?.providerInstanceId).toBe("codex");
      expect(gemini.accounts[0]?.providerInstanceId).toBe("antigravity");
      expect(gemini.accounts[0]?.windows[0]?.usedPercent).toBe(22);
    } finally {
      await quotaServer.close();
    }
  });

  it("boots the real showcase server with quota/transfer pre-boot files, seeds all v3 fixtures, and decodes every row", async () => {
    const rootDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "glimmer-shots-live-"));
    const servers: NodeChildProcess.ChildProcess[] = [];
    let quotaServer: GlimmerQuotaFixtureServer | null = null;
    try {
      const selected = SHOWCASE_ENVIRONMENTS.slice(0, 1);
      const primarySpec = selected[0]!;
      quotaServer = await startGlimmerQuotaFixtureServer();
      await seedGlimmerShowcasePreBootFiles({
        baseDir: NodePath.join(rootDir, "environments", primarySpec.id),
        quotaBaseUrl: quotaServer.baseUrl,
      });

      const [environment] = await startShowcaseEnvironments(
        rootDir,
        (server) => servers.push(server),
        selected,
      );
      expect(environment).toBeDefined();
      if (!environment) return;

      const readyResponse = await waitForShowcaseServerReady(environment.port, 60_000);
      expect(readyResponse.status).toBe(200);

      const dbPath = NodePath.join(environment.baseDir, "userdata", "statev2.sqlite");
      const fixtures = seedGlimmerShowcaseExtras({
        dbPath,
        environmentId: environment.environmentId,
      });

      assertAllSeededFixturesDecodeAndExist(dbPath, fixtures);

      // Verify pre-boot settings.json and file-transfer/index.json persisted intact
      const settingsJson = JSON.parse(
        await NodeFSP.readFile(
          NodePath.join(environment.baseDir, "userdata", "settings.json"),
          "utf8",
        ),
      ) as { readonly usageLimitSources?: Record<string, unknown> };
      expect(Object.keys(settingsJson.usageLimitSources ?? {}).toSorted()).toEqual([
        "glimmer-claude",
        "glimmer-codex",
        "glimmer-gemini",
      ]);

      const transferIndex = JSON.parse(
        await NodeFSP.readFile(
          NodePath.join(environment.baseDir, "userdata", "file-transfer", "index.json"),
          "utf8",
        ),
      ) as { readonly items: ReadonlyArray<{ readonly name: string }> };
      expect(transferIndex.items).toHaveLength(5);

      // Verify SQLite triggers populated thread item counts for every interactive fixture thread.
      const countDb = new NodeSqlite.DatabaseSync(dbPath, { timeout: 15_000 });
      try {
        const counts = new Map(
          (
            countDb
              .prepare(
                "SELECT thread_id, item_count FROM orchestration_v2_projection_thread_item_counts",
              )
              .all() as unknown as Array<{
              readonly thread_id: string;
              readonly item_count: number;
            }>
          ).map((row) => [row.thread_id, row.item_count] as const),
        );
        expect(counts.get(fixtures.doneThreadId) ?? 0).toBeGreaterThan(0);
        expect(counts.get(fixtures.runningThreadId) ?? 0).toBeGreaterThan(0);
        expect(counts.get(fixtures.approvalThreadId) ?? 0).toBeGreaterThan(0);
        expect(counts.get(fixtures.butlerThreadId) ?? 0).toBeGreaterThan(0);
      } finally {
        countDb.close();
      }

      // Screen list built from resolved live fixtures references real seeded IDs
      const screens = buildGlimmerScreens(fixtures);
      expect(screens.find((s) => s.name === "phone-01-thread-running")?.url).toBe(
        `threads/${fixtures.environmentId}/${fixtures.runningThreadId}`,
      );
      expect(screens.find((s) => s.name === "phone-02-thread-done")?.url).toBe(
        `threads/${fixtures.environmentId}/${fixtures.doneThreadId}`,
      );
      expect(screens.find((s) => s.name === "phone-03-approval")?.url).toBe(
        `threads/${fixtures.environmentId}/${fixtures.approvalThreadId}`,
      );
      expect(screens.find((s) => s.name === "phone-08-assistant-chat")?.url).toBe(
        `assistants/chat/${fixtures.environmentId}/${fixtures.butlerThreadId}/${fixtures.butlerThreadId}`,
      );
    } finally {
      await Promise.all(servers.map((server) => stopProcess(server)));
      await quotaServer?.close();
      await NodeFSP.rm(rootDir, { recursive: true, force: true });
    }
  });
});
