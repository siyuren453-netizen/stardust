import { EnvironmentId, preferredMac } from "@t3tools/contracts";
import { describe, it, expect } from "vite-plus/test";
import { resolveToolHost } from "./tool-host";
const pc = {
  environmentId: EnvironmentId.make("pc"),
  label: "PC",
  connection: { phase: "connected" },
  serverConfig: { environment: { platform: { os: "windows" } } },
};
const mac = {
  environmentId: EnvironmentId.make("mac"),
  label: "Studio",
  connection: { phase: "connected" },
  serverConfig: { environment: { platform: { os: "darwin", machine: "desktop" } } },
};
const cached = {
  environmentId: EnvironmentId.make("mini"),
  label: "用户的Mac Mini",
  connection: { phase: "connected" },
};
describe("Mac default", () => {
  it("uses the reported platform before custom icons or labels", () => {
    expect(resolveToolHost([pc, mac], null).selected).toBe(mac);
    expect(preferredMac([{ ...pc, label: "Mac Mini" }])).toBeUndefined();
    expect(preferredMac([pc, cached])).toBe(cached);
    expect(preferredMac([pc, { ...mac, entry: { enabled: false } }])).toBeUndefined();
  });
  it("never overrides a manual selection, even if it disappears", () => {
    expect(resolveToolHost([mac, pc], pc.environmentId).selected).toBe(pc);
    expect(resolveToolHost([mac], pc.environmentId).selected).toBeUndefined();
  });
  it("keeps a Mac as the target offline and excludes the phone itself", () => {
    const offline = { ...mac, connection: { phase: "offline" } };
    expect(resolveToolHost([pc, offline], null).selected).toBe(offline);
    expect(
      preferredMac([{ ...mac, environmentId: EnvironmentId.make("phone-local") }]),
    ).toBeUndefined();
  });
});
