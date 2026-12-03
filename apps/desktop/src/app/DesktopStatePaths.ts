import { sharesDesktopHostScope } from "@t3tools/shared/stardustProfileMigration";
import { STARDUST_WINDOWS_BRAND } from "@t3tools/shared/stardustWindowsBrand";
import * as Option from "effect/Option";

export type JoinPath = (first: string, ...segments: string[]) => string;

export function normalizeConfiguredBaseDir(t3Home: Option.Option<string>): Option.Option<string> {
  if (Option.isNone(t3Home)) {
    return Option.none();
  }
  const trimmed = t3Home.value.trim();
  return trimmed.length > 0 ? Option.some(trimmed) : Option.none();
}

export function resolveConfiguredDesktopHome(input: {
  readonly isPackaged: boolean;
  readonly customHome: Option.Option<string>;
  readonly t3Home: Option.Option<string>;
}): Option.Option<string> {
  const customHome = normalizeConfiguredBaseDir(input.customHome);
  if (input.isPackaged) {
    return customHome;
  }
  return Option.orElse(customHome, () => normalizeConfiguredBaseDir(input.t3Home));
}

export function resolveDesktopBaseDir(input: {
  readonly homeDirectory: string;
  readonly joinPath: JoinPath;
  readonly t3Home: Option.Option<string>;
}): string {
  return Option.getOrElse(normalizeConfiguredBaseDir(input.t3Home), () =>
    input.joinPath(input.homeDirectory, STARDUST_WINDOWS_BRAND.homeDirName),
  );
}

export function resolveDesktopStateDir(input: {
  readonly baseDir: string;
  readonly isDevelopment: boolean;
  readonly joinPath: JoinPath;
  readonly t3Home: Option.Option<string>;
}): string {
  const useDevSubdir =
    input.isDevelopment && Option.isNone(normalizeConfiguredBaseDir(input.t3Home));
  return input.joinPath(input.baseDir, useDevSubdir ? "dev" : "userdata");
}

export function resolveLegacyDesktopStateDir(input: {
  readonly homeDirectory: string;
  readonly isDevelopment: boolean;
  readonly joinPath: JoinPath;
  readonly t3Home: Option.Option<string>;
}): Option.Option<string> {
  if (Option.isSome(normalizeConfiguredBaseDir(input.t3Home))) return Option.none();
  const stateName = input.isDevelopment ? "dev" : "userdata";
  const source = input.joinPath(input.homeDirectory, ".t3", stateName);
  const destination = input.joinPath(resolveDesktopBaseDir(input), stateName);
  return sharesDesktopHostScope(destination, source) ? Option.some(source) : Option.none();
}
