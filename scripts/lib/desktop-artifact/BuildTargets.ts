import * as Schema from "effect/Schema";
import { STARDUST_WINDOWS_BRAND } from "@t3tools/shared/stardustWindowsBrand";
import { type MacWebAuthnEntitlements } from "./MacSigning.ts";

export const DESKTOP_APP_ID = STARDUST_WINDOWS_BRAND.appId;

export const BuildPlatform = Schema.Literals(["mac", "linux", "win"]);

export const BuildArch = Schema.Literals(["arm64", "x64", "universal"]);

export interface StagePackageJson {
  readonly name: string;
  readonly version: string;
  readonly buildVersion: string;
  readonly t3codeCommitHash: string;
  readonly t3codeWebAuthn?: MacWebAuthnEntitlements;
  readonly private: true;
  readonly packageManager: string;
  readonly description: string;
  readonly license: string;
  readonly homepage: string;
  readonly author: string;
  readonly main: string;
  readonly build: Record<string, unknown>;
  readonly dependencies: Record<string, unknown>;
  readonly devDependencies: {
    readonly electron: string;
  };
}
