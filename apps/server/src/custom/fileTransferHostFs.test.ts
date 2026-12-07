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
  HOST_FS_MAX_UPLOAD_BYTES,
  HOST_FS_TEXT_PREVIEW_MAX_BYTES,
  HostFsTooLargeError,
  buildHostFsBreadcrumbs,
  buildNonCollidingFileNameCandidate,
  clearWindowsDrivesCache,
  createHostFsDirectory,
  decodeUtf8PrefixSafely,
  detectHostFsRoots,
  isProtectedSystemPath,
  isSafeRasterImageFileName,
  isWindowsReservedDeviceName,
  listHostFsDirectory,
  makeHostFsDirectoryLister,
  makeHostFsRoutes,
  previewHostFsTextFile,
  probeDefaultWindowsDrives,
  renameHostFsEntry,
  searchHostFsDirectory,
  truncateUtf8Text,
  uploadToHostFsDirectory,
  validateAndResolveHostPath,
  validateAndSanitizeUploadFileName,
  validateHostFsEntryName,
  verifyReadableHostFsFileForTicket,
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

  it.effect("rejects protected and linked paths before downloads, tickets, or uploads", () =>
    Effect.gen(function* () {
      const platform = yield* HostProcess.Platform;
      const dir = yield* Effect.promise(() => makeTempDir());
      const target = yield* Effect.promise(() => makeTempDir());
      const linked = NodePath.join(dir, "linked");
      yield* Effect.promise(() =>
        NodeFSP.symlink(target, linked, platform === "win32" ? "junction" : "dir"),
      );
      yield* Effect.promise(() => NodeFSP.writeFile(NodePath.join(target, "sample.txt"), "sample"));
      const systemRoot = platform === "win32" ? "C:\\Windows\\System32" : "/dev";
      const protectedDir = NodePath.join(systemRoot, NodePath.basename(dir));
      const { handler, dispose } = buildHostFsTestHandler("operate");
      yield* Effect.promise(async () => {
        try {
          for (const directory of [linked, protectedDir]) {
            const file = NodePath.join(directory, "sample.txt");
            const url = `http://localhost${HOST_FS_BASE_PATH}`;
            const download = await handler(
              new Request(`${url}/download?path=${encodeURIComponent(file)}`),
            );
            expect(download.status).toBe(403);
            expect(await verifyReadableHostFsFileForTicket(file, platform)).toMatchObject({
              ok: false,
              error: { _tag: "HostFsForbiddenError" },
            });
            const upload = await handler(
              new Request(`${url}/upload?dir=${encodeURIComponent(directory)}&name=rejected.txt`, {
                method: "POST",
                body: "blocked",
              }),
            );
            expect(upload.status).toBe(403);
          }
          expect(await NodeFSP.readdir(target)).toEqual(["sample.txt"]);
        } finally {
          await dispose();
        }
      });
    }),
  );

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
          expect(cappedMtime.data.effectiveSort).toBe("name");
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

  it.effect(
    "reuses the time-sorted directory on cursor and offset pages and refreshes on demand",
    () =>
      Effect.gen(function* () {
        const dir = yield* Effect.promise(() => makeTempDir());
        const platform = yield* HostProcess.Platform;
        const files = ["old.txt", "mid.txt", "latest.txt"];
        yield* Effect.promise(async () => {
          for (const [index, name] of files.entries()) {
            const path = NodePath.join(dir, name);
            await NodeFSP.writeFile(path, "");
            await NodeFSP.utimes(path, 100 + index, 100 + index);
          }
        });
        const statImpl = vi.fn((path: string) => NodeFSP.stat(path));
        const list = makeHostFsDirectoryLister();
        const input = { rawPath: dir, platform, statImpl, limit: 1 };
        const first = yield* Effect.promise(() => list(input));
        if (!first.ok) throw first.error;
        expect(first.data.entries.map((entry) => entry.name)).toEqual(["latest.txt"]);
        expect(first.data.effectiveSort).toBe("mtime");
        expect(statImpl).toHaveBeenCalledTimes(4);
        statImpl.mockClear();
        const [second, third] = yield* Effect.promise(() =>
          Promise.all([
            list({ ...input, cursor: first.data.nextCursor }),
            list({ ...input, offset: 2 }),
          ]),
        );
        if (!second.ok) throw second.error;
        if (!third.ok) throw third.error;
        expect(second.data.entries.map((entry) => entry.name)).toEqual(["mid.txt"]);
        expect(third.data.entries.map((entry) => entry.name)).toEqual(["old.txt"]);
        expect(statImpl.mock.calls).toEqual([[dir], [dir]]);

        yield* Effect.promise(() => NodeFSP.utimes(NodePath.join(dir, "old.txt"), 200, 200));
        const refreshed = yield* Effect.promise(() => list(input));
        if (!refreshed.ok) throw refreshed.error;
        expect(refreshed.data.entries.map((entry) => entry.name)).toEqual(["old.txt"]);
      }),
  );

  it.effect(
    "paginates large directories beyond maxStatEntries without duplicates or omissions across offset and cursor modes",
    () =>
      Effect.gen(function* () {
        const platform = yield* HostProcess.Platform;
        const dir = yield* Effect.promise(() => makeTempDir("stardust-host-fs-stable-"));
        const expectedNames: string[] = [];

        yield* Effect.promise(async () => {
          for (let i = 0; i < 5; i += 1) {
            const folderName = `folder-${String(i).padStart(2, "0")}`;
            expectedNames.push(folderName);
            const fullPath = NodePath.join(dir, folderName);
            await NodeFSP.mkdir(fullPath);
            // Reverse mtime vs name order so switching sort scopes mid-pagination would cause duplicates/omissions.
            const mtimeSec = 1_700_000_000 + i * 10;
            await NodeFSP.utimes(fullPath, mtimeSec, mtimeSec);
          }
          for (let i = 0; i < 55; i += 1) {
            const fileName = `item-${String(i).padStart(3, "0")}.txt`;
            expectedNames.push(fileName);
            const fullPath = NodePath.join(dir, fileName);
            await NodeFSP.writeFile(fullPath, `payload-${i}`);
            const mtimeSec = 1_700_001_000 + i * 10;
            await NodeFSP.utimes(fullPath, mtimeSec, mtimeSec);
          }
        });

        // 1) Offset pagination crossing statCap (maxStatEntries=20, limit=13 -> page 2 crosses 20).
        const offsetCollected: string[] = [];
        for (let offset = 0; ; offset += 13) {
          const statSpy = vi.fn((targetPath: string) => NodeFSP.stat(targetPath));
          const page = yield* Effect.promise(() =>
            listHostFsDirectory({
              rawPath: dir,
              sort: "mtime",
              limit: 13,
              offset,
              maxStatEntries: 20,
              statImpl: statSpy,
              platform,
            }),
          );
          expect(page.ok).toBe(true);
          if (!page.ok) break;
          // 1 parent dir stat + at most 13 child stats (bounded by maxStatEntries=20).
          expect(statSpy.mock.calls.length).toBeLessThanOrEqual(21);
          offsetCollected.push(...page.data.entries.map((entry) => entry.name));
          if (!page.data.hasMore) {
            expect(page.data.nextCursor).toBeNull();
            break;
          }
        }
        expect(offsetCollected).toHaveLength(60);
        expect(new Set(offsetCollected).size).toBe(60);
        expect(offsetCollected).toEqual(expectedNames);

        // 2) Cursor pagination over HTTP /list route across the exact same large directory.
        const testApp = buildHostFsTestHandler("read", {
          homeDir: dir,
          maxStatEntries: 20,
        });
        yield* Effect.addFinalizer(() => Effect.promise(() => testApp.dispose()));

        const cursorCollected: string[] = [];
        let cursor: string | null = null;
        for (let pageIdx = 0; pageIdx < 10; pageIdx += 1) {
          const params = new URLSearchParams({
            path: dir,
            sort: "mtime",
            limit: "13",
          });
          if (cursor !== null) {
            params.set("cursor", cursor);
          }
          const res = yield* Effect.promise(() =>
            testApp.handler(new Request(`http://localhost${HOST_FS_BASE_PATH}/list?${params}`)),
          );
          expect(res.status).toBe(200);
          const body = (yield* Effect.promise(() => res.json())) as {
            ok: boolean;
            entries: Array<{ name: string }>;
            hasMore: boolean;
            nextCursor: string | null;
          };
          expect(body.ok).toBe(true);
          cursorCollected.push(...body.entries.map((entry) => entry.name));
          if (!body.hasMore) {
            expect(body.nextCursor).toBeNull();
            break;
          }
          expect(typeof body.nextCursor).toBe("string");
          cursor = body.nextCursor;
        }
        expect(cursorCollected).toEqual(expectedNames);

        // Invalid cursor is rejected cleanly with 400.
        const badCursorRes = yield* Effect.promise(() =>
          testApp.handler(
            new Request(
              `http://localhost${HOST_FS_BASE_PATH}/list?path=${encodeURIComponent(dir)}&cursor=not-a-valid-cursor`,
            ),
          ),
        );
        expect(badCursorRes.status).toBe(400);
      }),
  );

  it.effect(
    "stays robust without duplicates or omissions when files are added, deleted, or fail stat mid-pagination",
    () =>
      Effect.gen(function* () {
        const platform = yield* HostProcess.Platform;

        // 1) Large-directory cursor pagination with mid-flight insert before/after cursor,
        //    anchor deletion, directory shrinking across maxStatEntries, and a stat failure.
        const dir = yield* Effect.promise(() => makeTempDir("stardust-host-fs-mutate-"));
        yield* Effect.promise(async () => {
          await NodeFSP.mkdir(NodePath.join(dir, "dir-01"));
          await NodeFSP.mkdir(NodePath.join(dir, "dir-02"));
          for (let i = 1; i <= 12; i += 1) {
            const name = `file-${String(i).padStart(2, "0")}.txt`;
            await NodeFSP.writeFile(NodePath.join(dir, name), `content-${i}`);
            const mtimeSec = 1_700_000_000 + i * 10;
            await NodeFSP.utimes(NodePath.join(dir, name), mtimeSec, mtimeSec);
          }
        });

        // 14 entries > maxStatEntries (10), so page 1 enters stable dirent-cursor mode.
        const page1 = yield* Effect.promise(() =>
          listHostFsDirectory({
            rawPath: dir,
            sort: "mtime",
            limit: 4,
            maxStatEntries: 10,
            platform,
          }),
        );
        expect(page1.ok).toBe(true);
        if (!page1.ok) return;
        expect(page1.data.entries.map((e) => e.name)).toEqual([
          "dir-01",
          "dir-02",
          "file-01.txt",
          "file-02.txt",
        ]);
        expect(page1.data.hasMore).toBe(true);
        expect(page1.data.nextCursor).not.toBeNull();

        // Mutate mid-pagination: add before/after cursor, delete anchor, and shrink below maxStatEntries=10.
        yield* Effect.promise(async () => {
          await NodeFSP.mkdir(NodePath.join(dir, "dir-00"));
          await NodeFSP.writeFile(NodePath.join(dir, "file-00.txt"), "early");
          await NodeFSP.rm(NodePath.join(dir, "dir-01"), { recursive: true, force: true });
          await NodeFSP.rm(NodePath.join(dir, "file-01.txt"), { force: true });
          await NodeFSP.rm(NodePath.join(dir, "file-02.txt"), { force: true });
          await NodeFSP.rm(NodePath.join(dir, "file-09.txt"), { force: true });
          await NodeFSP.rm(NodePath.join(dir, "file-10.txt"), { force: true });
          await NodeFSP.rm(NodePath.join(dir, "file-11.txt"), { force: true });
          await NodeFSP.rm(NodePath.join(dir, "file-12.txt"), { force: true });
          await NodeFSP.writeFile(NodePath.join(dir, "file-05b.txt"), "mid-new");
        });

        // Simulate file-04.txt throwing EACCES during stat so skipped-entry cursor advancement is verified.
        const flakyStat = async (targetPath: string) => {
          if (NodePath.basename(targetPath) === "file-04.txt") {
            const err = new Error("EACCES") as NodeJS.ErrnoException;
            err.code = "EACCES";
            throw err;
          }
          return NodeFSP.stat(targetPath);
        };

        const seenAfterPage1: string[] = [];
        let nextCursor = page1.data.nextCursor;
        while (nextCursor !== null) {
          const page = yield* Effect.promise(() =>
            listHostFsDirectory({
              rawPath: dir,
              sort: "mtime",
              limit: 3,
              cursor: nextCursor,
              maxStatEntries: 10,
              statImpl: flakyStat,
              platform,
            }),
          );
          expect(page.ok).toBe(true);
          if (!page.ok) break;
          seenAfterPage1.push(...page.data.entries.map((e) => e.name));
          nextCursor = page.data.nextCursor;
        }

        // Remaining surviving items after file-02.txt (excluding unreadable file-04.txt):
        // no duplicates from page 1, no missed items despite shrinking <= statCap and deleting the anchor!
        expect(seenAfterPage1).toEqual([
          "file-03.txt",
          "file-05.txt",
          "file-05b.txt",
          "file-06.txt",
          "file-07.txt",
          "file-08.txt",
        ]);
        const combined = [...page1.data.entries.map((e) => e.name), ...seenAfterPage1];
        expect(new Set(combined).size).toBe(combined.length);

        // 2) Full-stat mtime cursor pagination stays consistent under mid-pagination insert & anchor delete.
        const mtimeDir = yield* Effect.promise(() => makeTempDir("stardust-host-fs-mtime-cur-"));
        yield* Effect.promise(async () => {
          for (let i = 1; i <= 6; i += 1) {
            const fullPath = NodePath.join(mtimeDir, `m-${i}.txt`);
            await NodeFSP.writeFile(fullPath, String(i));
            const mtimeSec = 1_700_000_000 + i * 100;
            await NodeFSP.utimes(fullPath, mtimeSec, mtimeSec);
          }
        });

        const mPage1 = yield* Effect.promise(() =>
          listHostFsDirectory({
            rawPath: mtimeDir,
            sort: "mtime",
            limit: 2,
            platform,
          }),
        );
        expect(mPage1.ok).toBe(true);
        if (!mPage1.ok) return;
        expect(mPage1.data.entries.map((e) => e.name)).toEqual(["m-6.txt", "m-5.txt"]);
        expect(mPage1.data.nextCursor).not.toBeNull();

        // Insert a newer file before cursor + delete both page-1 files (including cursor anchor m-5.txt).
        yield* Effect.promise(async () => {
          const newest = NodePath.join(mtimeDir, "m-7-newest.txt");
          await NodeFSP.writeFile(newest, "7");
          await NodeFSP.utimes(newest, 1_700_000_999, 1_700_000_999);
          await NodeFSP.rm(NodePath.join(mtimeDir, "m-6.txt"), { force: true });
          await NodeFSP.rm(NodePath.join(mtimeDir, "m-5.txt"), { force: true });
        });

        const mRemaining: string[] = [];
        let mCursor = mPage1.data.nextCursor;
        while (mCursor !== null) {
          const page = yield* Effect.promise(() =>
            listHostFsDirectory({
              rawPath: mtimeDir,
              sort: "mtime",
              limit: 2,
              cursor: mCursor,
              platform,
            }),
          );
          expect(page.ok).toBe(true);
          if (!page.ok) break;
          mRemaining.push(...page.data.entries.map((e) => e.name));
          mCursor = page.data.nextCursor;
        }
        expect(mRemaining).toEqual(["m-4.txt", "m-3.txt", "m-2.txt", "m-1.txt"]);

        // 3) Natural-collator tie-breaker ("item1.txt" vs "item01.txt") is strictly deterministic.
        const tieDir = yield* Effect.promise(() => makeTempDir("stardust-host-fs-tie-"));
        yield* Effect.promise(async () => {
          await NodeFSP.writeFile(NodePath.join(tieDir, "item1.txt"), "1");
          await NodeFSP.writeFile(NodePath.join(tieDir, "item01.txt"), "01");
        });
        const tiePage1 = yield* Effect.promise(() =>
          listHostFsDirectory({ rawPath: tieDir, sort: "name", limit: 1, platform }),
        );
        expect(tiePage1.ok).toBe(true);
        if (!tiePage1.ok) return;
        const tiePage2 = yield* Effect.promise(() =>
          listHostFsDirectory({
            rawPath: tieDir,
            sort: "name",
            limit: 1,
            cursor: tiePage1.data.nextCursor,
            platform,
          }),
        );
        expect(tiePage2.ok).toBe(true);
        if (!tiePage2.ok) return;
        expect([
          ...tiePage1.data.entries.map((e) => e.name),
          ...tiePage2.data.entries.map((e) => e.name),
        ]).toEqual(["item01.txt", "item1.txt"]);
        expect(tiePage2.data.hasMore).toBe(false);
        expect(tiePage2.data.nextCursor).toBeNull();
      }),
  );

  it("blocks protected system paths, invalid single-segment names, and truncates UTF-8 cleanly", () => {
    // Windows protected paths
    expect(isProtectedSystemPath("C:\\Windows\\System32", "win32", "read")).toBe(true);
    expect(isProtectedSystemPath("C:\\Windows\\System32\\cmd.exe", "win32", "write")).toBe(true);
    expect(isProtectedSystemPath("D:\\System Volume Information\\foo", "win32", "write")).toBe(
      true,
    );
    expect(isProtectedSystemPath("C:\\$Recycle.Bin\\S-1-5", "win32", "read")).toBe(true);
    expect(isProtectedSystemPath("C:\\Windows", "win32", "write")).toBe(true);
    expect(isProtectedSystemPath("C:\\Users\\alice\\Downloads", "win32", "write")).toBe(false);

    // POSIX protected paths
    expect(isProtectedSystemPath("/proc/1/environ", "linux", "read")).toBe(true);
    expect(isProtectedSystemPath("/sys/kernel", "linux", "read")).toBe(true);
    expect(isProtectedSystemPath("/dev/null", "linux", "read")).toBe(true);
    expect(isProtectedSystemPath("/etc/shadow", "linux", "read")).toBe(true);
    expect(isProtectedSystemPath("/etc", "linux", "write")).toBe(true);
    expect(isProtectedSystemPath("/tmp/workspace", "linux", "write")).toBe(false);

    // Entry name validation for mkdir / rename
    for (const invalid of [
      "",
      "   ",
      ".",
      "..",
      "../escape",
      "a/b",
      "a\\b",
      "bad\0name",
      "line\nbreak",
      "CON",
      "nul.txt",
      "COM1",
      "trailing.",
      "bad:name",
      "bad*name",
      "a".repeat(201),
    ]) {
      expect(validateHostFsEntryName(invalid).ok, invalid).toBe(false);
    }
    expect(validateHostFsEntryName("  微光项目 v2.7.0  ")).toEqual({
      ok: true,
      name: "微光项目 v2.7.0",
    });
    expect(validateHostFsEntryName(".env")).toEqual({ ok: true, name: ".env" });

    // Multi-byte UTF-8 boundary truncation never emits replacement characters
    const cjk = "你好世界🎉测试";
    const truncated = truncateUtf8Text(cjk, 7);
    expect(truncated.truncated).toBe(true);
    expect(truncated.content).toBe("你好");
    expect(decodeUtf8PrefixSafely(Buffer.from("中文", "utf8").subarray(0, 4))).toBe("中");
  });

  it.effect(
    "enforces 401/403 auth scopes across preview, search, mkdir, and rename endpoints",
    () =>
      Effect.gen(function* () {
        const dir = yield* Effect.promise(() => makeTempDir("stardust-host-fs-auth-v27-"));
        const textPath = NodePath.join(dir, "readme.txt");
        yield* Effect.promise(() => NodeFSP.writeFile(textPath, "hello"));

        const anon = buildHostFsTestHandler("none", { homeDir: dir });
        yield* Effect.addFinalizer(() => Effect.promise(() => anon.dispose()));
        const readOnly = buildHostFsTestHandler("read", { homeDir: dir });
        yield* Effect.addFinalizer(() => Effect.promise(() => readOnly.dispose()));

        expect(
          (yield* Effect.promise(() =>
            anon.handler(
              new Request(
                `http://localhost${HOST_FS_BASE_PATH}/preview?path=${encodeURIComponent(textPath)}&mode=text`,
              ),
            ),
          )).status,
        ).toBe(401);
        expect(
          (yield* Effect.promise(() =>
            anon.handler(
              new Request(
                `http://localhost${HOST_FS_BASE_PATH}/search?root=${encodeURIComponent(dir)}&q=readme&recursive=1`,
              ),
            ),
          )).status,
        ).toBe(401);
        expect(
          (yield* Effect.promise(() =>
            anon.handler(
              new Request(`http://localhost${HOST_FS_BASE_PATH}/mkdir`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ parentPath: dir, name: "sub" }),
              }),
            ),
          )).status,
        ).toBe(401);
        expect(
          (yield* Effect.promise(() =>
            anon.handler(
              new Request(`http://localhost${HOST_FS_BASE_PATH}/rename`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ path: textPath, newName: "renamed.txt" }),
              }),
            ),
          )).status,
        ).toBe(401);

        expect(
          (yield* Effect.promise(() =>
            readOnly.handler(
              new Request(
                `http://localhost${HOST_FS_BASE_PATH}/preview?path=${encodeURIComponent(textPath)}&mode=text`,
              ),
            ),
          )).status,
        ).toBe(200);
        expect(
          (yield* Effect.promise(() =>
            readOnly.handler(
              new Request(
                `http://localhost${HOST_FS_BASE_PATH}/search?root=${encodeURIComponent(dir)}&q=readme&recursive=1`,
              ),
            ),
          )).status,
        ).toBe(200);
        expect(
          (yield* Effect.promise(() =>
            readOnly.handler(
              new Request(`http://localhost${HOST_FS_BASE_PATH}/mkdir`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ parentPath: dir, name: "sub" }),
              }),
            ),
          )).status,
        ).toBe(403);
        expect(
          (yield* Effect.promise(() =>
            readOnly.handler(
              new Request(`http://localhost${HOST_FS_BASE_PATH}/rename`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ path: textPath, newName: "renamed.txt" }),
              }),
            ),
          )).status,
        ).toBe(403);
      }),
  );

  it.effect(
    "previews safe raster images and bounded UTF-8 text while rejecting NUL binaries, SVG, symlinks, and protected paths",
    () =>
      Effect.gen(function* () {
        const platform = yield* HostProcess.Platform;
        const dir = yield* Effect.promise(() => makeTempDir("stardust-host-fs-preview-"));
        const outsideDir = yield* Effect.promise(() => makeTempDir("stardust-host-fs-outside-"));
        const pngPath = NodePath.join(dir, "pic.png");
        const svgPath = NodePath.join(dir, "icon.svg");
        const tsPath = NodePath.join(dir, "index.ts");
        const extlessPath = NodePath.join(dir, "Makefile");
        const bigTextPath = NodePath.join(dir, "huge.log");
        const binPath = NodePath.join(dir, "payload.bin");
        const outsideSecret = NodePath.join(outsideDir, "secret.txt");

        yield* Effect.promise(async () => {
          await NodeFSP.writeFile(pngPath, new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]));
          await NodeFSP.writeFile(svgPath, "<svg><script>alert(1)</script></svg>");
          await NodeFSP.writeFile(tsPath, "export const greeting = '你好微光';\n");
          await NodeFSP.writeFile(extlessPath, "all:\n\techo ok\n");
          await NodeFSP.writeFile(bigTextPath, "微光日志行-".repeat(25_000));
          await NodeFSP.writeFile(binPath, new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0x00, 0x01]));
          await NodeFSP.writeFile(outsideSecret, "outside-secret");
        });

        // Create a directory symlink/junction pointing outside and optionally a file symlink.
        const dirLink = NodePath.join(dir, "escaped-dir");
        yield* Effect.promise(() =>
          NodeFSP.symlink(outsideDir, dirLink, platform === "win32" ? "junction" : "dir"),
        );
        const fileLink = NodePath.join(dir, "escaped-file.txt");
        const createdFileSymlink = yield* Effect.promise(() =>
          NodeFSP.symlink(outsideSecret, fileLink)
            .then(() => true)
            .catch(() => false),
        );

        const testApp = buildHostFsTestHandler("read", { homeDir: dir });
        yield* Effect.addFinalizer(() => Effect.promise(() => testApp.dispose()));

        // Default image mode serves safe raster with strict security headers.
        const pngRes = yield* Effect.promise(() =>
          testApp.handler(
            new Request(
              `http://localhost${HOST_FS_BASE_PATH}/preview?path=${encodeURIComponent(pngPath)}`,
            ),
          ),
        );
        expect(pngRes.status).toBe(200);
        expect(pngRes.headers.get("content-type")).toBe("image/png");
        expect(pngRes.headers.get("x-content-type-options")).toBe("nosniff");
        expect(pngRes.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
        expect(pngRes.headers.get("content-disposition")).toMatch(/^inline;/u);
        expect((yield* Effect.promise(() => pngRes.arrayBuffer())).byteLength).toBe(6);

        // Default image mode rejects SVG and non-image files with 400.
        const svgImgRes = yield* Effect.promise(() =>
          testApp.handler(
            new Request(
              `http://localhost${HOST_FS_BASE_PATH}/preview?path=${encodeURIComponent(svgPath)}`,
            ),
          ),
        );
        expect(svgImgRes.status).toBe(400);

        // Text mode reads code & extensionless text cleanly.
        const tsRes = yield* Effect.promise(() =>
          testApp.handler(
            new Request(
              `http://localhost${HOST_FS_BASE_PATH}/preview?path=${encodeURIComponent(tsPath)}&mode=text`,
            ),
          ),
        );
        expect(tsRes.status).toBe(200);
        const tsBody = (yield* Effect.promise(() => tsRes.json())) as {
          ok: boolean;
          kind: string;
          content: string;
          truncated: boolean;
          sizeBytes: number;
          mimeType: string;
        };
        expect(tsBody).toEqual({
          ok: true,
          kind: "text",
          content: "export const greeting = '你好微光';\n",
          truncated: false,
          sizeBytes: Buffer.byteLength("export const greeting = '你好微光';\n", "utf8"),
          mimeType: "text/typescript",
        });

        const extlessRes = yield* Effect.promise(() =>
          testApp.handler(
            new Request(
              `http://localhost${HOST_FS_BASE_PATH}/preview?path=${encodeURIComponent(extlessPath)}&mode=text`,
            ),
          ),
        );
        expect(extlessRes.status).toBe(200);
        expect(
          (yield* Effect.promise(() => extlessRes.json())) as Record<string, unknown>,
        ).toMatchObject({
          ok: true,
          kind: "text",
          content: "all:\n\techo ok\n",
          truncated: false,
          mimeType: "text/plain",
        });

        // Large UTF-8 text is bounded at 256 KB with clean boundary truncation.
        const bigRes = yield* Effect.promise(() =>
          testApp.handler(
            new Request(
              `http://localhost${HOST_FS_BASE_PATH}/preview?path=${encodeURIComponent(bigTextPath)}&mode=text`,
            ),
          ),
        );
        expect(bigRes.status).toBe(200);
        const bigBody = (yield* Effect.promise(() => bigRes.json())) as typeof tsBody;
        expect(bigBody.ok).toBe(true);
        expect(bigBody.truncated).toBe(true);
        expect(bigBody.sizeBytes).toBeGreaterThan(HOST_FS_TEXT_PREVIEW_MAX_BYTES);
        expect(Buffer.byteLength(bigBody.content, "utf8")).toBeLessThanOrEqual(
          HOST_FS_TEXT_PREVIEW_MAX_BYTES,
        );
        expect(bigBody.content).not.toContain("\uFFFD");

        // Binary file with NUL byte returns 400 errorCode: "binary_file".
        const binRes = yield* Effect.promise(() =>
          testApp.handler(
            new Request(
              `http://localhost${HOST_FS_BASE_PATH}/preview?path=${encodeURIComponent(binPath)}&mode=text`,
            ),
          ),
        );
        expect(binRes.status).toBe(400);
        expect(
          (yield* Effect.promise(() => binRes.json())) as Record<string, unknown>,
        ).toMatchObject({
          ok: false,
          errorCode: "binary_file",
        });

        // Traversal via symlinked directory and direct symlink file are blocked with 403.
        const viaDirLinkRes = yield* Effect.promise(() =>
          testApp.handler(
            new Request(
              `http://localhost${HOST_FS_BASE_PATH}/preview?path=${encodeURIComponent(NodePath.join(dirLink, "secret.txt"))}&mode=text`,
            ),
          ),
        );
        expect(viaDirLinkRes.status).toBe(403);

        if (createdFileSymlink) {
          const viaFileLinkRes = yield* Effect.promise(() =>
            testApp.handler(
              new Request(
                `http://localhost${HOST_FS_BASE_PATH}/preview?path=${encodeURIComponent(fileLink)}&mode=text`,
              ),
            ),
          );
          expect(viaFileLinkRes.status).toBe(403);
        }

        // Protected system path blocked with 403.
        const protectedPreview = yield* Effect.promise(() =>
          previewHostFsTextFile({
            rawPath:
              platform === "win32" ? "C:\\Windows\\System32\\drivers\\etc\\hosts" : "/etc/shadow",
            platform,
          }),
        );
        expect(protectedPreview.ok).toBe(false);
        if (!protectedPreview.ok) {
          expect(protectedPreview.error._tag).toBe("HostFsForbiddenError");
        }
      }),
  );

  it.effect(
    "recursively searches while skipping node_modules, .git, symlinks, and enforcing depth/node/result caps",
    () =>
      Effect.gen(function* () {
        const platform = yield* HostProcess.Platform;
        const root = yield* Effect.promise(() => makeTempDir("stardust-host-fs-search-"));
        const externalDir = yield* Effect.promise(() => makeTempDir("stardust-host-fs-ext-"));

        yield* Effect.promise(async () => {
          await NodeFSP.mkdir(NodePath.join(root, "src", "nested"), { recursive: true });
          await NodeFSP.mkdir(NodePath.join(root, "node_modules", "pkg"), { recursive: true });
          await NodeFSP.mkdir(NodePath.join(root, ".git", "refs"), { recursive: true });
          await NodeFSP.writeFile(NodePath.join(root, "target-root.txt"), "root");
          await NodeFSP.writeFile(NodePath.join(root, "src", "target-a.ts"), "a");
          await NodeFSP.writeFile(NodePath.join(root, "src", "nested", "TARGET-deep.md"), "deep");
          await NodeFSP.writeFile(
            NodePath.join(root, "node_modules", "pkg", "target-ignored.js"),
            "ignored",
          );
          await NodeFSP.writeFile(
            NodePath.join(root, ".git", "refs", "target-git-ignored"),
            "ignored",
          );
          await NodeFSP.writeFile(
            NodePath.join(externalDir, "target-escaped.txt"),
            "must-not-appear",
          );

          // Deep hierarchy exceeding maxDepth=2
          const deepPath = NodePath.join(root, "d1", "d2", "d3", "d4");
          await NodeFSP.mkdir(deepPath, { recursive: true });
          await NodeFSP.writeFile(NodePath.join(deepPath, "target-too-deep.txt"), "too-deep");
        });

        const linkToExternal = NodePath.join(root, "symlink-external");
        yield* Effect.promise(() =>
          NodeFSP.symlink(externalDir, linkToExternal, platform === "win32" ? "junction" : "dir"),
        );

        const testApp = buildHostFsTestHandler("read", { homeDir: root });
        yield* Effect.addFinalizer(() => Effect.promise(() => testApp.dispose()));

        const res = yield* Effect.promise(() =>
          testApp.handler(
            new Request(
              `http://localhost${HOST_FS_BASE_PATH}/search?root=${encodeURIComponent(root)}&q=target&recursive=1`,
            ),
          ),
        );
        expect(res.status).toBe(200);
        const body = (yield* Effect.promise(() => res.json())) as {
          ok: boolean;
          entries: Array<{ name: string; relativePath: string }>;
          truncated: boolean;
          scannedCount: number;
        };
        expect(body.ok).toBe(true);
        const rels = body.entries.map((entry) => entry.relativePath);
        expect(rels).toContain("target-root.txt");
        expect(rels).toContain("src/target-a.ts");
        expect(rels).toContain("src/nested/TARGET-deep.md");
        expect(rels).toContain("d1/d2/d3/d4/target-too-deep.txt");
        expect(rels.some((rel) => rel.includes("node_modules"))).toBe(false);
        expect(rels.some((rel) => rel.includes(".git"))).toBe(false);
        expect(rels.some((rel) => rel.includes("target-escaped"))).toBe(false);
        expect(body.scannedCount).toBeGreaterThan(0);

        // Non-recursive mode only checks direct children.
        const shallowRes = yield* Effect.promise(() =>
          testApp.handler(
            new Request(
              `http://localhost${HOST_FS_BASE_PATH}/search?root=${encodeURIComponent(root)}&q=target&recursive=0`,
            ),
          ),
        );
        expect(shallowRes.status).toBe(200);
        const shallowBody = (yield* Effect.promise(() => shallowRes.json())) as typeof body;
        expect(shallowBody.entries.map((entry) => entry.relativePath)).toEqual(["target-root.txt"]);

        // Enforce maxDepth cap.
        const depthCapped = yield* Effect.promise(() =>
          searchHostFsDirectory({
            rawRoot: root,
            query: "target",
            recursive: true,
            maxDepth: 2,
            platform,
          }),
        );
        expect(depthCapped.ok).toBe(true);
        if (depthCapped.ok) {
          expect(depthCapped.data.truncated).toBe(true);
          expect(
            depthCapped.data.entries.some((entry) => entry.name === "target-too-deep.txt"),
          ).toBe(false);
        }

        // Enforce maxScannedNodes cap.
        const scanCapped = yield* Effect.promise(() =>
          searchHostFsDirectory({
            rawRoot: root,
            query: "target",
            recursive: true,
            maxScannedNodes: 3,
            platform,
          }),
        );
        expect(scanCapped.ok).toBe(true);
        if (scanCapped.ok) {
          expect(scanCapped.data.truncated).toBe(true);
          expect(scanCapped.data.scannedCount).toBeLessThanOrEqual(3);
        }

        // Empty query returns 400; symlink root returns 403.
        expect(
          (yield* Effect.promise(() =>
            testApp.handler(
              new Request(
                `http://localhost${HOST_FS_BASE_PATH}/search?root=${encodeURIComponent(root)}&q=`,
              ),
            ),
          )).status,
        ).toBe(400);
        expect(
          (yield* Effect.promise(() =>
            testApp.handler(
              new Request(
                `http://localhost${HOST_FS_BASE_PATH}/search?root=${encodeURIComponent(linkToExternal)}&q=target`,
              ),
            ),
          )).status,
        ).toBe(403);
      }),
  );

  it.effect(
    "creates folders via /mkdir and renames entries via /rename while blocking traversal, symlinks, conflicts, and protected paths",
    () =>
      Effect.gen(function* () {
        const platform = yield* HostProcess.Platform;
        const dir = yield* Effect.promise(() => makeTempDir("stardust-host-fs-mutate-v27-"));
        const outsideDir = yield* Effect.promise(() => makeTempDir("stardust-host-fs-out2-"));
        const fileA = NodePath.join(dir, "alpha.txt");
        const fileB = NodePath.join(dir, "beta.txt");
        const dirLink = NodePath.join(dir, "link-dir");

        yield* Effect.promise(async () => {
          await NodeFSP.writeFile(fileA, "content-alpha");
          await NodeFSP.writeFile(fileB, "content-beta");
          await NodeFSP.symlink(outsideDir, dirLink, platform === "win32" ? "junction" : "dir");
        });

        const testApp = buildHostFsTestHandler("operate", { homeDir: dir });
        yield* Effect.addFinalizer(() => Effect.promise(() => testApp.dispose()));

        // mkdir success -> 201
        const mkdirRes = yield* Effect.promise(() =>
          testApp.handler(
            new Request(`http://localhost${HOST_FS_BASE_PATH}/mkdir`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ parentPath: dir, name: "新建目录" }),
            }),
          ),
        );
        expect(mkdirRes.status).toBe(201);
        const mkdirBody = (yield* Effect.promise(() => mkdirRes.json())) as {
          ok: boolean;
          entry: { name: string; path: string; kind: string };
        };
        expect(mkdirBody).toMatchObject({
          ok: true,
          entry: { name: "新建目录", kind: "directory" },
        });
        expect(
          (yield* Effect.promise(() => NodeFSP.stat(NodePath.join(dir, "新建目录")))).isDirectory(),
        ).toBe(true);

        // mkdir duplicate -> 409
        const dupDirRes = yield* Effect.promise(() =>
          testApp.handler(
            new Request(`http://localhost${HOST_FS_BASE_PATH}/mkdir`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ parentPath: dir, name: "新建目录" }),
            }),
          ),
        );
        expect(dupDirRes.status).toBe(409);

        // mkdir invalid names (traversal, separators, reserved) -> 400
        for (const badName of ["../escape", "sub/dir", "sub\\dir", "..", "CON", "nul.txt"]) {
          const badRes = yield* Effect.promise(() =>
            testApp.handler(
              new Request(`http://localhost${HOST_FS_BASE_PATH}/mkdir`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ parentPath: dir, name: badName }),
              }),
            ),
          );
          expect(badRes.status, badName).toBe(400);
        }

        // mkdir inside symlink directory -> 403
        const symlinkMkdirRes = yield* Effect.promise(() =>
          testApp.handler(
            new Request(`http://localhost${HOST_FS_BASE_PATH}/mkdir`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ parentPath: dirLink, name: "nope" }),
            }),
          ),
        );
        expect(symlinkMkdirRes.status).toBe(403);

        // mkdir in protected system path -> 403
        const protectedMkdir = yield* Effect.promise(() =>
          createHostFsDirectory({
            rawParentPath: platform === "win32" ? "C:\\Windows\\System32" : "/etc",
            rawName: "forbidden",
            platform,
          }),
        );
        expect(protectedMkdir.ok).toBe(false);
        if (!protectedMkdir.ok) {
          expect(protectedMkdir.error._tag).toBe("HostFsForbiddenError");
        }

        // rename success -> 200
        const renameRes = yield* Effect.promise(() =>
          testApp.handler(
            new Request(`http://localhost${HOST_FS_BASE_PATH}/rename`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ path: fileA, newName: "alpha-renamed.png" }),
            }),
          ),
        );
        expect(renameRes.status).toBe(200);
        const renameBody = (yield* Effect.promise(() => renameRes.json())) as {
          ok: boolean;
          entry: { name: string; path: string; kind: string; isImage: boolean };
        };
        expect(renameBody).toMatchObject({
          ok: true,
          entry: { name: "alpha-renamed.png", kind: "file", isImage: true },
        });
        const renamedPath = NodePath.join(dir, "alpha-renamed.png");
        expect(yield* Effect.promise(() => NodeFSP.readFile(renamedPath, "utf8"))).toBe(
          "content-alpha",
        );

        // rename overwriting existing target -> 409 and preserves existing target intact
        const overwriteRes = yield* Effect.promise(() =>
          testApp.handler(
            new Request(`http://localhost${HOST_FS_BASE_PATH}/rename`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ path: renamedPath, newName: "beta.txt" }),
            }),
          ),
        );
        expect(overwriteRes.status).toBe(409);
        expect(yield* Effect.promise(() => NodeFSP.readFile(fileB, "utf8"))).toBe("content-beta");

        // rename same name or case-only variant -> 409
        const sameNameRes = yield* Effect.promise(() =>
          testApp.handler(
            new Request(`http://localhost${HOST_FS_BASE_PATH}/rename`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ path: fileB, newName: "BETA.TXT" }),
            }),
          ),
        );
        expect(sameNameRes.status).toBe(409);

        // rename across directories -> 400
        const crossDirRes = yield* Effect.promise(() =>
          testApp.handler(
            new Request(`http://localhost${HOST_FS_BASE_PATH}/rename`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ path: fileB, newName: "../escaped.txt" }),
            }),
          ),
        );
        expect(crossDirRes.status).toBe(400);

        // rename symlink itself -> 403
        const symlinkRenameRes = yield* Effect.promise(() =>
          testApp.handler(
            new Request(`http://localhost${HOST_FS_BASE_PATH}/rename`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ path: dirLink, newName: "renamed-link" }),
            }),
          ),
        );
        expect(symlinkRenameRes.status).toBe(403);

        // rename protected system path -> 403
        const protectedRename = yield* Effect.promise(() =>
          renameHostFsEntry({
            rawPath: platform === "win32" ? "C:\\Windows\\System32" : "/etc/shadow",
            rawNewName: "hacked",
            platform,
          }),
        );
        expect(protectedRename.ok).toBe(false);
        if (!protectedRename.ok) {
          expect(protectedRename.error._tag).toBe("HostFsForbiddenError");
        }
      }),
  );

  it.effect(
    "supports resumable uploads via /upload init, chunk, status, complete, and abort routes",
    () =>
      Effect.gen(function* () {
        const dir = yield* Effect.promise(() => makeTempDir("stardust-host-fs-chunk-"));
        const testApp = buildHostFsTestHandler("operate", { homeDir: dir });
        yield* Effect.addFinalizer(() => Effect.promise(() => testApp.dispose()));

        const request = (path: string, init?: RequestInit) =>
          Effect.promise(() =>
            testApp.handler(new Request(`http://localhost${HOST_FS_BASE_PATH}${path}`, init)),
          );

        // init -> 201 + fresh progress
        const initRes = yield* request("/upload/init", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ dir, name: "parts.bin", sizeBytes: 10, chunkSize: 4 }),
        });
        expect(initRes.status).toBe(201);
        const progress = (yield* Effect.promise(() => initRes.json())) as {
          uploadId: string;
          chunkSize: number;
          sizeBytes: number;
          uploadedBytes: number;
          complete: boolean;
        };
        expect(progress.chunkSize).toBe(4);
        expect(progress.sizeBytes).toBe(10);
        expect(progress.uploadedBytes).toBe(0);
        expect(progress.complete).toBe(false);
        const uploadId = progress.uploadId;

        // wrong offset -> 400
        const wrongOffset = yield* request(`/upload/${uploadId}/chunk?offset=4`, {
          method: "PUT",
          body: Buffer.from("0123"),
        });
        expect(wrongOffset.status).toBe(400);

        // query/header offset mismatch -> 400
        const mismatched = yield* request(`/upload/${uploadId}/chunk?offset=0`, {
          method: "PUT",
          headers: { "x-upload-offset": "4" },
          body: Buffer.from("0123"),
        });
        expect(mismatched.status).toBe(400);

        // chunk 0..4 via query offset; 4..8 via header offset
        const chunk1 = yield* request(`/upload/${uploadId}/chunk?offset=0`, {
          method: "PUT",
          body: Buffer.from("0123"),
        });
        expect(chunk1.status).toBe(200);
        const chunk1Body = (yield* Effect.promise(() => chunk1.json())) as typeof progress;
        expect(chunk1Body.uploadedBytes).toBe(4);

        const chunk2 = yield* request(`/upload/${uploadId}/chunk`, {
          method: "PUT",
          headers: { "x-upload-offset": "4" },
          body: Buffer.from("4567"),
        });
        expect(chunk2.status).toBe(200);

        // status reflects server-confirmed offset
        const statusRes = yield* request(`/upload/${uploadId}`);
        expect(statusRes.status).toBe(200);
        const statusBody = (yield* Effect.promise(() => statusRes.json())) as typeof progress;
        expect(statusBody.uploadedBytes).toBe(8);
        expect(statusBody.complete).toBe(false);

        // final partial chunk -> complete -> promoted file with exact bytes
        const chunk3 = yield* request(`/upload/${uploadId}/chunk?offset=8`, {
          method: "PUT",
          body: Buffer.from("89"),
        });
        expect(chunk3.status).toBe(200);

        const completeRes = yield* request(`/upload/${uploadId}/complete`, { method: "POST" });
        expect(completeRes.status).toBe(200);
        const completeBody = (yield* Effect.promise(() => completeRes.json())) as {
          ok: boolean;
          entry: { name: string; kind: string };
        };
        expect(completeBody).toMatchObject({
          ok: true,
          entry: { name: "parts.bin", kind: "file" },
        });
        expect(
          yield* Effect.promise(() => NodeFSP.readFile(NodePath.join(dir, "parts.bin"), "utf8")),
        ).toBe("0123456789");

        // session is dropped after promotion
        expect((yield* request(`/upload/${uploadId}`)).status).toBe(404);

        // abort removes the session and the .part file
        const initRes2 = yield* request("/upload/init", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ dir, name: "aborted.bin", sizeBytes: 8, chunkSize: 4 }),
        });
        const progress2 = (yield* Effect.promise(() => initRes2.json())) as typeof progress;
        yield* request(`/upload/${progress2.uploadId}/chunk?offset=0`, {
          method: "PUT",
          body: Buffer.from("0123"),
        });
        expect((yield* request(`/upload/${progress2.uploadId}`, { method: "DELETE" })).status).toBe(
          200,
        );
        expect((yield* request(`/upload/${progress2.uploadId}`)).status).toBe(404);
        const leftovers = yield* Effect.promise(() =>
          NodeFSP.readdir(dir).then((names) => names.filter((name) => name.includes("aborted"))),
        );
        expect(leftovers).toEqual([]);

        // invalid init payloads -> 400; oversize -> 413
        const badName = yield* request("/upload/init", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ dir, name: "../evil", sizeBytes: 4, chunkSize: 4 }),
        });
        expect(badName.status).toBe(400);
        const oversize = yield* request("/upload/init", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            dir,
            name: "too-big.bin",
            sizeBytes: HOST_FS_MAX_UPLOAD_BYTES + 1,
            chunkSize: 4,
          }),
        });
        expect(oversize.status).toBe(413);

        // read scope cannot init sessions
        const readApp = buildHostFsTestHandler("read", { homeDir: dir });
        yield* Effect.addFinalizer(() => Effect.promise(() => readApp.dispose()));
        const readInit = yield* Effect.promise(() =>
          readApp.handler(
            new Request(`http://localhost${HOST_FS_BASE_PATH}/upload/init`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ dir, name: "nope.bin", sizeBytes: 4, chunkSize: 4 }),
            }),
          ),
        );
        expect(readInit.status).toBe(403);
      }),
  );
});
