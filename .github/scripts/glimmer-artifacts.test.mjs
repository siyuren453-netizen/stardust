import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import { matchesWindowsVersion } from "../../scripts/lib/glimmer-windows-version.mjs";
import { regradeResult } from "../../evals/mcp-tool-use/regrade-result.ts";

NodeTest.test("a revised grader must not convert a cut-short evaluation to a pass", () => {
  const ok = [{ pass: true }];
  NodeAssert.equal(regradeResult(ok, "failed_early").cut, true);
  NodeAssert.equal(regradeResult(ok, "failed_early").pass, false);
  NodeAssert.equal(regradeResult(ok, undefined).pass, true);
  NodeAssert.equal(regradeResult([{ pass: false }], "failed_early").cut, false);
});

NodeTest.test("Windows product version must match real PE resources, regardless of host", () => {
  const { NtExecutable, NtExecutableResource, Resource } = NodeModule.createRequire(
    new URL("../../scripts/package.json", import.meta.url),
  )("resedit");
  const exe = NtExecutable.createEmpty();
  const res = NtExecutableResource.from(exe);
  const vi = Resource.VersionInfo.createEmpty();
  vi.setProductVersion(3, 1, 39, 0);
  vi.outputToResourceEntries(res.entries);
  res.outputResource(exe);
  const file = exe.generate();
  NodeAssert.ok(matchesWindowsVersion(file, "3.1.39"));
  NodeAssert.ok(!matchesWindowsVersion(file, "3.1.40"));
  NodeAssert.throws(() => matchesWindowsVersion(Buffer.from("not a PE"), "3.1.39"));
});

NodeTest.test("only exact production artifacts survive manifest verification", (t) => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "glimmer-artifacts-"));
  t.after(() => NodeFS.rmSync(dir, { recursive: true, force: true }));
  const version = "3.1.39";
  const head = "a".repeat(40);
  const cert = "b".repeat(64);
  for (const platform of ["android", "ios"]) {
    const android = platform === "android";
    const file = NodePath.join(
      dir,
      android ? "Glimmer-Android-v3.1.39.apk" : "Glimmer-iOS-v3.1.39.ipa",
    );
    NodeFS.writeFileSync(file, "fixture");
    const run = (mode, ...metadata) =>
      NodeChildProcess.spawnSync(
        process.execPath,
        [
          ".github/scripts/glimmer-mobile-artifact.mjs",
          mode,
          platform,
          file,
          version,
          head,
          ...metadata,
        ],
        { env: { ...process.env, GLIMMER_ANDROID_CERT_SHA256: cert }, encoding: "utf8" },
      );
    const arch = android ? "arm64-v8a" : "arm64";
    const identity = android ? "repository-secret" : "unsigned-sideload";
    const create = run("create", "com.siyu.glimmer", arch, identity, cert);
    NodeAssert.equal(create.status, 0, create.stderr);
    const verified = run("verify");
    NodeAssert.equal(verified.status, 0, verified.stderr);
    const manifest = JSON.parse(NodeFS.readFileSync(file + ".json", "utf8"));
    const bad = {
      product: "com.other",
      architecture: "universal",
      head: "0".repeat(40),
      signing: "ephemeral",
      ...(android ? { certificate: "c".repeat(64), versionCode: 2 } : {}),
    };
    for (const [key, value] of Object.entries(bad)) {
      NodeFS.writeFileSync(file + ".json", JSON.stringify({ ...manifest, [key]: value }));
      NodeAssert.equal(run("verify").status, 1, key);
    }
    NodeFS.writeFileSync(file + ".json", JSON.stringify(manifest));
    NodeFS.writeFileSync(file, "tampered");
    NodeAssert.equal(run("verify").status, 1);
  }
});

NodeTest.test(
  "Android builds read both signer formats and require one verified certificate",
  () => {
    const hash = "ab".repeat(32);
    const status = [
      "Verified using v2 scheme (APK Signature Scheme v2): true",
      "Verified using v3 scheme (APK Signature Scheme v3): true",
      "Number of signers: 1",
    ].join("\r\n");
    const legacy = "Signer #1 certificate SHA-256 digest: " + hash;
    const modern = "V3.0 Signer: certificate SHA-256 digest: " + hash.toUpperCase();
    const publicKey = "V3.0 Signer: public key SHA-256 digest: " + "c".repeat(64);
    const parse = (report) =>
      NodeChildProcess.spawnSync(
        process.execPath,
        [".github/scripts/glimmer-android-signature.mjs"],
        {
          input: report,
          encoding: "utf8",
        },
      );
    for (const line of [legacy, modern, [legacy, modern].join("\n")]) {
      const result = parse([status, publicKey, line].join("\r\n"));
      NodeAssert.equal(result.status, 0, result.stderr);
      NodeAssert.equal(result.stdout.trim(), hash);
    }
    for (const report of [
      [status, publicKey],
      [status.replace("signers: 1", "signers: 2"), legacy],
      [status.replace(": true", ": false"), modern],
      [status.replace("v3): true", "v3): false"), legacy],
      [status, modern.slice(0, -1)],
      [status, legacy, modern.replace(hash.toUpperCase(), "c".repeat(64))],
    ]) {
      const result = parse(report.join("\n"));
      NodeAssert.equal(result.status, 1);
      NodeAssert.equal(result.stdout, "");
    }
  },
);
