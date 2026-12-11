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

  it("uses computer names for both primary and secondary environments and merged groups", () => {
    const envs: MachineEnvironmentLike[] = [
      {
        environmentId: envMac,
        label: "rensiyu的Mac Mini",
        relayManaged: true,
        connection: { phase: "connected" },
      },
      {
        environmentId: envLocal,
        label: "DESKTOP-GKL51MT",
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
    expect(ctx.primaryEnvironmentId).toBe(envLocal);

    expect(
      resolveProjectGroupMachineLabel(
        { environmentIds: [envLocal], context: ctx },
        identityResolve,
      ),
    ).toBe("DESKTOP-GKL51MT");
    expect(
      resolveProjectGroupMachineLabel({ environmentIds: [envMac], context: ctx }, identityResolve),
    ).toBe("rensiyu的Mac Mini");
    expect(
      resolveProjectGroupMachineLabel(
        { environmentIds: [envMac, envLocal, envLocal], context: ctx },
        identityResolve,
      ),
    ).toBe("DESKTOP-GKL51MT + rensiyu的Mac Mini");
    expect(
      resolveProjectGroupMachineLabel(
        { environmentIds: [envLocal, envMac, envLinux], context: ctx },
        identityResolve,
      ),
    ).toBe("DESKTOP-GKL51MT +2");
    expect(
      resolveProjectGroupMachineLabel(
        { environmentIds: [envMac, envLinux], context: ctx },
        identityResolve,
      ),
    ).toBe("rensiyu的Mac Mini + Ubuntu Server");

    expect(
      resolveRemoteThreadMachineLabel({ environmentId: envLocal, context: ctx }, identityResolve),
    ).toBeNull();
    expect(
      resolveRemoteThreadMachineLabel({ environmentId: envMac, context: ctx }, identityResolve),
    ).toBe("rensiyu的Mac Mini");

    expect(
      resolveSingleMachineLabel({ environmentId: envLocal, context: ctx }, identityResolve),
    ).toBe("DESKTOP-GKL51MT");
    expect(
      resolveSingleMachineLabel({ environmentId: envMac, context: ctx }, identityResolve),
    ).toBe("rensiyu的Mac Mini");
  });

  it("prefers the row name, falls back to the registry, and reserves Phone Local for the device", () => {
    const ctx = buildMobileMachineContext(
      [{ environmentId: envLocal, label: "  DESKTOP-GKL51MT  " }],
      [envLocal, envMac],
    );
    for (const [environmentId, environmentLabel, expected] of [
      [envLocal, "  Office PC  ", "Office PC"],
      [envLocal, "  ", "DESKTOP-GKL51MT"],
      [envMac, null, "Remote"],
      [envPhone, null, "Phone Local"],
    ] as const) {
      expect(
        resolveSingleMachineLabel(
          { environmentId, environmentLabel, context: ctx },
          identityResolve,
        ),
      ).toBe(expected);
    }
  });
});
