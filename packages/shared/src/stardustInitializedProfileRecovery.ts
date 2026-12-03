// @effect-diagnostics nodeBuiltinImport:off -- Recovery must complete before either desktop or CLI opens the server profile.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

export const HISTORY_RECOVERY_MARKER = "stardust-recovered-history-v1";
const RECEIPT_TABLE = "stardust_history_recovery_v1";
const METADATA = "orchestration_v2_projection_metadata";
const THREADS = "orchestration_v2_projection_threads";
const DERIVED = new Set([
  "orchestration_v2_projection_thread_item_counts",
  "orchestration_v2_projection_turn_item_counts",
]);

const stat = (file: string) => NodeFS.lstatSync(file, { throwIfNoEntry: false });
const identifier = (value: string) => '"' + value.replaceAll('"', '""') + '"';

function regularDatabase(file: string) {
  return (
    stat(file)?.isFile() &&
    ["-wal", "-shm", "-journal"].every((suffix) => {
      const sidecar = stat(file + suffix);
      return !sidecar || sidecar.isFile();
    })
  );
}

function tables(db: NodeSqlite.DatabaseSync, schema: "main" | "previous") {
  return db
    .prepare("SELECT name FROM pragma_table_list WHERE schema = ? AND type = 'table' ORDER BY name")
    .all(schema)
    .map((row) => String(row.name));
}

function hasRows(
  db: NodeSqlite.DatabaseSync,
  schema: "main" | "previous",
  name: string,
  condition = "1",
) {
  return !!db
    .prepare(`SELECT 1 FROM ${schema}.${identifier(name)} WHERE ${condition} LIMIT 1`)
    .get();
}

function canRestore(db: NodeSqlite.DatabaseSync, names: string[]) {
  if (!names.includes(THREADS) || !names.includes(METADATA)) return false;
  // Device sign-in and migrations are expected on the first launch. All other populated
  // tables, including unknown future tables and deleted-project events, protect this profile.
  return names.every((name) => {
    if (name.startsWith("sqlite_") || name === "effect_sql_migrations" || name.startsWith("auth_"))
      return true;
    const filter =
      name === METADATA ? "projection_name <> 'thread-projections' OR last_sequence <> 0" : "1";
    return !hasRows(db, "main", name, filter);
  });
}

function isHistoryTable(name: string) {
  return (
    name.startsWith("orchestration_") ||
    name.startsWith("projection_") ||
    name === "provider_session_runtime" ||
    name === "mcp_app_model_context" ||
    name === "task_folders"
  );
}

function equalFiles(left: string, right: string) {
  if (NodeFS.statSync(left).size !== NodeFS.statSync(right).size) return false;
  const a = NodeFS.openSync(left, "r");
  try {
    const b = NodeFS.openSync(right, "r");
    try {
      const x = Buffer.allocUnsafe(65536);
      const y = Buffer.allocUnsafe(65536);
      for (;;) {
        const count = NodeFS.readSync(a, x);
        if (NodeFS.readSync(b, y) !== count || !x.subarray(0, count).equals(y.subarray(0, count)))
          return false;
        if (!count) return true;
      }
    } finally {
      NodeFS.closeSync(b);
    }
  } finally {
    NodeFS.closeSync(a);
  }
}

function collectAttachments(
  source: string,
  destination: string,
  files: Array<[string, string]>,
): boolean {
  const from = stat(source);
  const to = stat(destination);
  if (!from) return true;
  if (from.isDirectory() && (!to || to.isDirectory())) {
    return NodeFS.readdirSync(source).every((entry) =>
      collectAttachments(NodePath.join(source, entry), NodePath.join(destination, entry), files),
    );
  }
  if (!from.isFile()) return false;
  if (to) return to.isFile() && equalFiles(source, destination);
  files.push([source, destination]);
  return true;
}

