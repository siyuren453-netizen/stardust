// @effect-diagnostics nodeBuiltinImport:off -- These fixtures exercise synchronous SQLite and filesystem operations during application startup.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { afterEach, beforeEach, expect, it } from "vite-plus/test";

import {
  HISTORY_RECOVERY_MARKER,
  recoverInitializedServerProfile,
} from "./stardustInitializedProfileRecovery.ts";

let root: string, source: string, destination: string;
const state = (dir: string) => NodePath.join(dir, "statev2.sqlite");
const owner = (dir: string) => NodePath.join(dir, "server-owner.sqlite");
function open(dir: string, fn: (db: NodeSqlite.DatabaseSync) => void) {
  const db = new NodeSqlite.DatabaseSync(state(dir));
  try {
    fn(db);
  } finally {
    db.close();
  }
}
function insertOld(db: NodeSqlite.DatabaseSync) {
  db.exec(
    "INSERT INTO orchestration_v2_projection_threads VALUES ('old'); INSERT INTO orchestration_events VALUES (20, 'message'); UPDATE sqlite_sequence SET seq = 40 WHERE name = 'orchestration_events'; UPDATE orchestration_v2_projection_metadata SET last_sequence = 40",
  );
}
const recover = () => recoverInitializedServerProfile(source, destination);
beforeEach(() => {
  root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "stardust-recovery-test-"));
  source = NodePath.join(root, "before");
  destination = NodePath.join(root, "after");
  for (const dir of [source, destination]) {
    NodeFS.mkdirSync(NodePath.join(dir, "attachments"), { recursive: true });
    new NodeSqlite.DatabaseSync(owner(dir)).close();
    open(dir, (db) =>
      db.exec(`
      CREATE TABLE orchestration_events (sequence INTEGER PRIMARY KEY AUTOINCREMENT, message TEXT);
      CREATE TABLE orchestration_v2_projection_threads (thread_id TEXT PRIMARY KEY);
      CREATE TABLE orchestration_v2_projection_metadata (projection_name TEXT PRIMARY KEY, last_sequence INTEGER);
      INSERT INTO orchestration_v2_projection_metadata VALUES ('thread-projections', 0);
      CREATE TABLE auth_sessions (id TEXT PRIMARY KEY);
      CREATE TABLE mcp_app_model_context (thread_id TEXT, text TEXT);
      CREATE TABLE task_folders (root TEXT, project_id TEXT);
      CREATE TABLE orchestration_v2_projection_messages (payload_json TEXT);
      CREATE TABLE scheduled_tasks (id TEXT PRIMARY KEY);
      CREATE TABLE orchestration_v2_effect_outbox (status TEXT);
    `),
    );
  }
});
afterEach(() => NodeFS.rmSync(root, { recursive: true, force: true }));

it("recovers committed WAL rows and attachments and retains the new desktop login", () => {
  const file = NodePath.join("attachments", "photo.png");
  NodeFS.writeFileSync(NodePath.join(source, file), "image");
  NodeFS.writeFileSync(NodePath.join(destination, "settings.json"), '{"keep":true}');
  open(destination, (db) => db.exec("INSERT INTO auth_sessions VALUES ('new-device')"));
  open(source, (db) => {
    db.exec(
      "PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; INSERT INTO auth_sessions VALUES ('old-device')",
    );
    insertOld(db);
    db.exec(`INSERT INTO orchestration_v2_projection_messages VALUES ('{"attachments":[{"id":"photo","type":"image"}]}');
      INSERT INTO mcp_app_model_context VALUES ('old','context'); INSERT INTO task_folders VALUES ('folder', 'project')`);
    expect(NodeFS.statSync(state(source) + "-wal").size).toBeGreaterThan(0);
    expect(recover()).toBe(true);
    expect(
      db.prepare("SELECT thread_id FROM orchestration_v2_projection_threads").get()?.thread_id,
    ).toBe("old");
  });
  open(destination, (db) => {
    expect(db.prepare("SELECT message FROM orchestration_events").get()?.message).toBe("message");
    expect(db.prepare("SELECT text FROM mcp_app_model_context").get()?.text).toBe("context");
    expect(db.prepare("SELECT root FROM task_folders").get()?.root).toBe("folder");
    const attachmentId = db
      .prepare(
        "SELECT json_extract(payload_json, '$.attachments[0].id') AS id FROM orchestration_v2_projection_messages",
      )
      .get()?.id;
    expect(
      NodeFS.readFileSync(
        NodePath.join(destination, "attachments", String(attachmentId) + ".png"),
        "utf8",
      ),
    ).toBe("image");
    expect(db.prepare("SELECT id FROM auth_sessions").all()).toEqual([{ id: "new-device" }]);
    expect(
      db.prepare("INSERT INTO orchestration_events(message) VALUES ('next')").run().lastInsertRowid,
    ).toBe(41);
    db.exec(
      "DELETE FROM orchestration_events; DELETE FROM orchestration_v2_projection_threads; UPDATE orchestration_v2_projection_metadata SET last_sequence = 0",
    );
  });
  expect(NodeFS.readFileSync(NodePath.join(destination, file), "utf8")).toBe("image");
  expect(NodeFS.readFileSync(NodePath.join(destination, "settings.json"), "utf8")).toBe(
    '{"keep":true}',
  );
  NodeFS.unlinkSync(NodePath.join(destination, HISTORY_RECOVERY_MARKER));
  expect(recover()).toBe(false);
  expect(NodeFS.existsSync(NodePath.join(destination, HISTORY_RECOVERY_MARKER))).toBe(true);
  open(destination, (db) =>
    expect(db.prepare("SELECT * FROM orchestration_events").all()).toEqual([]),
  );
});

