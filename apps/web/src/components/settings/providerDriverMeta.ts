import { ProviderDriverKind } from "@t3tools/contracts";

export { providerClients } from "@t3tools/client-runtime/provider-clients";

export const CUSTOM_API_DRIVER_KIND = ProviderDriverKind.make("customApi");

export function isCustomApiDriver(driverKind: ProviderDriverKind | string | undefined): boolean {
  return driverKind === CUSTOM_API_DRIVER_KIND;
}