function recordFileReceipt(destination: string) {
  // The SQLite receipt commits atomically with the history. This file only saves
  // opening SQLite on subsequent launches and can be retried if the disk is full.
  try {
    NodeFS.writeFileSync(NodePath.join(destination, HISTORY_RECOVERY_MARKER), "recovered\n", {
      flag: "wx",
      mode: 0o600,
    });
  } catch {
    /* The database already contains the authoritative receipt. */
  }
}

function existingServerMayBeLive(directory: string) {
  const file = NodePath.join(directory, "server-runtime.json");
  const info = stat(file);
  if (!info) return false;
  if (!info.isFile() || info.size > 65536) return true;
  const runtime: unknown = JSON.parse(NodeFS.readFileSync(file, "utf8"));
  if (
    typeof runtime !== "object" ||
    !runtime ||
    !("pid" in runtime) ||
    typeof runtime.pid !== "number" ||
    !Number.isSafeInteger(runtime.pid) ||
    runtime.pid <= 0
  )
    return true;
  try {
    process.kill(runtime.pid, 0);
    return true;
  } catch (error) {
    return !(error instanceof Error && "code" in error && error.code === "ESRCH");
  }
}

function restoreLocked(
  source: string,
  destination: string,
  sourceDb: string,
  db: NodeSqlite.DatabaseSync,
) {
  db.exec("PRAGMA foreign_keys = ON; BEGIN IMMEDIATE; PRAGMA defer_foreign_keys = ON");
  const targetTables = tables(db, "main");
  if (targetTables.includes(RECEIPT_TABLE)) {
    recordFileReceipt(destination);
    return false;
  }
  if (!canRestore(db, targetTables)) return false;

  const staging = NodeFS.mkdtempSync(NodePath.join(destination, ".history-recovery-"));
  try {
    const snapshot = NodePath.join(staging, "history.sqlite");
    const old = new NodeSqlite.DatabaseSync(sourceDb, { readOnly: true });
    try {
      if (
        !tables(old, "main").some(
          (name) =>
            (name === THREADS || name === "projection_threads") && hasRows(old, "main", name),
        )
      )
        return false;
      old.prepare("VACUUM INTO ?").run(snapshot);
    } finally {
      old.close();
    }
    db.prepare("ATTACH DATABASE ? AS previous").run(snapshot);
    if (db.prepare("PRAGMA previous.quick_check(1)").get()?.quick_check !== "ok") return false;

    const sourceTables = tables(db, "previous").filter(isHistoryTable);
    // Older and newer copies can carry different migration layouts. Never mark a partial
    // projection/event history as restored or silently drop an unfamiliar source column.
    if (
      !sourceTables.every((name) => targetTables.includes(name)) ||
      !sourceTables.includes(METADATA)
    )
      return false;
    if (
      sourceTables.includes("orchestration_v2_effect_outbox") &&
      hasRows(db, "previous", "orchestration_v2_effect_outbox", "status IN ('pending', 'running')")
    )
      return false;
    if (
      sourceTables.includes("orchestration_v2_projection_runs") &&
      hasRows(
        db,
        "previous",
        "orchestration_v2_projection_runs",
        "status NOT IN ('completed', 'interrupted', 'failed', 'cancelled', 'rolled_back')",
      )
    )
      return false;
    const files: Array<[string, string]> = [];
    if (
      !collectAttachments(
        NodePath.join(source, "attachments"),
        NodePath.join(destination, "attachments"),
        files,
      )
    )
      return false;

    db.exec(`DELETE FROM main.${METADATA}`);
    // Insert threads ahead of messages: the full-text index trigger needs the thread lineage.
    const ordered = [THREADS, ...sourceTables.filter((name) => name !== THREADS)];
    for (const name of ordered) {
      if (DERIVED.has(name) || !sourceTables.includes(name)) continue;
      const columns = db
        .prepare("SELECT name FROM pragma_table_info(?, 'previous') ORDER BY cid")
        .all(name)
        .map((row) => identifier(String(row.name)))
        .join(", ");
      const table = identifier(name);
      db.exec(`INSERT INTO main.${table} (${columns}) SELECT ${columns} FROM previous.${table}`);
    }
    if (
      targetTables.includes("sqlite_sequence") &&
      tables(db, "previous").includes("sqlite_sequence")
    ) {
      // Event pruning can leave the event cursor above the largest surviving row.
      for (const name of sourceTables) {
        const cursor = db
          .prepare("SELECT seq FROM previous.sqlite_sequence WHERE name = ?")
          .get(name);
        if (cursor) {
          const updated = db
            .prepare("UPDATE main.sqlite_sequence SET seq = MAX(seq, ?) WHERE name = ?")
            .run(cursor.seq!, name);
          if (!updated.changes)
            db.prepare("INSERT INTO main.sqlite_sequence(name, seq) VALUES (?, ?)").run(
              name,
              cursor.seq!,
            );
        }
      }
    }
    if (db.prepare("PRAGMA main.foreign_key_check").get()) return false;

    for (const [from, to] of files) {
      NodeFS.mkdirSync(NodePath.dirname(to), { recursive: true, mode: 0o700 });
      const completed = NodePath.join(staging, "attachment");
      NodeFS.copyFileSync(from, completed, NodeFS.constants.COPYFILE_EXCL);
      // A crash can leave complete attachments ahead of the database commit. A retry
      // verifies their contents. An existing destination file is never overwritten.
      NodeFS.linkSync(completed, to);
      NodeFS.unlinkSync(completed);
    }
    db.exec(
      `CREATE TABLE ${RECEIPT_TABLE} (complete INTEGER PRIMARY KEY); INSERT INTO ${RECEIPT_TABLE} VALUES (1); COMMIT`,
    );
    recordFileReceipt(destination);
    return true;
  } finally {
    if (db.isTransaction) db.exec("ROLLBACK");
    if (
      db
        .prepare("PRAGMA database_list")
        .all()
        .some((row) => row.name === "previous")
    )
      db.exec("DETACH DATABASE previous");
    NodeFS.rmSync(staging, { recursive: true, force: true });
  }
}

