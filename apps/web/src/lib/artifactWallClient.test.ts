import { testUiLocale } from "../../test/uiLocale";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { EnvironmentId, type WallArtifact } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { artifactFileUrl, fileFromArtifact, loadWallArtifacts } from "./artifactWallClient";

const mocks = vi.hoisted(() => ({
  connection: vi.fn(),
  desktopToken: vi.fn(),
  fetch: vi.fn(),
  loadOrCreateProofKey: vi.fn(),
  createDpopProof: vi.fn(),
}));
vi.mock("../state/session", () => ({ readPreparedConnection: mocks.connection }));
vi.mock("../environments/primary/desktopAuth", () => ({
  readDesktopPrimaryBearerToken: mocks.desktopToken,
}));
vi.mock("../cloud/dpop", () => ({
  layer: Layer.empty,
  loadOrCreateProofKey: mocks.loadOrCreateProofKey,
}));
vi.mock("@t3tools/client-runtime/relay", () => ({
  DpopProof: {
    createProof: mocks.createDpopProof,
  },
}));

const environment = EnvironmentId.make("fixture-environment");
const artifact: WallArtifact = {
  id: "fixture-capability",
  name: "示例.png",
  path: "/fixture/示例.png",
  threadId: "fixture-thread",
  kind: "image",
  source: "attachment",
  extension: "png",
  createdAt: "2026-10-06T00:00:00.000Z",
  sizeBytes: 3,
};
const connection = (
  authorization: unknown = { _tag: "Bearer", token: "fixture-bearer" },
  primary = true,
) => ({
  httpBaseUrl: "http://127.0.0.1:5747",
  httpAuthorization: authorization,
  target: { _tag: primary ? "PrimaryConnectionTarget" : "BearerConnectionTarget" },
});
const load = (signal = new AbortController().signal) =>
  loadWallArtifacts(environment, "fixture-thread", "thread", signal);
