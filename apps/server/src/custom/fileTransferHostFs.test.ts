// @effect-diagnostics nodeBuiltinImport:off -- Host filesystem route tests require temporary directories and Node fs assertions.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSessionId,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { HttpRouter } from "effect/http";
import { afterEach, describe, vi } from "vite-plus/test";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import {
  DEFAULT_HOST_FS_LIST_LIMIT,
  HOST_FS_BASE_PATH,
  HostFsTooLargeError,
  buildHostFsBreadcrumbs,
  buildNonCollidingFileNameCandidate,
  clearWindowsDrivesCache,
  detectHostFsRoots,
  isSafeRasterImageFileName,
  isWindowsReservedDeviceName,
  listHostFsDirectory,
  makeHostFsRoutes,
  probeDefaultWindowsDrives,
  uploadToHostFsDirectory,
  validateAndResolveHostPath,
  validateAndSanitizeUploadFileName,
  type HostFsRuntimeOptions,
} from "./fileTransferHostFs.ts";
import { makeFileTransferRoutes } from "./fileTransferRoute.ts";
import { FileTransferService, makeFileTransferServiceForDir } from "./fileTransferService.ts";

const tempDirs: string[] = [];

async function makeTempDir(prefix = "stardust-host-fs-"): Promise<string> {
  const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  clearWindowsDrivesCache();
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await NodeFSP.rm(dir, { recursive: true, force: true });
  }
});

function buildHostFsTestHandler(
  credential: "operate" | "read" | "none",
  options: HostFsRuntimeOptions = {},
) {
  const authLayer = Layer.mock(EnvironmentAuth.EnvironmentAuth)({
    authenticateHttpRequest: () =>
      credential === "none"
        ? Effect.fail(new EnvironmentAuth.ServerAuthInvalidCredentialError({}))
        : Effect.succeed({
            sessionId: AuthSessionId.make("host-fs-test"),
            subject: "test",
            method: "browser-session-cookie",
            scopes:
              credential === "operate"
                ? [AuthOrchestrationReadScope, AuthOrchestrationOperateScope]
                : [AuthOrchestrationReadScope],
          } as EnvironmentAuth.AuthenticatedSession),
  });
  const services = Layer.mergeAll(authLayer, NodeServices.layer, NodeHttpPlatform.layer);
  return HttpRouter.toWebHandler(
    makeHostFsRoutes(options).pipe(HttpRouter.provideRequest(services)),
    { disableLogger: true },
  );
}

