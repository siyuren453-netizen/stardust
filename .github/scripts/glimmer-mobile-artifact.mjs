#!/usr/bin/env node
// Only manifests from a successful production run for the expected repo, ref and commit are trusted.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { computeAndroidVersionCode } from "./extract-glimmer-release-notes.mjs";

const [mode, platform, file, version, head, product, architecture, signing, certificate] =
  process.argv.slice(2);
const android = platform === "android";
const code = computeAndroidVersionCode(version);
const name = android ? "Glimmer-Android-v" + version + ".apk" : "Glimmer-iOS-v" + version + ".ipa";
const stat = await NodeFSP.lstat(file);
if (
  !["create", "verify"].includes(mode) ||
  !["android", "ios"].includes(platform) ||
  !/^[0-9a-f]{40}$/.test(head) ||
  !/^\d+\.\d+\.\d+$/.test(version) ||
  (android && code === null) ||
  !stat.isFile() ||
  stat.size === 0 ||
  NodePath.basename(file) !== name
)
  throw new Error("Invalid production artifact inputs");
const hash = NodeCrypto.createHash("sha256");
for await (const part of NodeFS.createReadStream(file)) hash.update(part);
const expected = {
  name,
  sha256: hash.digest("hex"),
  head,
  version,
  platform,
  product: "com.siyu.glimmer",
  architecture: android ? "arm64-v8a" : "arm64",
  signing: android ? "repository-secret" : "unsigned-sideload",
  ...(android ? { versionCode: code } : {}),
};
const path = file + ".json";
const manifest =
  mode === "create"
    ? { ...expected, product, architecture, signing, ...(android ? { certificate } : {}) }
    : JSON.parse(await NodeFSP.readFile(path, "utf8"));
for (const [key, value] of Object.entries(expected)) {
  if (manifest[key] !== value) throw new Error("Production artifact mismatch: " + key);
}
if (android) {
  const pin = process.env.GLIMMER_ANDROID_CERT_SHA256?.replaceAll(":", "").toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(manifest.certificate) || (pin && manifest.certificate !== pin))
    throw new Error("Unexpected Android signing certificate");
}
if (mode === "create")
  await NodeFSP.writeFile(path, JSON.stringify(manifest, null, 2) + "\n", { flag: "wx" });