it.each([
  "INSERT INTO orchestration_v2_projection_threads VALUES ('new')",
  "INSERT INTO orchestration_events(message) VALUES ('even a deleted project has history')",
  "INSERT INTO scheduled_tasks VALUES ('new-task')",
  "CREATE TABLE future_user_data (id TEXT); INSERT INTO future_user_data VALUES ('kept')",
])("protects an existing destination containing %s", (sql) => {
  open(source, insertOld);
  open(destination, (db) => db.exec(sql));
  expect(recover()).toBe(false);
  expect(NodeFS.existsSync(NodePath.join(destination, HISTORY_RECOVERY_MARKER))).toBe(false);
});

it("leaves the ownership inode and both histories intact while a server is running", () => {
  open(source, insertOld);
  const first = NodeFS.statSync(owner(destination)).ino;
  const held = new NodeSqlite.DatabaseSync(owner(destination));
  try {
    held.exec("BEGIN EXCLUSIVE");
    expect(recover()).toBe(false);
    expect(NodeFS.statSync(owner(destination)).ino).toBe(first);
  } finally {
    held.close();
  }
  expect(recover()).toBe(true);
  expect(NodeFS.statSync(owner(destination)).ino).toBe(first);
});

it("rolls back the import on an attachment collision and retries safely with identical attachments", () => {
  open(source, insertOld);
  for (const [dir, content] of [
    [source, "old"],
    [destination, "new"],
  ] as const) {
    NodeFS.writeFileSync(NodePath.join(dir, "attachments", "same-id.png"), content);
  }
  expect(recover()).toBe(false);
  open(destination, (db) =>
    expect(db.prepare("SELECT * FROM orchestration_events").all()).toEqual([]),
  );
  expect(
    NodeFS.readFileSync(NodePath.join(destination, "attachments", "same-id.png"), "utf8"),
  ).toBe("new");
  NodeFS.writeFileSync(NodePath.join(destination, "attachments", "same-id.png"), "old");
  expect(recover()).toBe(true);
});
it("creates an absent lock only when the server runtime is inactive", () => {
  open(source, insertOld);
  NodeFS.unlinkSync(owner(destination));
  const runtime = NodePath.join(destination, "server-runtime.json");
  NodeFS.writeFileSync(runtime, JSON.stringify({ pid: process.pid }));
  expect(recover()).toBe(false);
  expect(NodeFS.existsSync(owner(destination))).toBe(false);
  NodeFS.unlinkSync(runtime);
  expect(recover()).toBe(true);
  expect(NodeFS.statSync(owner(destination)).isFile()).toBe(true);
});
it("does not revive queued external operations", () => {
  open(source, (db) => {
    insertOld(db);
    db.exec("INSERT INTO orchestration_v2_effect_outbox VALUES ('pending')");
  });
  expect(recover()).toBe(false);
});
it("rolls back the whole database on a failed insert, allowing a future retry", () => {
  open(source, insertOld);
  open(destination, (db) =>
    db.exec(
      "CREATE TRIGGER fail_event BEFORE INSERT ON orchestration_events BEGIN SELECT RAISE(ABORT, 'temporary'); END",
    ),
  );
  expect(recover).toThrow("temporary");
  open(destination, (db) => {
    expect(db.prepare("SELECT * FROM orchestration_v2_projection_threads").all()).toEqual([]);
    expect(
      db.prepare("SELECT last_sequence FROM orchestration_v2_projection_metadata").get()
        ?.last_sequence,
    ).toBe(0);
    db.exec("DROP TRIGGER fail_event");
  });
  expect(recover()).toBe(true);
});