describe("fileTransferHostFs pure helpers", () => {
  it("detects Windows reserved device names across cases, extensions, and trailing dots", () => {
    for (const bad of [
      "CON",
      "con",
      "Prn.txt",
      "AUX.tar.gz",
      "nul.",
      "COM1",
      "com9.log",
      "LPT1",
      "lpt9.bin",
      "NUL   ",
    ]) {
      expect(isWindowsReservedDeviceName(bad)).toBe(true);
    }

    for (const ok of ["console.txt", "COM0.txt", "LPT0", "normal.pdf", "aux_file.png", "com10"]) {
      expect(isWindowsReservedDeviceName(ok)).toBe(false);
    }
  });

  it("validates paths and rejects empty values, NUL bytes, device namespaces, and reserved names", () => {
    expect(validateAndResolveHostPath("", "win32").ok).toBe(false);
    expect(validateAndResolveHostPath("   ", "win32").ok).toBe(false);
    expect(validateAndResolveHostPath("C:\\Users\\bad\0path", "win32").ok).toBe(false);
    expect(validateAndResolveHostPath("\\\\.\\PhysicalDrive0", "win32").ok).toBe(false);
    expect(validateAndResolveHostPath("\\\\?\\C:\\Users", "win32").ok).toBe(false);
    expect(validateAndResolveHostPath("C:\\Users\\CON\\file.txt", "win32").ok).toBe(false);
    expect(validateAndResolveHostPath("C:\\Users\\nul.txt", "win32").ok).toBe(false);
    expect(validateAndResolveHostPath("/tmp/LPT1.log", "linux").ok).toBe(false);

    const driveResolved = validateAndResolveHostPath("d:", "win32");
    expect(driveResolved).toEqual({ ok: true, path: "D:\\" });

    const posixResolved = validateAndResolveHostPath("/Users/alice/Downloads", "darwin");
    expect(posixResolved).toEqual({ ok: true, path: "/Users/alice/Downloads" });
  });

  it("validates and sanitizes upload filenames strictly", () => {
    expect(validateAndSanitizeUploadFileName("").ok).toBe(false);
    expect(validateAndSanitizeUploadFileName("   ").ok).toBe(false);
    expect(validateAndSanitizeUploadFileName("bad\0name.txt").ok).toBe(false);
    expect(validateAndSanitizeUploadFileName("../evil.txt").ok).toBe(false);
    expect(validateAndSanitizeUploadFileName("dir\\evil.txt").ok).toBe(false);
    expect(validateAndSanitizeUploadFileName(".").ok).toBe(false);
    expect(validateAndSanitizeUploadFileName("..").ok).toBe(false);
    expect(validateAndSanitizeUploadFileName("CON").ok).toBe(false);
    expect(validateAndSanitizeUploadFileName("com3.txt").ok).toBe(false);

    expect(validateAndSanitizeUploadFileName("报告:2026?.pdf")).toEqual({
      ok: true,
      name: "报告_2026_.pdf",
    });
    expect(validateAndSanitizeUploadFileName("App_v1.2.ipa...")).toEqual({
      ok: true,
      name: "App_v1.2.ipa",
    });
    expect(validateAndSanitizeUploadFileName(".gitignore")).toEqual({
      ok: true,
      name: ".gitignore",
    });
  });

  it("builds non-colliding filenames cleanly for normal, multi-dot, compound, and extensionless names", () => {
    expect(buildNonCollidingFileNameCandidate("foo.txt", 0)).toBe("foo.txt");
    expect(buildNonCollidingFileNameCandidate("foo.txt", 1)).toBe("foo (1).txt");
    expect(buildNonCollidingFileNameCandidate("foo.txt", 2)).toBe("foo (2).txt");
    expect(buildNonCollidingFileNameCandidate("report.final.pdf", 1)).toBe("report.final (1).pdf");
    expect(buildNonCollidingFileNameCandidate("backup.tar.gz", 1)).toBe("backup (1).tar.gz");
    expect(buildNonCollidingFileNameCandidate("README", 1)).toBe("README (1)");
    expect(buildNonCollidingFileNameCandidate(".env", 1)).toBe(".env (1)");
  });

  it("builds breadcrumbs and parentPath for Windows and POSIX paths", () => {
    expect(buildHostFsBreadcrumbs("C:\\Users\\HP\\Downloads", "win32")).toEqual({
      parentPath: "C:\\Users\\HP",
      breadcrumbs: [
        { name: "C:", path: "C:\\" },
        { name: "Users", path: "C:\\Users" },
        { name: "HP", path: "C:\\Users\\HP" },
        { name: "Downloads", path: "C:\\Users\\HP\\Downloads" },
      ],
    });
    expect(buildHostFsBreadcrumbs("C:\\", "win32")).toEqual({
      parentPath: null,
      breadcrumbs: [{ name: "C:", path: "C:\\" }],
    });
    expect(buildHostFsBreadcrumbs("/Users/alice/Downloads", "darwin")).toEqual({
      parentPath: "/Users/alice",
      breadcrumbs: [
        { name: "/", path: "/" },
        { name: "Users", path: "/Users" },
        { name: "alice", path: "/Users/alice" },
        { name: "Downloads", path: "/Users/alice/Downloads" },
      ],
    });
    expect(buildHostFsBreadcrumbs("/", "linux")).toEqual({
      parentPath: null,
      breadcrumbs: [{ name: "/", path: "/" }],
    });
  });

  it("marks only safe raster formats as isImage and excludes SVG and HTML", () => {
    for (const safe of ["a.png", "b.JPG", "c.jpeg", "d.webp", "e.gif", "f.bmp", "g.avif"]) {
      expect(isSafeRasterImageFileName(safe)).toBe(true);
    }
    for (const unsafe of ["icon.svg", "icon.svgz", "page.html", "app.ipa", "doc.pdf", "noext"]) {
      expect(isSafeRasterImageFileName(unsafe)).toBe(false);
    }
  });
});

