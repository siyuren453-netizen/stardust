import { PermissionsAndroid, Platform } from "react-native";

// Metro turns `import("react-native")` into `importAll`, which evaluates every lazy getter on
// `react-native` including dev-only `DevMenu`/`DevSettings` and crashes iOS Release via RCTFatal.
export function getNativePlatformOS(): string {
  return Platform.OS;
}

export async function requestAndroidLegacyStoragePermission(): Promise<boolean> {
  if (Platform.OS !== "android") return true;
  const androidApiLevel =
    typeof Platform.Version === "number"
      ? Platform.Version
      : Number.parseInt(String(Platform.Version), 10);
  if (!Number.isFinite(androidApiLevel) || androidApiLevel >= 29) {
    return true;
  }
  const result = await PermissionsAndroid.request(
    PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE,
  );
  return result === PermissionsAndroid.RESULTS.GRANTED;
}
