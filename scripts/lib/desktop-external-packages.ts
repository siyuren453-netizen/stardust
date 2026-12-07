/** Keep bundler externals aligned with the staged production dependency list. */
const DESKTOP_RUNTIME_EXTERNAL_PREFIXES = [
  "@napi-rs/keyring",
  "@crowecawcaw/xa11y",
  "@clerk/electron-passkeys",
  "electron-webauthn",
  "ffi-rs",
  "@yuuang/",
] as const;

// Windows desktop main uses DPAPI and Windows Hello directly instead of these native packages.
const WINDOWS_EXCLUDED_DESKTOP_EXTERNAL_PREFIXES = [
  "@napi-rs/keyring",
  "electron-webauthn",
  "@electron-webauthn/",
] as const;

export function isDesktopRuntimeExternalDependency(id: string): boolean {
  return DESKTOP_RUNTIME_EXTERNAL_PREFIXES.some((prefix) => id.startsWith(prefix));
}

export function selectDesktopRuntimeExternalDependencies(
  dependencies: Readonly<Record<string, string>>,
  platform?: "mac" | "linux" | "win",
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(dependencies).filter(([name]) => {
      if (!isDesktopRuntimeExternalDependency(name)) return false;
      if (
        platform === "win" &&
        WINDOWS_EXCLUDED_DESKTOP_EXTERNAL_PREFIXES.some((prefix) => name.startsWith(prefix))
      ) {
        return false;
      }
      return true;
    }),
  );
}
