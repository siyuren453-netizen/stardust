// @effect-diagnostics nodeBuiltinImport:off - Script test inspects sqlite fixtures in a temp directory.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { describe, expect, it } from "vite-plus/test";

import {
  buildGlimmerScreens,
  GLIMMER_FIXTURE_IDS,
  seedGlimmerShowcaseExtras,
} from "./glimmer-ios-screens.ts";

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

  it("seeds running, subtask, live approval, archived, butler, and scheduled task fixtures cleanly", async () => {
    const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "glimmer-shots-test-"));
    const dbPath = NodePath.join(dir, "statev2.sqlite");
    try {
      const db = new NodeSqlite.DatabaseSync(dbPath);
      db.exec(`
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
          driver TEXT,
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
          thread_mode TEXT NOT NULL DEFAULT 'new_thread'
        );
      `);
      const nowIso = "2026-12-09T12:00:00.000Z";
      const template = {
        createdBy: "system",
        creationSource: "server",
        id: GLIMMER_FIXTURE_IDS.doneThreadId,
        projectId: GLIMMER_FIXTURE_IDS.projectId,
        title: "Make remote coding feel local",
        providerInstanceId: "codex",
        modelSelection: { instanceId: "codex", model: "gpt-5.4" },
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: "feat/remote-command-center",
        worktreePath: "/tmp/t3code",
        lineage: {
          parentThreadId: null,
          relationshipToParent: null,
          rootThreadId: GLIMMER_FIXTURE_IDS.doneThreadId,
        },
        forkedFrom: null,
        createdAt: nowIso,
        updatedAt: nowIso,
        archivedAt: null,
        settledOverride: null,
        settledAt: null,
        unsettledAt: null,
        snoozedUntil: null,
        snoozedAt: null,
        pinnedAt: null,
        autoSettleDisabledAt: null,
        pinOrderKey: null,
        lastVisitedAt: null,
        deletedAt: null,
      };
      db.prepare(
        `INSERT INTO orchestration_v2_projection_threads VALUES (?, 't3code', ?, 'codex', 'codex', 'full-access', 'default', NULL, ?, ?, NULL, NULL, ?)`,
      ).run(
        GLIMMER_FIXTURE_IDS.doneThreadId,
        template.title,
        nowIso,
        nowIso,
        JSON.stringify(template),
      );
      db.close();

      seedGlimmerShowcaseExtras({
        dbPath,
        environmentId: "env-moonbase",
        now: Date.parse(nowIso),
      });

      const verify = new NodeSqlite.DatabaseSync(dbPath, { readOnly: true });
      const reqCount = (
        verify
          .prepare(
            "SELECT COUNT(*) AS count FROM orchestration_v2_projection_runtime_requests WHERE status = 'pending'",
          )
          .get() as { count: number }
      ).count;
      const subagentCount = (
        verify
          .prepare(
            "SELECT COUNT(*) AS count FROM orchestration_v2_projection_subagents WHERE thread_id = ?",
          )
          .get(GLIMMER_FIXTURE_IDS.runningThreadId) as { count: number }
      ).count;
      const archivedCount = (
        verify
          .prepare(
            "SELECT COUNT(*) AS count FROM orchestration_v2_projection_threads WHERE archived_at IS NOT NULL",
          )
          .get() as { count: number }
      ).count;
      const scheduledCount = (
        verify.prepare("SELECT COUNT(*) AS count FROM scheduled_tasks").get() as { count: number }
      ).count;
      verify.close();

      expect(reqCount).toBe(1);
      expect(subagentCount).toBe(2);
      expect(archivedCount).toBe(1);
      expect(scheduledCount).toBe(3);
    } finally {
      await NodeFSP.rm(dir, { recursive: true, force: true });
    }
  });
});
