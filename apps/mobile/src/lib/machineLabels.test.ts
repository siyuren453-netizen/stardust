import { EnvironmentId, PHONE_LOCAL_ENV_ID } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { m } from "../i18n/messages";
import {
  buildMobileMachineContext,
  resolveProjectGroupMachineLabel,
  resolveRemoteThreadMachineLabel,
  resolveSingleMachineLabel,
  type MachineEnvironmentLike,
} from "./machineLabels";

const identityResolve = m;

const envLocal = EnvironmentId.make("env-local");
const envMac = EnvironmentId.make("env-mac");
const envLinux = EnvironmentId.make("env-linux");
const envPhone = EnvironmentId.make(PHONE_LOCAL_ENV_ID);

describe("machineLabels", () => {
  it("hides all machine labels when only one computer (plus phone-local) is connected", () => {
    const envs: MachineEnvironmentLike[] = [
      {
        environmentId: envLocal,
        label: "Windows PC",
        relayManaged: false,
        connection: { phase: "connected" },
      },
      {
        environmentId: envPhone,
        label: "On-Device",
        connection: { phase: "connected" },
      },
    ];
    const ctx = buildMobileMachineContext(envs);
    expect(ctx.showMachineLabels).toBe(false);
    expect(ctx.connectedComputerEnvironments).toHaveLength(1);
    expect(ctx.primaryEnvironmentId).toBe(envLocal);
    expect(
      resolveProjectGroupMachineLabel(
        { environmentIds: [envLocal], context: ctx },
        identityResolve,
      ),
    ).toBeNull();
    expect(
      resolveRemoteThreadMachineLabel({ environmentId: envLocal, context: ctx }, identityResolve),
    ).toBeNull();
    expect(
      resolveSingleMachineLabel({ environmentId: envLocal, context: ctx }, identityResolve),
    ).toBeNull();
  });

  it("labels primary computer as Local, remote computers by name, and merged groups consistently", () => {
    const envs: MachineEnvironmentLike[] = [
      {
        environmentId: envMac,
        label: "rensiyu的Mac Mini",
        relayManaged: true,
        connection: { phase: "connected" },
      },
      {
        environmentId: envLocal,
        label: "本地电脑",
        relayManaged: false,
        connection: { phase: "connected" },
      },
      {
        environmentId: envLinux,
        label: "Ubuntu Server",
        relayManaged: true,
        connection: { phase: "connected" },
      },
    ];
    const ctx = buildMobileMachineContext(envs);
    expect(ctx.showMachineLabels).toBe(true);
    // Prefers non-relay primary computer
    expect(ctx.primaryEnvironmentId).toBe(envLocal);

    expect(
      resolveProjectGroupMachineLabel(
        { environmentIds: [envLocal], context: ctx },
        identityResolve,
      ),
    ).toBe("Local");
    expect(
      resolveProjectGroupMachineLabel({ environmentIds: [envMac], context: ctx }, identityResolve),
    ).toBe("rensiyu的Mac Mini");
    expect(
      resolveProjectGroupMachineLabel(
        { environmentIds: [envLocal, envMac], context: ctx },
        identityResolve,
      ),
    ).toBe("Local + rensiyu的Mac Mini");
    expect(
      resolveProjectGroupMachineLabel(
        { environmentIds: [envLocal, envMac, envLinux], context: ctx },
        identityResolve,
      ),
    ).toBe("Local +2");
    expect(
      resolveProjectGroupMachineLabel(
        { environmentIds: [envMac, envLinux], context: ctx },
        identityResolve,
      ),
    ).toBe("rensiyu的Mac Mini + Ubuntu Server");

    // Thread row trailing badge: null on local, name on remote
    expect(
      resolveRemoteThreadMachineLabel({ environmentId: envLocal, context: ctx }, identityResolve),
    ).toBeNull();
    expect(
      resolveRemoteThreadMachineLabel({ environmentId: envMac, context: ctx }, identityResolve),
    ).toBe("rensiyu的Mac Mini");

    // Thread header subtitle label: Local for primary, remote name for remote
    expect(
      resolveSingleMachineLabel({ environmentId: envLocal, context: ctx }, identityResolve),
    ).toBe("Local");
    expect(
      resolveSingleMachineLabel({ environmentId: envMac, context: ctx }, identityResolve),
    ).toBe("rensiyu的Mac Mini");
  });
});
