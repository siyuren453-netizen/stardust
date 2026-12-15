import * as NodeFS from "node:fs";

/** @param {string} report Output from a successful apksigner verify --verbose --print-certs. */
export function verifiedAndroidSignerDigest(report) {
  const lines = report.split(/\r?\n/u).map((line) => line.trim());
  if (
    !lines.includes("Verified using v2 scheme (APK Signature Scheme v2): true") ||
    !lines.includes("Verified using v3 scheme (APK Signature Scheme v3): true") ||
    !lines.includes("Number of signers: 1")
  ) {
    return null;
  }
  // New build tools label the signer by scheme (e.g. "V3.0 Signer:") instead of index.
  let digest = null;
  for (const line of lines) {
    const match =
      /^(?:Signer #1|V\d+(?:\.\d+)? Signer:) certificate SHA-256 digest: ([a-f0-9]{64})$/iu.exec(
        line,
      );
    if (!match) continue;
    const value = match[1].toLowerCase();
    if (digest && value !== digest) return null;
    digest = value;
  }
  return digest;
}

if (import.meta.main) {
  const digest = verifiedAndroidSignerDigest(NodeFS.readFileSync(0, "utf8"));
  if (!digest)
    throw new Error("Cannot verify APK v2/v3 signatures and a single signing certificate.");
  process.stdout.write(digest + "\n");
}