/** Reattach old conversations only when a failed first launch created an otherwise untouched database. */
export function recoverInitializedServerProfile(source: string, destination: string): boolean {
  if (
    !stat(source)?.isDirectory() ||
    !stat(destination)?.isDirectory() ||
    stat(NodePath.join(destination, HISTORY_RECOVERY_MARKER))
  )
    return false;
  const sourceDb = NodePath.join(source, "statev2.sqlite");
  const targetDb = NodePath.join(destination, "statev2.sqlite");
  // Even a currently inactive V1 database can contain history needed after rollback.
  if (
    !regularDatabase(sourceDb) ||
    !regularDatabase(targetDb) ||
    stat(NodePath.join(destination, "state.sqlite"))
  )
    return false;
  const lock = NodePath.join(destination, "server-owner.sqlite");
  if (existingServerMayBeLive(destination)) return false;
  if (!stat(lock)) {
    try {
      NodeFS.closeSync(NodeFS.openSync(lock, "ax", 0o600));
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
    }
  }
  if (!regularDatabase(lock)) return false;
  const identity = NodeFS.statSync(lock, { bigint: true });
  const owner = new NodeSqlite.DatabaseSync(lock);
  try {
    try {
      owner.exec("PRAGMA busy_timeout = 250; BEGIN EXCLUSIVE");
    } catch (error) {
      if (typeof error === "object" && error !== null && "errcode" in error && error.errcode === 5)
        return false;
      throw error;
    }
    const current = NodeFS.statSync(lock, { bigint: true });
    if (identity.dev !== current.dev || identity.ino !== current.ino) return false;
    const db = new NodeSqlite.DatabaseSync(targetDb);
    try {
      return restoreLocked(source, destination, sourceDb, db);
    } finally {
      db.close();
    }
  } finally {
    owner.close();
  }
}
