// @effect-diagnostics nodeBuiltinImport:off -- Recovery runs synchronously before the server opens its database.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

const PENDING = ".stardust-pending-profile-v1";
const PROOF = ".stardust-publication-v1";
const VERSION = "stardust server profile publication v1\n";
const MARKER = "stardust-v127-migration";
const DATABASE = "statev2.sqlite";
const OWNER = "server-owner.sqlite";
const runtimeFiles = new Set([
  OWNER,
  OWNER + "-journal",
  OWNER + "-shm",
  OWNER + "-wal",
  "environment-id",
  "anonymous-id",
  "server-runtime.json",
  "server-runtime.lock",
  "environment-relay.json",
  "ssh-launcher-id",
  "cli-command-path-entry",
  "desktop-host-scope",
]);
const startupDirs = new Set(["attachments", "secrets", "themes", "browser-artifacts"]);
const stat = (file: string) => NodeFS.lstatSync(file, { throwIfNoEntry: false, bigint: true });

function reads(file: string, text: string) {
  const info = stat(file);
  return (
    info?.isFile() === true &&
    info.size === BigInt(Buffer.byteLength(text)) &&
    NodeFS.readFileSync(file, "utf8") === text
  );
}

function sameFile(left: string, right: string) {
  const a = stat(left);
  const b = stat(right);
  return !!a?.isFile() && !!b?.isFile() && a.dev === b.dev && a.ino !== 0n && a.ino === b.ino;
}

function proof(directory: string, destination: string) {
  const folder = stat(directory);
  const target = stat(destination);
  if (!folder?.isDirectory() || !target?.isDirectory() || !folder.ino || !target.ino)
    return undefined;
  const database = stat(NodePath.join(directory, DATABASE));
  if (!database?.isFile() || !database.ino) return undefined;
  return (
    VERSION +
    [folder.dev, folder.ino, target.dev, target.ino, database.dev, database.ino].join(":") +
    "\n"
  );
}

function hasPending(destination: string) {
  const pending = NodePath.join(destination, PENDING);
  const expected = proof(pending, destination);
  return expected !== undefined && reads(NodePath.join(pending, PROOF), expected);
}

function acceptsContents(directory: string, pending?: string, root = true): boolean {
  return NodeFS.readdirSync(directory).every((name) => {
    const file = NodePath.join(directory, name);
    const info = stat(file);
    if (!info) return false;
    if (root) {
      if (name === PENDING) return pending !== undefined;
      if (name === MARKER) return reads(file, "fresh-after-error\n");
      if (runtimeFiles.has(name)) return info.isFile();
      if (name === "logs") return info.isDirectory();
      if (startupDirs.has(name) && info.isDirectory() && NodeFS.readdirSync(file).length === 0)
        return true;
    }
    if (!pending) return false;
    const staged = NodePath.join(pending, name);
    return info.isDirectory() && stat(staged)?.isDirectory()
      ? acceptsContents(file, staged, false)
      : sameFile(file, staged);
  });
}

export function canResumeUninitializedProfile(destination: string): boolean {
  return !!stat(destination)?.isDirectory() && acceptsContents(destination);
}

function validStaging(directory: string, root = true): boolean {
  return NodeFS.readdirSync(directory).every((name) => {
    if (
      root &&
      (name === PENDING ||
        name === PROOF ||
        name === "logs" ||
        (runtimeFiles.has(name) && name !== "desktop-host-scope"))
    )
      return false;
    const file = NodePath.join(directory, name);
    const info = stat(file);
    if (!info) return false;
    if (/\.sqlite3?(?:-(?:wal|shm|journal))?$/i.test(name)) {
      return root && (name === DATABASE || name === "state.sqlite") && info.isFile();
    }
    return info.isDirectory() ? validStaging(file, false) : info.isFile();
  });
}

function withOwner(destination: string, action: () => boolean): boolean {
  const file = NodePath.join(destination, OWNER);
  try {
    NodeFS.closeSync(NodeFS.openSync(file, "ax", 0o600));
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
  }
  const before = stat(file);
  if (
    !before?.isFile() ||
    ["-journal", "-wal", "-shm"].some((suffix) => {
      const sidecar = stat(file + suffix);
      return sidecar !== undefined && !sidecar.isFile();
    })
  )
    return false;
  const db = new NodeSqlite.DatabaseSync(file);
  try {
    db.exec("PRAGMA busy_timeout=250; BEGIN EXCLUSIVE");
    const after = stat(file);
    if (!after?.isFile() || after.dev !== before.dev || after.ino !== before.ino) return false;
    return action();
  } finally {
    db.close();
  }
}

function installEntry(from: string, to: string) {
  const info = stat(from);
  if (info?.isDirectory()) {
    if (!stat(to)) NodeFS.mkdirSync(to, { mode: 0o700 });
    if (!stat(to)?.isDirectory())
      throw new Error("A restored profile folder changed during startup.");
    for (const name of NodeFS.readdirSync(from))
      installEntry(NodePath.join(from, name), NodePath.join(to, name));
  } else {
    if (!info?.isFile()) throw new Error("The pending profile contains an unreadable entry.");
    // All links are within this profile's filesystem. Never replace a file that appeared after inspection.
    if (!sameFile(from, to)) NodeFS.linkSync(from, to);
  }
}

function finishPending(destination: string): boolean {
  const pending = NodePath.join(destination, PENDING);
  const primary = NodePath.join(destination, DATABASE);
  const marker = NodePath.join(destination, MARKER);
  if (!hasPending(destination)) return false;
  if (!sameFile(NodePath.join(pending, DATABASE), primary)) {
    if (stat(primary)) return false;
    if (
      !reads(NodePath.join(pending, MARKER), "copied\n") ||
      !acceptsContents(destination, pending)
    )
      throw new Error("The profile changed while its previous conversations were being restored.");
    for (const name of NodeFS.readdirSync(pending)) {
      if (name === PROOF || name === DATABASE || name === MARKER) continue;
      if (name === "desktop-host-scope" && stat(NodePath.join(destination, name))?.isFile())
        continue;
      installEntry(NodePath.join(pending, name), NodePath.join(destination, name));
    }
    installEntry(NodePath.join(pending, DATABASE), primary);
  }
  if (!reads(marker, "copied\n")) {
    if (stat(marker) && !reads(marker, "fresh-after-error\n")) return false;
    NodeFS.renameSync(NodePath.join(pending, MARKER), marker);
  }
  try {
    NodeFS.rmSync(pending, { recursive: true });
  } catch {
    // The primary database and the completion marker are already installed.
  }
  return true;
}

export function resumePendingProfile(destination: string): boolean {
  if (!stat(destination)?.isDirectory() || !hasPending(destination)) return false;
  return withOwner(destination, () => finishPending(destination));
}

export function publishUninitializedProfile(staging: string, destination: string): boolean {
  if (
    !stat(destination)?.isDirectory() ||
    !stat(staging)?.isDirectory() ||
    !stat(NodePath.join(staging, DATABASE))?.isFile() ||
    !reads(NodePath.join(staging, MARKER), "copied\n") ||
    !validStaging(staging) ||
    !canResumeUninitializedProfile(destination)
  )
    return false;
  return withOwner(destination, () => {
    if (!canResumeUninitializedProfile(destination)) return false;
    const identity = proof(staging, destination);
    if (!identity) return false;
    NodeFS.writeFileSync(NodePath.join(staging, PROOF), identity, { flag: "wx", mode: 0o600 });
    NodeFS.renameSync(staging, NodePath.join(destination, PENDING));
    return finishPending(destination);
  });
}
