// @effect-diagnostics nodeBuiltinImport:off -- The startup fixtures use isolated file trees and a real SQLite ownership lock.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import {
  canResumeUninitializedProfile,
  publishUninitializedProfile,
  resumePendingProfile,
} from "./stardustUninitializedProfileRecovery.ts";

vi.mock("node:fs", async (original) => {
  const actual = await original<typeof import("node:fs")>();
  return { ...actual, linkSync: vi.fn(actual.linkSync), rmSync: vi.fn(actual.rmSync) };
});

const marker = "stardust-v127-migration";
const primary = "statev2.sqlite";
const pending = ".stardust-pending-profile-v1";
let root: string, staging: string, target: string;

beforeEach(() => {
  root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "stardust-uninitialized-"));
  staging = NodePath.join(root, "staging");
  target = NodePath.join(root, "target");
  NodeFS.mkdirSync(staging);
  NodeFS.mkdirSync(target);
  NodeFS.mkdirSync(NodePath.join(target, "attachments"));
  NodeFS.writeFileSync(NodePath.join(target, "environment-id"), "current-host");
  NodeFS.writeFileSync(NodePath.join(target, marker), "fresh-after-error\n");
  NodeFS.writeFileSync(NodePath.join(staging, marker), "copied\n");
  NodeFS.mkdirSync(NodePath.join(staging, "attachments"));
  NodeFS.writeFileSync(NodePath.join(staging, "attachments", "drawing"), "old attachment");
  NodeFS.writeFileSync(NodePath.join(staging, "settings.json"), '{"old":true}');
  const db = new NodeSqlite.DatabaseSync(NodePath.join(staging, primary));
  try {
    db.exec("CREATE TABLE messages(title TEXT); INSERT INTO messages VALUES ('previous chat')");
  } finally {
    db.close();
  }
});
afterEach(() => {
  vi.mocked(NodeFS.linkSync).mockClear();
  NodeFS.rmSync(root, { recursive: true, force: true });
});

function checkRecovered() {
  expect(NodeFS.readFileSync(NodePath.join(target, "environment-id"), "utf8")).toBe("current-host");
  expect(NodeFS.readFileSync(NodePath.join(target, "attachments", "drawing"), "utf8")).toBe(
    "old attachment",
  );
  expect(NodeFS.readFileSync(NodePath.join(target, "settings.json"), "utf8")).toBe('{"old":true}');
  expect(NodeFS.readFileSync(NodePath.join(target, marker), "utf8")).toBe("copied\n");
  expect(NodeFS.existsSync(NodePath.join(target, pending))).toBe(false);
  const db = new NodeSqlite.DatabaseSync(NodePath.join(target, primary), { readOnly: true });
  try {
    expect(db.prepare("SELECT title FROM messages").get()?.title).toBe("previous chat");
  } finally {
    db.close();
  }
}

it("adopts the complete snapshot and preserves the existing owner's inode and host identity", () => {
  const owner = NodePath.join(target, "server-owner.sqlite");
  NodeFS.closeSync(NodeFS.openSync(owner, "wx"));
  const before = NodeFS.statSync(owner, { bigint: true });
  expect(canResumeUninitializedProfile(target)).toBe(true);
  expect(publishUninitializedProfile(staging, target)).toBe(true);
  expect(NodeFS.statSync(owner, { bigint: true }).ino).toBe(before.ino);
  checkRecovered();
});

it("finishes an interrupted publication without the old source and only publishes success after the database", () => {
  const legacy = new NodeSqlite.DatabaseSync(NodePath.join(staging, "state.sqlite"));
  try {
    legacy.exec("CREATE TABLE rollback (title TEXT); INSERT INTO rollback VALUES ('legacy V1')");
  } finally {
    legacy.close();
  }
  const real = vi.mocked(NodeFS.linkSync).getMockImplementation()!;
  vi.mocked(NodeFS.linkSync).mockImplementation((from, to) => {
    if (NodePath.basename(String(to)) === primary) throw new Error("simulated interrupt");
    real(from, to);
  });
  try {
    expect(() => publishUninitializedProfile(staging, target)).toThrow("simulated interrupt");
  } finally {
    vi.mocked(NodeFS.linkSync).mockImplementation(real);
  }
  expect(NodeFS.existsSync(staging)).toBe(false);
  const rollback = new NodeSqlite.DatabaseSync(NodePath.join(target, "state.sqlite"), {
    readOnly: true,
  });
  try {
    expect(rollback.prepare("SELECT title FROM rollback").get()?.title).toBe("legacy V1");
  } finally {
    rollback.close();
  }
  expect(NodeFS.existsSync(NodePath.join(target, primary))).toBe(false);
  expect(NodeFS.readFileSync(NodePath.join(target, marker), "utf8")).toBe("fresh-after-error\n");
  expect(resumePendingProfile(target)).toBe(true);
  checkRecovered();
  expect(resumePendingProfile(target)).toBe(false);
});

it.each(["state.sqlite", "statev2.sqlite-wal", "settings.json", "attachments/new", "unexpected"])(
  "leaves a destination with %s intact",
  (name) => {
    NodeFS.writeFileSync(NodePath.join(target, name), "new");
    expect(canResumeUninitializedProfile(target)).toBe(false);
    expect(publishUninitializedProfile(staging, target)).toBe(false);
    expect(NodeFS.readFileSync(NodePath.join(target, name), "utf8")).toBe("new");
    expect(NodeFS.existsSync(NodePath.join(target, primary))).toBe(false);
  },
);

it("preserves a live owner and leaves unfamiliar databases intact", () => {
  const owner = new NodeSqlite.DatabaseSync(NodePath.join(target, "server-owner.sqlite"));
  try {
    owner.exec("BEGIN EXCLUSIVE");
    expect(() => publishUninitializedProfile(staging, target)).toThrow(/locked|busy/i);
  } finally {
    owner.close();
  }
  NodeFS.writeFileSync(NodePath.join(staging, "unknown.sqlite"), "other database");
  expect(publishUninitializedProfile(staging, target)).toBe(false);
  expect(NodeFS.existsSync(NodePath.join(target, primary))).toBe(false);
});

it("ignores unrelated or linked pending directories", () => {
  const decoy = NodePath.join(target, pending);
  NodeFS.symlinkSync(staging, decoy, "junction");
  expect(resumePendingProfile(target)).toBe(false);
  NodeFS.unlinkSync(decoy);
  NodeFS.mkdirSync(decoy);
  NodeFS.copyFileSync(NodePath.join(staging, primary), NodePath.join(decoy, primary));
  NodeFS.writeFileSync(
    NodePath.join(decoy, ".stardust-publication-v1"),
    "stardust server profile publication v1\n",
  );
  expect(resumePendingProfile(target)).toBe(false);
  expect(NodeFS.existsSync(decoy)).toBe(true);
});

it("opens an already published profile when removing temporary links has to wait", () => {
  vi.mocked(NodeFS.rmSync).mockImplementationOnce(() => {
    throw new Error("file in use");
  });
  expect(publishUninitializedProfile(staging, target)).toBe(true);
  expect(NodeFS.readFileSync(NodePath.join(target, marker), "utf8")).toBe("copied\n");
  expect(resumePendingProfile(target)).toBe(true);
  checkRecovered();
});
