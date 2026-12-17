// @effect-diagnostics nodeBuiltinImport:off -- Exercises the standalone reporter with a loopback server and temporary state.
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it, vi } from "vite-plus/test";

import { reportBuildProgress } from "./report-build-progress.mjs";

it("uses the server's recorded port and writes the new fallback path when offline", async () => {
  const home = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "glimmer-build-progress-"));
  const state = NodePath.join(home, "userdata");
  const output = NodePath.join(state, "build-progress", "build-progress.json");
  const report = {
    jobId: "fixture-build",
    project: "Glimmer",
    platform: "macos",
    version: "3.1.33",
    stage: "packaging",
    percent: 20,
    status: "running",
    updatedAtMs: 1_700_000_000_000,
    sourceThreadId: "thread-report",
    artifactPath: "/Volumes/SSD/Releases/Glimmer.apk",
  } as const;
  const requests: { url?: string; authorization?: string }[] = [];
  const server = NodeHttp.createServer((request, response) => {
    requests.push({
      ...(request.url === undefined ? {} : { url: request.url }),
      ...(request.headers.authorization === undefined
        ? {}
        : { authorization: request.headers.authorization }),
    });
    request.resume();
    response.writeHead(204).end();
  });
  vi.stubEnv("T3CODE_HOME", home);
  vi.stubEnv("T3CODE_BUILD_PROGRESS_STATE_DIR", undefined);
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Expected a loopback port");
    await NodeFSP.mkdir(NodePath.join(state, "secrets"), { recursive: true });
    await NodeFSP.writeFile(
      NodePath.join(state, "server-runtime.json"),
      JSON.stringify({ port: address.port }),
    );
    await NodeFSP.writeFile(
      NodePath.join(state, "secrets", "agent-shared-session.json"),
      '{"token":"fixture"}',
    );
    await reportBuildProgress(report);
    expect(requests).toEqual([
      { url: "/api/custom/build-progress/report", authorization: "Bearer fixture" },
    ]);
    await NodeFSP.rename(
      NodePath.join(state, "server-runtime.json"),
      NodePath.join(state, "offline.json"),
    );
    await reportBuildProgress(report);
    expect(JSON.parse(await NodeFSP.readFile(output, "utf8"))).toEqual({ jobs: [report] });
    await expect(NodeFSP.stat(NodePath.join(state, "build-progress.json"))).rejects.toMatchObject({
      code: "ENOENT",
    });
  } finally {
    server.close();
    await NodeFSP.rm(home, { recursive: true, force: true });
    vi.unstubAllEnvs();
  }
});
