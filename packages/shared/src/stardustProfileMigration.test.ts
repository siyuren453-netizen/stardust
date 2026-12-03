// @effect-diagnostics nodeBuiltinImport:off -- The desktop startup fixture keeps a real SQLite writer open during the synchronous copy.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { expect, it, onTestFinished } from "vite-plus/test";

import {
  MIGRATION_MARKER,
  migrateProfile,
  sharesDesktopHostScope,
} from "./stardustProfileMigration.ts";

it("only restores another data directory when both installations identify the same host", () => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "glimmer-scope-"));
  onTestFinished(() => NodeFS.rmSync(root, { recursive: true, force: true }));
  const source = NodePath.join(root, ".t3");
  const destination = NodePath.join(root, ".stardust-custom");
  NodeFS.mkdirSync(source);
  NodeFS.mkdirSync(destination);
  const writeScope = (dir: string, value: string) =>
    NodeFS.writeFileSync(NodePath.join(dir, "desktop-host-scope"), value);
  expect(sharesDesktopHostScope(destination, source)).toBe(false);
  writeScope(source, "other-installation");
  writeScope(destination, "custom-installation");
  expect(sharesDesktopHostScope(destination, source)).toBe(false);
  writeScope(source, "custom-installation");
  expect(sharesDesktopHostScope(destination, source)).toBe(true);
});

it.each(["empty", "previously failed", "scaffolded"])(
  "restores the full legacy profile into a %s destination on startup",
  (initial) => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "stardust-upgrade-"));
    onTestFinished(() => NodeFS.rmSync(root, { recursive: true, force: true }));
    const source = NodePath.join(root, "previous");
    const destination = NodePath.join(root, "current");
    const input = { kind: "server" as const, source, destination };
    NodeFS.mkdirSync(source);
    NodeFS.mkdirSync(destination);
    const marker = NodePath.join(destination, MIGRATION_MARKER);
    if (initial === "previously failed") NodeFS.writeFileSync(marker, "fresh-after-error\n");

    if (initial === "scaffolded") {
      NodeFS.writeFileSync(NodePath.join(destination, "environment-id"), "current-environment");
      NodeFS.mkdirSync(NodePath.join(destination, "logs"));
    }
    const originalEntries = NodeFS.readdirSync(destination);
    const legacyPath = NodePath.join(source, "statev2.sqlite");
    NodeFS.writeFileSync(legacyPath, "incomplete database");
    expect(() => migrateProfile(input)).toThrow();
    expect(NodeFS.readdirSync(destination)).toEqual(originalEntries);

    NodeFS.unlinkSync(legacyPath);
    using old = new NodeSqlite.DatabaseSync(legacyPath);
    old.exec(
      "PRAGMA journal_mode=WAL; CREATE TABLE conversations(title TEXT); INSERT INTO conversations VALUES ('before upgrade')",
    );
    NodeFS.mkdirSync(NodePath.join(source, "attachments"));
    NodeFS.writeFileSync(NodePath.join(source, "attachments", "diagram.txt"), "legacy attachment");

    expect(migrateProfile(input)).toBe("copied");
    expect(NodeFS.readFileSync(marker, "utf8").trim()).toBe("copied");
    expect(
      NodeFS.readFileSync(NodePath.join(destination, "attachments", "diagram.txt"), "utf8"),
    ).toBe("legacy attachment");
    if (initial === "scaffolded") {
      expect(NodeFS.readFileSync(NodePath.join(destination, "environment-id"), "utf8")).toBe(
        "current-environment",
      );
    }
    using current = new NodeSqlite.DatabaseSync(NodePath.join(destination, "statev2.sqlite"));
    current.exec("INSERT INTO conversations VALUES ('after upgrade')");
    expect(migrateProfile(input)).toBe("existing");
    expect(
      current
        .prepare("SELECT title FROM conversations ORDER BY rowid")
        .all()
        .map((r) => r.title),
    ).toEqual(["before upgrade", "after upgrade"]);
    expect(old.prepare("SELECT COUNT(*) AS total FROM conversations").get()?.total).toBe(1);
  },
);
