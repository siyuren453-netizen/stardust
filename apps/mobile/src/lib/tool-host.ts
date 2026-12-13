import { preferredMac } from "@t3tools/contracts";
import { EnvironmentId, isPhoneLocalEnvironmentId } from "@t3tools/contracts";

export function toolRouteEnvironment(value?: string | readonly string[]) {
  const raw = (typeof value === "string" ? value : value?.[0])?.trim();
  return raw ? EnvironmentId.make(raw) : null;
}

export function resolveToolHost<T extends { readonly environmentId: EnvironmentId }>(
  environments: readonly T[],
  requested: EnvironmentId | null,
) {
  const hosts = environments.filter((host) => !isPhoneLocalEnvironmentId(host.environmentId));
  const preferred = preferredMac(hosts);
  const selected =
    requested === null
      ? (preferred ?? (hosts.length === 1 ? hosts[0] : undefined))
      : hosts.find((host) => host.environmentId === requested);
  return { hosts, selected };
}
