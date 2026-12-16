import { EnvironmentId, PHONE_LOCAL_ENV_ID } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { m } from "../../i18n/messages";
import { resolveSingleMachineLabel } from "../../lib/machineLabels";
import { makeThreadShellFixture } from "../../test-fixtures";
import { homeListFilterEnvironments } from "./home-list-filter-menu";
import { buildHomeListMachineContext, disconnectedHomeComputer } from "./home-list-machine-labels";

it("labels both home list rows when only the Mac is available and the Windows PC is disabled", () => {
  const windows = EnvironmentId.make("windows");
  const mac = EnvironmentId.make("mac");
  const paired = [
    {
      environmentId: windows,
      environmentLabel: "DESKTOP-GKL51MT",
      isEnabled: false,
      connectionState: "available" as const,
    },
    {
      environmentId: mac,
      environmentLabel: "rensiyu的Mac Mini",
      isEnabled: true,
      connectionState: "connected" as const,
    },
  ].map(
    (env) =>
      ({
        ...env,
        displayUrl: "",
        isRelayManaged: false,
        connectionError: null,
        connectionErrorTraceId: null,
      }) as const,
  );
  const phone = { ...paired[1]!, environmentId: EnvironmentId.make(PHONE_LOCAL_ENV_ID) };
  const offlineMac = { ...paired[1]!, connectionState: "offline" as const };
  expect(disconnectedHomeComputer(homeListFilterEnvironments(paired))).toBeNull();
  expect(disconnectedHomeComputer(homeListFilterEnvironments([paired[0]!, phone]))).toBeNull();
  expect(disconnectedHomeComputer(homeListFilterEnvironments([offlineMac, phone]))).toBe("Mac");
  expect(
    disconnectedHomeComputer(
      homeListFilterEnvironments([
        offlineMac,
        { ...paired[0]!, isEnabled: true, connectionState: "connected" },
      ]),
    ),
  ).toBeNull();

  const threads = [windows, mac].map((environmentId) => makeThreadShellFixture({ environmentId }));
  const context = buildHomeListMachineContext({
    environments: homeListFilterEnvironments(paired),
    pairedEnvironments: homeListFilterEnvironments(paired, { includeDisabled: true }),
    threads,
    pendingTasks: [],
  });

  const labels = threads.map(({ environmentId }) =>
    resolveSingleMachineLabel({ environmentId, context }, m),
  );
  expect(labels).toEqual(["DESKTOP-GKL51MT", "rensiyu的Mac Mini"]);
});

it("includes a runtime outside the paired list and a pending task on the phone", () => {
  const environmentId = EnvironmentId.make("mac");
  const phone = EnvironmentId.make(PHONE_LOCAL_ENV_ID);
  const context = buildHomeListMachineContext({
    environments: [{ environmentId, label: "Mac", connectionState: "connected" }],
    pairedEnvironments: [],
    threads: [{ environmentId }],
    pendingTasks: [{ environmentId: phone }],
  });

  expect(resolveSingleMachineLabel({ environmentId, context }, m)).toBe("Mac");
  expect(resolveSingleMachineLabel({ environmentId: phone, context }, m)).toBe("Phone Local");
});