describe("artifact wall environment authentication", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("window", { location: { href: "t3code://app/", origin: "t3code://app" } });
    vi.stubGlobal("fetch", mocks.fetch);
    mocks.connection.mockReturnValue(connection());
    mocks.fetch.mockImplementation(async () => Response.json({ artifacts: [artifact] }));
    mocks.loadOrCreateProofKey.mockReturnValue(Effect.succeed({ publicJwk: {}, sign: vi.fn() }));
    mocks.createDpopProof.mockReturnValue(Effect.succeed("fixture-dpop-proof"));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("reads cross-origin desktop lists with a bearer and no ambient cookies", async () => {
    using _locale = testUiLocale("zh-CN");
    await expect(load()).resolves.toEqual([artifact]);
    const [url, init] = mocks.fetch.mock.calls[0]!;
    expect(new URL(url).origin).toBe("http://127.0.0.1:5747");
    expect(new URL(url).searchParams.get("threadId")).toBe("fixture-thread");
    expect(init.credentials).toBe("omit");
    expect(init.headers.Authorization).toBe("Bearer fixture-bearer");
    expect(mocks.desktopToken).not.toHaveBeenCalled();
  });
  it("reuses primary desktop auth when the prepared connection has no bearer", async () => {
    using _locale = testUiLocale("zh-CN");
    mocks.connection.mockReturnValue(connection(null));
    window.desktopBridge = {} as NonNullable<typeof window.desktopBridge>;
    mocks.desktopToken.mockResolvedValue("fixture-desktop-token");
    await load();
    expect(mocks.fetch.mock.calls[0]?.[1]).toMatchObject({
      credentials: "omit",
      headers: { Authorization: "Bearer fixture-desktop-token" },
    });
  });
  it("reports missing desktop authorization before any list request", async () => {
    using _locale = testUiLocale("zh-CN");
    mocks.connection.mockReturnValue(connection(null));
    window.desktopBridge = {} as NonNullable<typeof window.desktopBridge>;
    mocks.desktopToken.mockResolvedValue(null);
    await expect(load()).rejects.toThrow("本机连接未授权，请重新连接后重试");
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("reports desktop bridge failures in Chinese", async () => {
    using _locale = testUiLocale("zh-CN");
    mocks.connection.mockReturnValue(connection(null));
    window.desktopBridge = {} as NonNullable<typeof window.desktopBridge>;
    mocks.desktopToken.mockRejectedValue(new Error("IPC failure"));
    await expect(load()).rejects.toThrow("无法读取本机授权，请重新连接后重试");
  });
  it("reports pending connections before issuing any request", async () => {
    using _locale = testUiLocale("zh-CN");
    mocks.connection.mockReturnValue(null);
    expect(artifactFileUrl(environment, artifact.id)).toBeNull();
    await expect(load()).rejects.toThrow("连接尚未就绪，请稍后重试");
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("does not send a primary desktop token to a secondary connection", async () => {
    using _locale = testUiLocale("zh-CN");
    mocks.connection.mockReturnValue(connection(null, false));
    window.desktopBridge = {} as NonNullable<typeof window.desktopBridge>;
    await load();
    expect(mocks.desktopToken).not.toHaveBeenCalled();
    expect(mocks.fetch.mock.calls[0]?.[1]).toMatchObject({ credentials: "include" });
  });
  it("keeps browser cookie/session auth for same-origin connections", async () => {
    using _locale = testUiLocale("zh-CN");
    mocks.connection.mockReturnValue(connection(null));
    vi.stubGlobal("window", {
      location: { href: "http://127.0.0.1:5747/", origin: "http://127.0.0.1:5747" },
    });
    await load();
    expect(mocks.fetch.mock.calls[0]?.[1]).toMatchObject({ credentials: "include" });
    expect(mocks.fetch.mock.calls[0]?.[1].headers).toBeUndefined();
  });
  it("explains unsupported cross-origin cookie sessions without claiming an empty wall", async () => {
    using _locale = testUiLocale("zh-CN");
    mocks.connection.mockReturnValue(connection(null));
    mocks.fetch.mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(load()).rejects.toThrow("此连接的登录状态无法跨来源读取，请使用本机连接后重试");
  });
  it.each([
    [401, "连接授权已失效，请重新连接后重试"],
    [403, "此连接无权读取产物"],
    [500, "暂时无法读取产物，请重试"],
  ])("reports list HTTP %s in Chinese", async (status, message) => {
    using _locale = testUiLocale("zh-CN");
    mocks.fetch.mockResolvedValue(new Response(null, { status }));
    await expect(load()).rejects.toThrow(message);
  });
  it("translates transport failures", async () => {
    using _locale = testUiLocale("zh-CN");
    mocks.fetch.mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(load()).rejects.toThrow("暂时无法连接产物服务，请重试");
  });
  it("rejects malformed data instead of treating it as no artifacts", async () => {
    using _locale = testUiLocale("zh-CN");
    mocks.fetch.mockResolvedValue(Response.json({ unexpected: [] }));
    await expect(load()).rejects.toThrow("产物数据读取失败，请重试");
  });
  it("preserves abort cancellation", async () => {
    using _locale = testUiLocale("zh-CN");
    const controller = new AbortController();
    const error = new DOMException("aborted", "AbortError");
    controller.abort();
    mocks.fetch.mockRejectedValue(error);
    await expect(load(controller.signal)).rejects.toBe(error);
  });
  it("supports same-origin tailnet HTTPS and LAN origins with session cookies", async () => {
    using _locale = testUiLocale("zh-CN");
    for (const baseOrigin of [
      "https://desktop-gkl51mt.tailf7574f.ts.net",
      "http://192.168.1.50:3773",
    ]) {
      mocks.fetch.mockClear();
      mocks.connection.mockReturnValue({
        ...connection(null),
        httpBaseUrl: baseOrigin,
      });
      vi.stubGlobal("window", {
        location: {
          href: `${baseOrigin}/threads/1`,
          origin: baseOrigin,
        },
      });
      await expect(load()).resolves.toEqual([artifact]);
      expect(new URL(mocks.fetch.mock.calls[0]![0]).origin).toBe(baseOrigin);
      expect(mocks.fetch.mock.calls[0]?.[1]).toMatchObject({ credentials: "include" });
      expect(artifactFileUrl(environment, artifact.id)).toBe(
        `${baseOrigin}/api/artifact-wall/file/${artifact.id}`,
      );
    }
  });
  it("supports authenticated cross-origin LAN/tailnet Bearer and DPoP connections", async () => {
    using _locale = testUiLocale("zh-CN");
    const remoteBase = "https://desktop-gkl51mt.tailf7574f.ts.net";
    mocks.connection.mockReturnValue({
      ...connection({ _tag: "Bearer", token: "remote-bearer" }, false),
      httpBaseUrl: remoteBase,
    });
    await expect(load()).resolves.toEqual([artifact]);
    expect(new URL(mocks.fetch.mock.calls[0]![0]).origin).toBe(remoteBase);
    expect(mocks.fetch.mock.calls[0]?.[1]).toMatchObject({
      credentials: "omit",
      headers: { Authorization: "Bearer remote-bearer" },
    });
    expect(artifactFileUrl(environment, artifact.id)).toBe(
      `${remoteBase}/api/artifact-wall/file/${artifact.id}`,
    );

    mocks.fetch.mockClear();
    mocks.connection.mockReturnValue({
      ...connection({ _tag: "Dpop", accessToken: "fixture-dpop-token" }, false),
      httpBaseUrl: remoteBase,
    });
    await expect(load()).resolves.toEqual([artifact]);
    expect(mocks.createDpopProof).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "GET",
        url: `${remoteBase}/api/artifact-wall/list?threadId=fixture-thread&scope=thread`,
        accessToken: "fixture-dpop-token",
      }),
    );
    expect(mocks.fetch.mock.calls[0]?.[1]).toMatchObject({
      credentials: "omit",
      headers: {
        Authorization: "DPoP fixture-dpop-token",
        DPoP: "fixture-dpop-proof",
      },
    });
    expect(artifactFileUrl(environment, artifact.id)).toBe(
      `${remoteBase}/api/artifact-wall/file/${artifact.id}`,
    );
  });
  it("fails cleanly before fetch when DPoP proof signing fails", async () => {
    using _locale = testUiLocale("zh-CN");
    mocks.connection.mockReturnValue({
      ...connection({ _tag: "Dpop", accessToken: "fixture-dpop-token" }, false),
      httpBaseUrl: "https://desktop-gkl51mt.tailf7574f.ts.net",
    });
    mocks.createDpopProof.mockReturnValue(Effect.fail("sign failed"));
    await expect(load()).rejects.toThrow("无法读取本机授权，请重新连接后重试");
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("blocks unauthenticated cross-origin remote connections and blank tokens without fetching", async () => {
    using _locale = testUiLocale("zh-CN");
    mocks.connection.mockReturnValue({
      ...connection(null, false),
      httpBaseUrl: "https://remote.test",
    });
    expect(artifactFileUrl(environment, artifact.id)).toBeNull();
    await expect(load()).rejects.toThrow("此连接的登录状态无法跨来源读取，请使用本机连接后重试");

    mocks.connection.mockReturnValue({
      ...connection({ _tag: "Bearer", token: "   " }, false),
      httpBaseUrl: "https://remote.test",
    });
    expect(artifactFileUrl(environment, artifact.id)).toBeNull();
    await expect(load()).rejects.toThrow("本机连接未授权，请重新连接后重试");

    mocks.connection.mockReturnValue({
      ...connection(),
      httpBaseUrl: "javascript:alert(1)",
    });
    expect(artifactFileUrl(environment, artifact.id)).toBeNull();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("downloads capability files without cookies or authorization, matching thumbnails", async () => {
    using _locale = testUiLocale("zh-CN");
    mocks.fetch.mockResolvedValue(
      new Response("png", { headers: { "Content-Type": "image/png" } }),
    );
    const file = await fileFromArtifact(environment, artifact);
    expect(file.name).toBe("示例.png");
    expect(file.type).toBe("image/png");
    expect(file.size).toBe(3);
    expect(mocks.fetch.mock.calls[0]).toEqual([
      artifactFileUrl(environment, artifact.id),
      { credentials: "omit" },
    ]);
  });
  it("reports expired file capabilities", async () => {
    using _locale = testUiLocale("zh-CN");
    mocks.fetch.mockResolvedValue(new Response(null, { status: 403 }));
    await expect(fileFromArtifact(environment, artifact)).rejects.toThrow(
      "文件已失效，请刷新产物墙",
    );
  });
  it("translates file network and body failures", async () => {
    using _locale = testUiLocale("zh-CN");
    mocks.fetch.mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(fileFromArtifact(environment, artifact)).rejects.toThrow(
      "暂时无法连接产物服务，请重试",
    );
    mocks.fetch.mockResolvedValue({
      ok: true,
      blob: () => Promise.reject(new Error("stream failed")),
    });
    await expect(fileFromArtifact(environment, artifact)).rejects.toThrow("文件读取失败，请重试");
  });
});
