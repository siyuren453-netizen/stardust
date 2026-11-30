import {
  EnvironmentId,
  managedCapabilityDenial,
  type AdvertisedEndpoint,
  type ManagedPolicySummary,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";
import {
  AdvertisedEndpointListRow,
  AuthorizedClientsHeaderAction,
} from "./AuthorizedClientsSettings";

const localId = EnvironmentId.make("local");
const serviceId = EnvironmentId.make("service");

const state = vi.hoisted(() => ({
  primaryEnvironmentId: null as string | null,
  policies: new Map<string, unknown>(),
}));

vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  usePrimaryEnvironmentId: (() => state.primaryEnvironmentId) as never,
}));
vi.mock(import("../../state/entities"), async (original) => ({
  ...(await original()),
  useServerConfigs: (() =>
    new Map(
      [...state.policies].map(([environmentId, managedPolicy]) => [
        environmentId,
        { managedPolicy },
      ]),
    )) as never,
}));
vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => vi.fn()) as never,
}));

const remoteClientsOff: ManagedPolicySummary = {
  organization: "Example Corp",
  lockedSettings: [],
  limits: { clients: ["desktop"] },
};

function setup(policies: ReadonlyArray<readonly [EnvironmentId, ManagedPolicySummary]>) {
  state.primaryEnvironmentId = localId;
  state.policies = new Map(policies);
}

const renderHeader = (environmentId: EnvironmentId) =>
  render(
    <AuthorizedClientsHeaderAction
      environmentId={environmentId}
      onPairingLinkCreated={() => {}}
      clientSessions={null}
      isRevokingOtherClients={false}
      onRevokeOtherClients={() => {}}
      delegatableScopes={[]}
    />,
  );

describe("AuthorizedClientsHeaderAction", () => {
  const denial = managedCapabilityDenial(remoteClientsOff, "remoteClients")!;

  it("follows the selected service's policy, not the primary's", async () => {
    setup([[serviceId, remoteClientsOff]]);
    await using screen = await renderHeader(serviceId);

    await expect.element(screen.getByRole("group", { name: denial })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Create link" })).toBeDisabled();
  });

  it("leaves pairing open on an unmanaged service when the primary is managed", async () => {
    setup([[localId, remoteClientsOff]]);
    await using screen = await renderHeader(serviceId);

    await expect.element(screen.getByRole("button", { name: "Create link" })).toBeEnabled();
    expect(screen.getByRole("group", { name: denial }).query()).toBeNull();
  });
});

describe("AdvertisedEndpointListRow", () => {
  const customHttpsEndpoint: AdvertisedEndpoint = {
    id: "manual:https://www.h54ea1acc.nyat.app:16542",
    label: "Custom HTTPS",
    provider: { id: "manual", label: "Manual", kind: "manual", isAddon: false },
    httpBaseUrl: "https://www.h54ea1acc.nyat.app:16542/",
    wsBaseUrl: "wss://www.h54ea1acc.nyat.app:16542/",
    reachability: "public",
    compatibility: { hostedHttpsApp: "compatible", desktopApp: "compatible" },
    source: "user",
    status: "available",
  };

  it("renders saved custom HTTPS endpoints without Setup required and exposes edit/remove actions", async () => {
    const onEditCustom = vi.fn();
    const onRemoveCustom = vi.fn();
    const onSetDefault = vi.fn();
    await using screen = await render(
      <AdvertisedEndpointListRow
        endpoint={customHttpsEndpoint}
        isDefault={false}
        onSetDefault={onSetDefault}
        onSetupTailscaleServe={() => {}}
        onDisableTailscaleServe={() => {}}
        isUpdatingTailscaleServe={false}
        canEditCustom
        onEditCustom={onEditCustom}
        onRemoveCustom={onRemoveCustom}
      />,
    );

    expect(screen.getByText("Setup required").query()).toBeNull();
    await expect.element(screen.getByRole("button", { name: "Edit" })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Remove" })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Set as default" })).toBeVisible();
  });

  it("marks env-only custom HTTPS endpoints with Env badge instead of Setup required", async () => {
    await using screen = await render(
      <AdvertisedEndpointListRow
        endpoint={{ ...customHttpsEndpoint, status: "unknown" }}
        isDefault={true}
        onSetDefault={() => {}}
        onSetupTailscaleServe={() => {}}
        onDisableTailscaleServe={() => {}}
        isUpdatingTailscaleServe={false}
        isEnvManagedCustom
      />,
    );

    expect(screen.getByText("Setup required").query()).toBeNull();
    await expect.element(screen.getByText("Env")).toBeVisible();
    expect(screen.getByRole("button", { name: "Remove" }).query()).toBeNull();
  });
});