describe("fileTransferHostFs HTTP routes", () => {
  it.effect(
    "enforces auth and read/operate scopes across all host-fs routes including when mounted via makeFileTransferRoutes",
    () =>
      Effect.gen(function* () {
        const tempDir = yield* Effect.promise(() => makeTempDir());
        const filePath = NodePath.join(tempDir, "hello.txt");
        yield* Effect.promise(() => NodeFSP.writeFile(filePath, "hello"));

        const anon = buildHostFsTestHandler("none", { homeDir: tempDir });
        expect(
          (yield* Effect.promise(() =>
            anon.handler(new Request(`http://localhost${HOST_FS_BASE_PATH}/roots`)),
          )).status,
        ).toBe(401);
        expect(
          (yield* Effect.promise(() =>
            anon.handler(
              new Request(
                `http://localhost${HOST_FS_BASE_PATH}/list?path=${encodeURIComponent(tempDir)}`,
              ),
            ),
          )).status,
        ).toBe(401);
        expect(
          (yield* Effect.promise(() =>
            anon.handler(
              new Request(
                `http://localhost${HOST_FS_BASE_PATH}/download?path=${encodeURIComponent(filePath)}`,
              ),
            ),
          )).status,
        ).toBe(401);
        expect(
          (yield* Effect.promise(() =>
            anon.handler(
              new Request(
                `http://localhost${HOST_FS_BASE_PATH}/download?path=${encodeURIComponent(filePath)}`,
                { method: "HEAD" },
              ),
            ),
          )).status,
        ).toBe(401);
        expect(
          (yield* Effect.promise(() =>
            anon.handler(
              new Request(
                `http://localhost${HOST_FS_BASE_PATH}/upload?dir=${encodeURIComponent(tempDir)}&name=a.txt`,
                { method: "POST", body: "x" },
              ),
            ),
          )).status,
        ).toBe(401);
        yield* Effect.promise(() => anon.dispose());

        const readOnly = buildHostFsTestHandler("read", {
          homeDir: tempDir,
          probeWindowsDrives: async () => [],
          probePosixMounts: async () => [],
        });
        expect(
          (yield* Effect.promise(() =>
            readOnly.handler(new Request(`http://localhost${HOST_FS_BASE_PATH}/roots`)),
          )).status,
        ).toBe(200);
        expect(
          (yield* Effect.promise(() =>
            readOnly.handler(
              new Request(
                `http://localhost${HOST_FS_BASE_PATH}/list?path=${encodeURIComponent(tempDir)}`,
              ),
            ),
          )).status,
        ).toBe(200);
        expect(
          (yield* Effect.promise(() =>
            readOnly.handler(
              new Request(
                `http://localhost${HOST_FS_BASE_PATH}/download?path=${encodeURIComponent(filePath)}`,
              ),
            ),
          )).status,
        ).toBe(200);
        expect(
          (yield* Effect.promise(() =>
            readOnly.handler(
              new Request(
                `http://localhost${HOST_FS_BASE_PATH}/upload?dir=${encodeURIComponent(tempDir)}&name=a.txt`,
                { method: "POST", body: "x" },
              ),
            ),
          )).status,
        ).toBe(403);
        yield* Effect.promise(() => readOnly.dispose());

        // Verify routes are wired into makeFileTransferRoutes() without touching server.ts.
        const stateDir = yield* Effect.promise(() => makeTempDir("stardust-ft-mounted-"));
        const service = yield* makeFileTransferServiceForDir(stateDir, {
          enableBackgroundCleanup: false,
        });
        const authLayer = Layer.mock(EnvironmentAuth.EnvironmentAuth)({
          authenticateHttpRequest: () =>
            Effect.succeed({
              sessionId: AuthSessionId.make("mounted-test"),
              subject: "test",
              method: "browser-session-cookie",
              scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
            } as EnvironmentAuth.AuthenticatedSession),
        });
        const mounted = HttpRouter.toWebHandler(
          makeFileTransferRoutes().pipe(
            HttpRouter.provideRequest(
              Layer.mergeAll(
                Layer.succeed(FileTransferService, service),
                authLayer,
                NodeServices.layer,
                NodeHttpPlatform.layer,
              ),
            ),
          ),
          { disableLogger: true },
        );
        const mountedRes = yield* Effect.promise(() =>
          mounted.handler(
            new Request(
              `http://localhost${HOST_FS_BASE_PATH}/list?path=${encodeURIComponent(tempDir)}`,
            ),
          ),
        );
        expect(mountedRes.status).toBe(200);
        yield* Effect.promise(() => mounted.dispose());
      }),
  );

  it.effect(
    "detects existing shortcuts and dynamic drives and prefers Downloads as defaultPath",
    () =>
      Effect.gen(function* () {
        const platform = yield* HostProcess.Platform;
        const fakeHome = yield* Effect.promise(() => makeTempDir());
        const downloadsDir = NodePath.join(fakeHome, "Downloads");
        const desktopDir = NodePath.join(fakeHome, "Desktop");
        yield* Effect.promise(() => NodeFSP.mkdir(downloadsDir));
        yield* Effect.promise(() => NodeFSP.mkdir(desktopDir));

        const withDownloads = yield* Effect.promise(() =>
          detectHostFsRoots({
            platform,
            homeDir: fakeHome,
            probeWindowsDrives: async () => [
              { id: "drive-c", label: "C:", path: "C:\\", kind: "drive" },
              { id: "drive-d", label: "D:", path: "D:\\", kind: "drive" },
            ],
            probePosixMounts: async () => [
              { id: "drive-root", label: "/", path: "/", kind: "drive" },
            ],
          }),
        );
        expect(withDownloads.defaultPath).toBe(NodePath.resolve(downloadsDir));
        expect(withDownloads.roots.map((root) => root.id)).toContain("downloads");
        expect(withDownloads.roots.map((root) => root.id)).toContain("desktop");
        expect(withDownloads.roots.map((root) => root.id)).not.toContain("documents");
        expect(withDownloads.roots.map((root) => root.id)).toContain("home");

        const homeWithoutDownloads = yield* Effect.promise(() => makeTempDir());
        const fallbackResult = yield* Effect.promise(() =>
          detectHostFsRoots({
            platform,
            homeDir: homeWithoutDownloads,
            probeWindowsDrives: async () => [],
            probePosixMounts: async () => [],
          }),
        );
        expect(fallbackResult.defaultPath).toBe(NodePath.resolve(homeWithoutDownloads));
        expect(fallbackResult.roots).toEqual([
          {
            id: "home",
            label: "主目录",
            path: NodePath.resolve(homeWithoutDownloads),
            kind: "shortcut",
          },
        ]);
      }),
  );

  it("lists directories with folders first, mtime/name sort, search filter, and safe isImage flags", async () => {
    const dir = await makeTempDir();
    const folderOld = NodePath.join(dir, "Archive");
    const folderNew = NodePath.join(dir, "Builds");
    const fileOld = NodePath.join(dir, "file10.txt");
    const fileMid = NodePath.join(dir, "file2.png");
    const fileSvg = NodePath.join(dir, "logo.svg");
    const fileNew = NodePath.join(dir, "T3Code-iOS.ipa");

    await NodeFSP.mkdir(folderOld);
    await NodeFSP.mkdir(folderNew);
    await NodeFSP.writeFile(fileOld, "old");
    await NodeFSP.writeFile(fileMid, "png");
    await NodeFSP.writeFile(fileSvg, "<svg></svg>");
    await NodeFSP.writeFile(fileNew, "ipa-binary");

    await NodeFSP.utimes(folderOld, 1_700_000_001, 1_700_000_001);
    await NodeFSP.utimes(folderNew, 1_700_000_005, 1_700_000_005);
    await NodeFSP.utimes(fileOld, 1_700_000_002, 1_700_000_002);
    await NodeFSP.utimes(fileMid, 1_700_000_003, 1_700_000_003);
    await NodeFSP.utimes(fileSvg, 1_700_000_004, 1_700_000_004);
    await NodeFSP.utimes(fileNew, 1_700_000_010, 1_700_000_010);

    const testApp = buildHostFsTestHandler("read", { homeDir: dir });

    // Default sort = mtime: folders first (newest folder first), then newest file first.
    const mtimeRes = await testApp.handler(
      new Request(`http://localhost${HOST_FS_BASE_PATH}/list?path=${encodeURIComponent(dir)}`),
    );
    expect(mtimeRes.status).toBe(200);
    const mtimeBody = (await mtimeRes.json()) as {
      ok: boolean;
      entries: Array<{ name: string; kind: string; isImage: boolean }>;
      totalCount: number;
      skippedCount: number;
      breadcrumbs: Array<{ name: string; path: string }>;
    };
    expect(mtimeBody.ok).toBe(true);
    expect(mtimeBody.totalCount).toBe(6);
    expect(mtimeBody.skippedCount).toBe(0);
    expect(mtimeBody.entries.map((entry) => `${entry.kind}:${entry.name}`)).toEqual([
      "directory:Builds",
      "directory:Archive",
      "file:T3Code-iOS.ipa",
      "file:logo.svg",
      "file:file2.png",
      "file:file10.txt",
    ]);
    expect(mtimeBody.entries.find((entry) => entry.name === "file2.png")?.isImage).toBe(true);
    expect(mtimeBody.entries.find((entry) => entry.name === "logo.svg")?.isImage).toBe(false);
    expect(mtimeBody.entries.find((entry) => entry.name === "T3Code-iOS.ipa")?.isImage).toBe(false);
    expect(mtimeBody.breadcrumbs.at(-1)?.path).toBe(NodePath.resolve(dir));

    // Name sort: natural order puts file2.png before file10.txt, folders still first.
    const nameRes = await testApp.handler(
      new Request(
        `http://localhost${HOST_FS_BASE_PATH}/list?path=${encodeURIComponent(dir)}&sort=name`,
      ),
    );
    const nameBody = (await nameRes.json()) as {
      entries: Array<{ name: string; kind: string }>;
    };
    expect(nameBody.entries.map((entry) => `${entry.kind}:${entry.name}`)).toEqual([
      "directory:Archive",
      "directory:Builds",
      "file:file2.png",
      "file:file10.txt",
      "file:logo.svg",
      "file:T3Code-iOS.ipa",
    ]);

    // Substring filter q (case-insensitive).
    const filteredRes = await testApp.handler(
      new Request(
        `http://localhost${HOST_FS_BASE_PATH}/list?path=${encodeURIComponent(dir)}&q=IPA`,
      ),
    );
    const filteredBody = (await filteredRes.json()) as {
      entries: Array<{ name: string }>;
      totalCount: number;
    };
    expect(filteredBody.totalCount).toBe(1);
    expect(filteredBody.entries.map((entry) => entry.name)).toEqual(["T3Code-iOS.ipa"]);

    // Invalid / missing / file targets return clean error codes.
    expect(
      (
        await testApp.handler(
          new Request(
            `http://localhost${HOST_FS_BASE_PATH}/list?path=${encodeURIComponent(NodePath.join(dir, "missing"))}`,
          ),
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await testApp.handler(
          new Request(
            `http://localhost${HOST_FS_BASE_PATH}/list?path=${encodeURIComponent(fileNew)}`,
          ),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await testApp.handler(
          new Request(
            `http://localhost${HOST_FS_BASE_PATH}/list?path=${encodeURIComponent(NodePath.join(dir, "CON"))}`,
          ),
        )
      ).status,
    ).toBe(400);

    await testApp.dispose();
  });

  it("streams downloads with HEAD, Range, 416, RFC 5987 UTF-8 disposition, and raster-only inline", async () => {
    const dir = await makeTempDir();
    const ipaPath = NodePath.join(dir, "微光测试包.ipa");
    const pngPath = NodePath.join(dir, "shot.png");
    const svgPath = NodePath.join(dir, "vector.svg");
    const emptyPath = NodePath.join(dir, "empty.bin");

    await NodeFSP.writeFile(ipaPath, "0123456789abcdef");
    await NodeFSP.writeFile(pngPath, new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
    await NodeFSP.writeFile(svgPath, "<svg><script>alert(1)</script></svg>");
    await NodeFSP.writeFile(emptyPath, "");

    const testApp = buildHostFsTestHandler("read", { homeDir: dir });

    // Full download with UTF-8 filename.
    const fullRes = await testApp.handler(
      new Request(
        `http://localhost${HOST_FS_BASE_PATH}/download?path=${encodeURIComponent(ipaPath)}`,
      ),
    );
    expect(fullRes.status).toBe(200);
    expect(fullRes.headers.get("accept-ranges")).toBe("bytes");
    expect(fullRes.headers.get("content-length")).toBe("16");
    expect(fullRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(fullRes.headers.get("content-disposition")).toContain("attachment;");
    expect(fullRes.headers.get("content-disposition")).toContain("filename*=UTF-8''");
    expect(await fullRes.text()).toBe("0123456789abcdef");

    // HEAD request returns headers and empty body.
    const headRes = await testApp.handler(
      new Request(
        `http://localhost${HOST_FS_BASE_PATH}/download?path=${encodeURIComponent(ipaPath)}`,
        { method: "HEAD" },
      ),
    );
    expect(headRes.status).toBe(200);
    expect(headRes.headers.get("content-length")).toBe("16");
    expect(headRes.headers.get("accept-ranges")).toBe("bytes");
    expect((await headRes.arrayBuffer()).byteLength).toBe(0);

    // Partial Range requests.
    const rangeRes = await testApp.handler(
      new Request(
        `http://localhost${HOST_FS_BASE_PATH}/download?path=${encodeURIComponent(ipaPath)}`,
        { headers: { Range: "bytes=2-6" } },
      ),
    );
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers.get("content-range")).toBe("bytes 2-6/16");
    expect(rangeRes.headers.get("content-length")).toBe("5");
    expect(await rangeRes.text()).toBe("23456");

    const suffixRangeRes = await testApp.handler(
      new Request(
        `http://localhost${HOST_FS_BASE_PATH}/download?path=${encodeURIComponent(ipaPath)}`,
        { headers: { Range: "bytes=-4" } },
      ),
    );
    expect(suffixRangeRes.status).toBe(206);
    expect(suffixRangeRes.headers.get("content-range")).toBe("bytes 12-15/16");
    expect(await suffixRangeRes.text()).toBe("cdef");

    // Unsatisfiable range -> 416.
    const badRangeRes = await testApp.handler(
      new Request(
        `http://localhost${HOST_FS_BASE_PATH}/download?path=${encodeURIComponent(ipaPath)}`,
        { headers: { Range: "bytes=100-200" } },
      ),
    );
    expect(badRangeRes.status).toBe(416);
    expect(badRangeRes.headers.get("content-range")).toBe("bytes */16");

    // Inline allowed ONLY for safe raster images, NEVER for SVG.
    const pngInlineRes = await testApp.handler(
      new Request(
        `http://localhost${HOST_FS_BASE_PATH}/download?path=${encodeURIComponent(pngPath)}&inline=1`,
      ),
    );
    expect(pngInlineRes.status).toBe(200);
    expect(pngInlineRes.headers.get("content-type")).toBe("image/png");
    expect(pngInlineRes.headers.get("content-disposition")).toMatch(/^inline;/u);

    const svgInlineRes = await testApp.handler(
      new Request(
        `http://localhost${HOST_FS_BASE_PATH}/download?path=${encodeURIComponent(svgPath)}&inline=1`,
      ),
    );
    expect(svgInlineRes.status).toBe(200);
    expect(svgInlineRes.headers.get("content-type")).toBe("application/octet-stream");
    expect(svgInlineRes.headers.get("content-disposition")).toMatch(/^attachment;/u);

    // Empty file downloads cleanly.
    const emptyRes = await testApp.handler(
      new Request(
        `http://localhost${HOST_FS_BASE_PATH}/download?path=${encodeURIComponent(emptyPath)}`,
      ),
    );
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.headers.get("content-length")).toBe("0");

    // Reject directory download with 400 and missing file with 404.
    const dirRes = await testApp.handler(
      new Request(`http://localhost${HOST_FS_BASE_PATH}/download?path=${encodeURIComponent(dir)}`),
    );
    expect(dirRes.status).toBe(400);

    const missingRes = await testApp.handler(
      new Request(
        `http://localhost${HOST_FS_BASE_PATH}/download?path=${encodeURIComponent(NodePath.join(dir, "nope.bin"))}`,
      ),
    );
    expect(missingRes.status).toBe(404);

    await testApp.dispose();
  });

  it.effect(
    "streams uploads with zero silent overwrites, concurrent collision safety, size cap, and .part cleanup",
    () =>
      Effect.gen(function* () {
        const dir = yield* Effect.promise(() => makeTempDir());
        const testApp = buildHostFsTestHandler("operate", {
          homeDir: dir,
          maxUploadBytes: 32,
        });

        const firstRes = yield* Effect.promise(() =>
          testApp.handler(
            new Request(
              `http://localhost${HOST_FS_BASE_PATH}/upload?dir=${encodeURIComponent(dir)}&name=${encodeURIComponent("notes.txt")}`,
              { method: "POST", body: "first-version" },
            ),
          ),
        );
        expect(firstRes.status).toBe(201);
        const firstBody = (yield* Effect.promise(() => firstRes.json())) as {
          ok: boolean;
          entry: { name: string; path: string; size: number; kind: string };
          renamedFrom?: string;
        };
        expect(firstBody.ok).toBe(true);
        expect(firstBody.entry.name).toBe("notes.txt");
        expect(firstBody.entry.size).toBe(13);
        expect(firstBody.renamedFrom).toBeUndefined();

        const secondRes = yield* Effect.promise(() =>
          testApp.handler(
            new Request(
              `http://localhost${HOST_FS_BASE_PATH}/upload?dir=${encodeURIComponent(dir)}&name=${encodeURIComponent("notes.txt")}`,
              { method: "POST", body: "second-version" },
            ),
          ),
        );
        expect(secondRes.status).toBe(201);
        const secondBody = (yield* Effect.promise(() => secondRes.json())) as {
          ok: boolean;
          entry: { name: string; size: number };
          renamedFrom?: string;
        };
        expect(secondBody.entry.name).toBe("notes (1).txt");
        expect(secondBody.renamedFrom).toBe("notes.txt");

        const concurrentPayloads = ["payload-A", "payload-B", "payload-C"];
        const concurrentResponses = yield* Effect.promise(() =>
          Promise.all(
            concurrentPayloads.map((body) =>
              testApp.handler(
                new Request(
                  `http://localhost${HOST_FS_BASE_PATH}/upload?dir=${encodeURIComponent(dir)}&name=${encodeURIComponent("notes.txt")}`,
                  { method: "POST", body },
                ),
              ),
            ),
          ),
        );
        const assignedNames = new Set<string>();
        for (const res of concurrentResponses) {
          expect(res.status).toBe(201);
          const parsed = (yield* Effect.promise(() => res.json())) as {
            entry: { name: string };
            renamedFrom?: string;
          };
          assignedNames.add(parsed.entry.name);
          expect(parsed.renamedFrom).toBe("notes.txt");
        }
        expect(assignedNames.size).toBe(3);

        expect(
          yield* Effect.promise(() => NodeFSP.readFile(NodePath.join(dir, "notes.txt"), "utf8")),
        ).toBe("first-version");
        expect(
          yield* Effect.promise(() =>
            NodeFSP.readFile(NodePath.join(dir, "notes (1).txt"), "utf8"),
          ),
        ).toBe("second-version");

        const tooLargeRes = yield* Effect.promise(() =>
          testApp.handler(
            new Request(
              `http://localhost${HOST_FS_BASE_PATH}/upload?dir=${encodeURIComponent(dir)}&name=${encodeURIComponent("huge.bin")}`,
              { method: "POST", body: "x".repeat(64) },
            ),
          ),
        );
        expect(tooLargeRes.status).toBe(413);

        expect(
          (yield* Effect.promise(() =>
            testApp.handler(
              new Request(
                `http://localhost${HOST_FS_BASE_PATH}/upload?dir=${encodeURIComponent(dir)}&name=${encodeURIComponent("CON.txt")}`,
                { method: "POST", body: "bad" },
              ),
            ),
          )).status,
        ).toBe(400);
        expect(
          (yield* Effect.promise(() =>
            testApp.handler(
              new Request(
                `http://localhost${HOST_FS_BASE_PATH}/upload?dir=${encodeURIComponent(dir)}&name=${encodeURIComponent("../escape.txt")}`,
                { method: "POST", body: "bad" },
              ),
            ),
          )).status,
        ).toBe(400);

        const streamFailError = yield* uploadToHostFsDirectory({
          rawDir: dir,
          rawName: "aborted.bin",
          maxUploadBytes: 32,
          stream: Stream.concat(
            Stream.make(new Uint8Array([1, 2, 3])),
            Stream.fail(new Error("aborted")),
          ),
        }).pipe(Effect.flip);
        expect(streamFailError._tag).toBe("HostFsIoError");

        const streamingCapError = yield* uploadToHostFsDirectory({
          rawDir: dir,
          rawName: "chunk-overflow.bin",
          maxUploadBytes: 8,
          stream: Stream.make(new Uint8Array(6), new Uint8Array(6)),
        }).pipe(Effect.flip);
        expect(streamingCapError).toBeInstanceOf(HostFsTooLargeError);

        const filesOnDisk = yield* Effect.promise(() => NodeFSP.readdir(dir));
        expect(filesOnDisk.filter((name) => name.endsWith(".part"))).toEqual([]);

        yield* Effect.promise(() => testApp.dispose());
      }),
  );

  it("isolates hung Windows drives with per-drive timeout, coalesces concurrent probes, and caches for 20s TTL", async () => {
    let nowMs = 1_000;
    let includeDriveE = false;
    const probeCalls: string[] = [];

    const isReadableDir = vi.fn(async (drivePath: string): Promise<boolean> => {
      probeCalls.push(drivePath);
      if (drivePath === "C:\\" || drivePath === "D:\\") {
        return true;
      }
      if (drivePath === "E:\\") {
        return includeDriveE;
      }
      if (drivePath === "Z:\\") {
        // Simulate a disconnected SMB mapped drive or sleeping external HDD that hangs indefinitely.
        return await new Promise<boolean>(() => undefined);
      }
      return false;
    });

    const [first, concurrent] = await Promise.all([
      probeDefaultWindowsDrives({
        letters: ["C", "D", "E", "Z"],
        isReadableDir,
        timeoutMs: 40,
        cacheTtlMs: 20_000,
        now: () => nowMs,
      }),
      probeDefaultWindowsDrives({
        letters: ["C", "D", "E", "Z"],
        isReadableDir,
        timeoutMs: 40,
        cacheTtlMs: 20_000,
        now: () => nowMs,
      }),
    ]);

    expect(first.map((root) => root.id)).toEqual(["drive-c", "drive-d"]);
    expect(concurrent).toEqual(first);
    expect(probeCalls).toEqual(["C:\\", "D:\\", "E:\\", "Z:\\"]);

    // Within the 20s TTL window, cached results return immediately without re-probing.
    nowMs += 19_999;
    includeDriveE = true;
    const cached = await probeDefaultWindowsDrives({
      letters: ["C", "D", "E", "Z"],
      isReadableDir,
      timeoutMs: 40,
      cacheTtlMs: 20_000,
      now: () => nowMs,
    });
    expect(cached.map((root) => root.id)).toEqual(["drive-c", "drive-d"]);
    expect(probeCalls).toHaveLength(4);

    // Once the 20s TTL expires, probes run again and pick up newly available drives.
    nowMs += 1;
    const refreshed = await probeDefaultWindowsDrives({
      letters: ["C", "D", "E", "Z"],
      isReadableDir,
      timeoutMs: 40,
      cacheTtlMs: 20_000,
      now: () => nowMs,
    });
    expect(refreshed.map((root) => root.id)).toEqual(["drive-c", "drive-d", "drive-e"]);
    expect(probeCalls).toHaveLength(8);
  });

  it.effect(
    "caps default listings at 500 entries, supports limit/offset pagination, and bounds stat calls on large directories",
    () =>
      Effect.gen(function* () {
        const platform = yield* HostProcess.Platform;

        // 1) Pagination over HTTP /list route with directories first and mtime descending.
        const smallDir = yield* Effect.promise(() => makeTempDir("stardust-host-fs-page-"));
        yield* Effect.promise(async () => {
          await NodeFSP.mkdir(NodePath.join(smallDir, "dir-old"));
          await NodeFSP.mkdir(NodePath.join(smallDir, "dir-new"));
          await NodeFSP.writeFile(NodePath.join(smallDir, "a-old.txt"), "1");
          await NodeFSP.writeFile(NodePath.join(smallDir, "b-mid.txt"), "2");
          await NodeFSP.writeFile(NodePath.join(smallDir, "c-new.txt"), "3");

          await NodeFSP.utimes(NodePath.join(smallDir, "dir-old"), 1_700_000_001, 1_700_000_001);
          await NodeFSP.utimes(NodePath.join(smallDir, "dir-new"), 1_700_000_005, 1_700_000_005);
          await NodeFSP.utimes(NodePath.join(smallDir, "a-old.txt"), 1_700_000_002, 1_700_000_002);
          await NodeFSP.utimes(NodePath.join(smallDir, "b-mid.txt"), 1_700_000_003, 1_700_000_003);
          await NodeFSP.utimes(NodePath.join(smallDir, "c-new.txt"), 1_700_000_010, 1_700_000_010);
        });

        const testApp = buildHostFsTestHandler("read", { homeDir: smallDir });
        yield* Effect.addFinalizer(() => Effect.promise(() => testApp.dispose()));

        const page1Res = yield* Effect.promise(() =>
          testApp.handler(
            new Request(
              `http://localhost${HOST_FS_BASE_PATH}/list?path=${encodeURIComponent(smallDir)}&limit=2&offset=0`,
            ),
          ),
        );
        expect(page1Res.status).toBe(200);
        const page1 = (yield* Effect.promise(() => page1Res.json())) as {
          entries: Array<{ name: string; kind: string }>;
          totalCount: number;
          truncated: boolean;
          hasMore: boolean;
          limit: number;
          offset: number;
        };
        expect(page1.entries.map((entry) => entry.name)).toEqual(["dir-new", "dir-old"]);
        expect(page1.totalCount).toBe(5);
        expect(page1.truncated).toBe(true);
        expect(page1.hasMore).toBe(true);
        expect(page1.limit).toBe(2);
        expect(page1.offset).toBe(0);

        const page2Res = yield* Effect.promise(() =>
          testApp.handler(
            new Request(
              `http://localhost${HOST_FS_BASE_PATH}/list?path=${encodeURIComponent(smallDir)}&limit=2&offset=2`,
            ),
          ),
        );
        const page2 = (yield* Effect.promise(() => page2Res.json())) as typeof page1;
        expect(page2.entries.map((entry) => entry.name)).toEqual(["c-new.txt", "b-mid.txt"]);
        expect(page2.totalCount).toBe(5);
        expect(page2.truncated).toBe(true);
        expect(page2.hasMore).toBe(true);

        const page3Res = yield* Effect.promise(() =>
          testApp.handler(
            new Request(
              `http://localhost${HOST_FS_BASE_PATH}/list?path=${encodeURIComponent(smallDir)}&limit=2&offset=4`,
            ),
          ),
        );
        const page3 = (yield* Effect.promise(() => page3Res.json())) as typeof page1;
        expect(page3.entries.map((entry) => entry.name)).toEqual(["a-old.txt"]);
        expect(page3.totalCount).toBe(5);
        expect(page3.truncated).toBe(false);
        expect(page3.hasMore).toBe(false);

        // 2) Default 500 cap on a >500-entry directory with folders prioritized.
        const bigDir = yield* Effect.promise(() => makeTempDir("stardust-host-fs-big-"));
        yield* Effect.promise(() =>
          Promise.all([
            ...Array.from({ length: 5 }, (_, index) =>
              NodeFSP.mkdir(NodePath.join(bigDir, `folder-${index}`)),
            ),
            ...Array.from({ length: 500 }, (_, index) =>
              NodeFSP.writeFile(
                NodePath.join(bigDir, `file-${String(index).padStart(3, "0")}.txt`),
                "x",
              ),
            ),
          ]),
        );

        const defaultPage = yield* Effect.promise(() =>
          listHostFsDirectory({
            rawPath: bigDir,
            platform,
          }),
        );
        expect(defaultPage.ok).toBe(true);
        if (defaultPage.ok) {
          expect(defaultPage.data.limit).toBe(DEFAULT_HOST_FS_LIST_LIMIT);
          expect(defaultPage.data.entries).toHaveLength(DEFAULT_HOST_FS_LIST_LIMIT);
          expect(defaultPage.data.totalCount).toBe(505);
          expect(defaultPage.data.truncated).toBe(true);
          expect(defaultPage.data.hasMore).toBe(true);
          expect(
            defaultPage.data.entries.slice(0, 5).every((entry) => entry.kind === "directory"),
          ).toBe(true);
        }

        const tailPage = yield* Effect.promise(() =>
          listHostFsDirectory({
            rawPath: bigDir,
            offset: 500,
            platform,
          }),
        );
        expect(tailPage.ok).toBe(true);
        if (tailPage.ok) {
          expect(tailPage.data.entries).toHaveLength(5);
          expect(tailPage.data.totalCount).toBe(505);
          expect(tailPage.data.truncated).toBe(false);
          expect(tailPage.data.hasMore).toBe(false);
        }

        // 3) Stat budget caps child stat() calls on huge directories (both mtime and name sort).
        const statSpy = vi.fn((targetPath: string) => NodeFSP.stat(targetPath));
        const cappedMtime = yield* Effect.promise(() =>
          listHostFsDirectory({
            rawPath: bigDir,
            limit: 10,
            offset: 0,
            maxStatEntries: 20,
            statImpl: statSpy,
            platform,
          }),
        );
        expect(cappedMtime.ok).toBe(true);
        if (cappedMtime.ok) {
          expect(cappedMtime.data.entries).toHaveLength(10);
          expect(cappedMtime.data.totalCount).toBe(505);
          expect(cappedMtime.data.truncated).toBe(true);
          expect(
            cappedMtime.data.entries.slice(0, 5).every((entry) => entry.kind === "directory"),
          ).toBe(true);
        }
        // 1 dir stat + at most 20 child stats (nowhere near 505).
        expect(statSpy.mock.calls.length).toBeLessThanOrEqual(21);

        statSpy.mockClear();
        const pagedName = yield* Effect.promise(() =>
          listHostFsDirectory({
            rawPath: bigDir,
            sort: "name",
            limit: 5,
            offset: 10,
            statImpl: statSpy,
            platform,
          }),
        );
        expect(pagedName.ok).toBe(true);
        if (pagedName.ok) {
          expect(pagedName.data.entries.map((entry) => entry.name)).toEqual([
            "file-005.txt",
            "file-006.txt",
            "file-007.txt",
            "file-008.txt",
            "file-009.txt",
          ]);
          expect(pagedName.data.totalCount).toBe(505);
          expect(pagedName.data.truncated).toBe(true);
        }
        // Name sort stats only the requested 5 entries + 1 parent directory stat.
        expect(statSpy.mock.calls.length).toBeLessThanOrEqual(6);
      }),
  );
});
