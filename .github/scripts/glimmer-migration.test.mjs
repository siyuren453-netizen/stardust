import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeTest from "node:test";

const migrate = (env, source, target, ...flags) => {
  const args = ["--source-dir", source, "--target-dir", target, ...flags];
  return NodeChildProcess.spawnSync(
    process.execPath,
    ["scripts/migrate-from-stardust.ts", ...args],
    {
      encoding: "utf8",
      env,
    },
  );
};

NodeTest.test(
  "migration snapshots a committed WAL, never installs an orphan, and leaves the original alone",
  (t) => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "glimmer-migrate-test-"));
    t.after(() => NodeFS.rmSync(dir, { recursive: true, force: true }));
    const from = NodePath.join(dir, "source");
    const to = NodePath.join(dir, "target");
    NodeFS.mkdirSync(from);
    const env = { ...process.env };
    // A developer may be running Glimmer against a different data directory.
    // Only the child handling these temporary databases sees the test process list.
    if (NodePath.sep === "/") {
      NodeFS.writeFileSync(NodePath.join(dir, "ps"), '#!/bin/sh\necho "$TEST_RUNNING_APP"\n', {
        mode: 0o700,
      });
      env.PATH = dir + NodePath.delimiter + env.PATH;
      env.TEST_RUNNING_APP = "Glimmer";
      const busy = migrate(env, from, to, "--dry-run");
      NodeAssert.notEqual(busy.status, 0);
      NodeAssert.match(busy.stdout + busy.stderr, /目标微光仍在运行/u);
      env.TEST_RUNNING_APP = "";
    }
    const db = "statev2.sqlite";
    const main = NodePath.join(from, db);
    const dest = NodePath.join(to, db);
    const source = new NodeSqlite.DatabaseSync(main);
    try {
      source.exec(
        "PRAGMA journal_mode = WAL; CREATE TABLE items(value); INSERT INTO items VALUES (42)",
      );
      const bytes = NodeFS.readFileSync(main + "-wal");
      const preview = migrate(env, from, to, "--dry-run");
      NodeAssert.equal(preview.status, 0, preview.stderr + preview.stdout);
      NodeAssert.ok(!NodeFS.existsSync(to));
      NodeFS.mkdirSync(to);
      for (const ext of ["", "-shm", "-wal"]) NodeFS.writeFileSync(dest + ext, "old" + ext);
      const result = migrate(env, from, to);
      NodeAssert.equal(result.status, 0, result.stderr + result.stdout);
      NodeAssert.deepEqual(NodeFS.readFileSync(main + "-wal"), bytes);
      NodeAssert.ok(!NodeFS.existsSync(dest + "-wal") && !NodeFS.existsSync(dest + "-shm"));
      const copy = new NodeSqlite.DatabaseSync(dest);
      try {
        NodeAssert.equal(copy.prepare("SELECT value FROM items").get().value, 42);
      } finally {
        copy.close();
      }
      const backups = NodePath.join(dir, "backups");
      const saved = NodePath.join(backups, NodeFS.readdirSync(backups)[0]);
      for (const ext of ["", "-shm", "-wal"])
        NodeAssert.equal(NodeFS.readFileSync(NodePath.join(saved, db + ext), "utf8"), "old" + ext);
    } finally {
      source.close();
    }
    const snapshot = NodeFS.readFileSync(dest);
    NodeFS.writeFileSync(main, "malformed database");
    NodeAssert.notEqual(migrate(env, from, to).status, 0);
    NodeAssert.deepEqual(NodeFS.readFileSync(dest), snapshot);
    NodeFS.unlinkSync(main);
    NodeFS.writeFileSync(main + "-wal", "orphan");
    NodeAssert.notEqual(migrate(env, from, to).status, 0);
    NodeAssert.deepEqual(NodeFS.readFileSync(dest), snapshot);
  },
);
