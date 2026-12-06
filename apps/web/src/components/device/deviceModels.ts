import {
  resolveDeviceModelId,
  type DeviceAccessorySource,
  type DeviceModelSource,
} from "@t3tools/client-runtime/device/model";
import type { DevicePlatform } from "@t3tools/contracts";

// Bundled Apple 3D GLB shells (~11.5 MB) are omitted in Glimmer; DevicePhoneViewport falls back to its procedural shell.
const models: Partial<Record<DeviceModelSource["id"], DeviceModelSource>> = {};

export function deviceModel(platform: DevicePlatform, name: string): DeviceModelSource | null {
  const id = resolveDeviceModelId(platform, name);
  return id ? (models[id] ?? null) : null;
}

export function deviceKeyboard(
  _platform: DevicePlatform,
  _name: string,
): DeviceAccessorySource | null {
  return null;
}
