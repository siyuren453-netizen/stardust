import { readUiLocale, uiText } from "~/i18n";
import type {
  ServerProvider,
  ServerProviderVersionAdvisory,
  ServerProviderCompatibilityAdvisory,
} from "@t3tools/contracts";
import { msg } from "gt-react";

import { m, type MessageResolver } from "../../i18n/messages";
import { quotaPlanLabel } from "../usage/usageQuotaPresentation";

export const PROVIDER_STATUS_STYLES = {
  disabled: {
    dot: "bg-muted-foreground/50",
  },
  error: {
    dot: "bg-destructive",
  },
  neutral: {
    dot: "bg-muted-foreground",
  },
  ready: {
    dot: "bg-success",
  },
  warning: {
    dot: "bg-warning",
  },
} as const;

export type ProviderStatusKey = keyof typeof PROVIDER_STATUS_STYLES;

/** The server names a custom endpoint in English; localize known subscription labels via active catalog. */
export function providerAuthLabel(
  auth: Pick<ServerProvider["auth"], "label" | "type">,
  resolve: MessageResolver = m,
): string | undefined {
  if (auth.type === "customEndpoint") return resolve(msg("Custom API endpoint"));
  const raw = auth.label ?? auth.type;
  if (!raw) return raw;
  const fallbackLocale =
    resolve(msg("Authenticated")) === uiText("Authenticated", undefined, "zh-CN")
      ? "zh-CN"
      : readUiLocale();
  return quotaPlanLabel(raw, (source) => {
    const resolved = resolve(source);
    return resolved !== source ? resolved : uiText(source, undefined, fallbackLocale);
  });
}

// Antigravity's local health check verifies installation, not Google sign-in.
// API-key and Agent Platform warnings still need attention.
function isAntigravitySignInUnchecked(provider: ServerProvider): boolean {
  return (
    provider.driver === "antigravity" &&
    provider.installed &&
    provider.status === "warning" &&
    provider.auth.status === "unknown" &&
    (provider.auth.type === undefined ||
      provider.auth.type === "oauth-personal" ||
      provider.auth.type === "oauth-business")
  );
}

export function getProviderStatusKey(provider: ServerProvider | undefined): ProviderStatusKey {
  if (provider && !provider.enabled) return "disabled";
  if (provider && isAntigravitySignInUnchecked(provider)) return "neutral";
  return provider?.status ?? "warning";
}

export function isProviderSignInExpired(
  provider: Pick<ServerProvider, "auth" | "message"> | undefined,
): boolean {
  if (provider?.auth.status !== "unauthenticated") return false;
  return Boolean(
    provider.auth.email?.trim() ||
    /\b(?:expired|revoked|invalidated)\b/i.test(provider.message ?? ""),
  );
}

const KNOWN_PROVIDER_AUTH_MESSAGES: ReadonlyArray<{
  readonly pattern: RegExp;
  readonly source: string;
  readonly message: string;
}> = [
  {
    pattern:
      /^Codex sign-in has expired or been revoked\. Sign in again to continue using this account\.$/i,
    source:
      "Codex sign-in has expired or been revoked. Sign in again to continue using this account.",
    message: msg(
      "Codex sign-in has expired or been revoked. Sign in again to continue using this account.",
    ),
  },
  {
    pattern: /^Your ChatGPT connection expired(?: or was disconnected)?\. Sign in again\.$/i,
    source: "Your ChatGPT connection expired or was disconnected. Sign in again.",
    message: msg("Your ChatGPT connection expired or was disconnected. Sign in again."),
  },
  {
    pattern: /^Google sign-in expired\. Start sign-in again\.$/i,
    source: "Google sign-in expired. Start sign-in again.",
    message: msg("Google sign-in expired. Start sign-in again."),
  },
  {
    pattern: /^This sign-in code expired\. Start again\.$/i,
    source: "This sign-in code expired. Start again.",
    message: msg("This sign-in code expired. Start again."),
  },
  {
    pattern: /^Sign in with ChatGPT to use (?:managed )?Codex\.$/i,
    source: "Sign in with ChatGPT to use Codex.",
    message: msg("Sign in with ChatGPT to use Codex."),
  },
  {
    pattern: /^Sign in with Google to use Antigravity\.$/i,
    source: "Sign in with Google to use Antigravity.",
    message: msg("Sign in with Google to use Antigravity."),
  },
];

const GENERIC_SIGN_IN_EXPIRED_SOURCE =
  "Sign-in has expired or been revoked. Sign in again to continue using this account.";
const GENERIC_SIGN_IN_EXPIRED_MESSAGE = msg(
  "Sign-in has expired or been revoked. Sign in again to continue using this account.",
);

const SIGN_IN_EXPIRED_MESSAGE_PATTERN =
  /\b(?:sign-?in|session|token|connection|auth(?:entication)?|account)\b.*\b(?:expired|revoked|invalidated)\b|\b(?:expired|revoked|invalidated)\b.*\b(?:sign in again|re-?authenticate|account)\b/i;

/**
 * Localizes server-authored provider authentication failure notices for non-English UIs
 * while preserving the exact English server copy in English locales.
 */
export function localizeProviderAuthMessage(
  message: string | null | undefined,
  options?: {
    readonly signInExpired?: boolean | undefined;
    readonly resolve?: MessageResolver | undefined;
  },
): string | null {
  const trimmed = message?.trim();
  if (!trimmed) return null;
  const resolve = options?.resolve ?? m;
  for (const entry of KNOWN_PROVIDER_AUTH_MESSAGES) {
    if (entry.pattern.test(trimmed)) {
      const translated = resolve(entry.message);
      return translated !== entry.source ? translated : trimmed;
    }
  }
  if (options?.signInExpired || SIGN_IN_EXPIRED_MESSAGE_PATTERN.test(trimmed)) {
    const translated = resolve(GENERIC_SIGN_IN_EXPIRED_MESSAGE);
    return translated !== GENERIC_SIGN_IN_EXPIRED_SOURCE ? translated : trimmed;
  }
  return trimmed;
}

export function getProviderSummary(
  provider: ServerProvider | undefined,
  resolve: MessageResolver = m,
) {
  if (!provider) {
    return {
      headline: resolve(msg("Checking provider status")),
      detail: resolve(
        msg("Waiting for the server to report installation and authentication details."),
      ),
    };
  }
  if (!provider.enabled || provider.status === "disabled") {
    return {
      headline: resolve(msg("Disabled", { $context: "provider status" })),
      detail:
        provider.message ??
        resolve(msg("This provider is installed but disabled for new sessions in Stardust.")),
    };
  }
  if (!provider.installed) {
    return {
      headline: resolve(msg("Not found", { $context: "provider status, CLI is missing" })),
      detail: provider.message ?? resolve(msg("CLI not detected on PATH.")),
    };
  }
  if (provider.auth.status === "unauthenticated") {
    const authLabel = providerAuthLabel(provider.auth, resolve);
    if (isProviderSignInExpired(provider)) {
      return {
        headline: authLabel
          ? resolve(msg("Sign-in expired · {method}", { method: authLabel }))
          : resolve(msg("Sign-in expired")),
        detail: localizeProviderAuthMessage(provider.message, {
          signInExpired: true,
          resolve,
        }),
      };
    }
    return {
      headline: authLabel
        ? resolve(msg("Not authenticated · {method}", { method: authLabel }))
        : resolve(msg("Not authenticated")),
      detail: localizeProviderAuthMessage(provider.message, { resolve }),
    };
  }
  if (isAntigravitySignInUnchecked(provider)) {
    return {
      headline: resolve(msg("Installed · Sign-in not checked")),
      detail: provider.message ?? null,
    };
  }
  if (provider.status === "warning") {
    return {
      headline: resolve(msg("Needs attention")),
      detail:
        provider.message ??
        resolve(msg("The provider is installed, but the server could not fully verify it.")),
    };
  }
  if (provider.status === "error") {
    return {
      headline: resolve(msg("Unavailable", { $context: "provider status" })),
      detail: provider.message ?? resolve(msg("The provider failed its startup checks.")),
    };
  }
  if (provider.auth.status === "authenticated") {
    const authLabel = providerAuthLabel(provider.auth, resolve);
    return {
      headline: authLabel
        ? resolve(msg("Authenticated · {method}", { method: authLabel }))
        : resolve(msg("Authenticated")),
      detail: provider.message ?? null,
    };
  }
  return {
    headline: resolve(msg("Available", { $context: "provider status" })),
    detail: provider.message ?? null,
  };
}

export function getProviderVersionLabel(version: string | null | undefined) {
  if (!version) return null;
  const antigravity = /^agy_acp_server_(\d{4})(\d{2})(\d{2})_\d+(?:_(\w+))?$/.exec(version);
  if (antigravity) {
    const [, year, month, day, candidate] = antigravity;
    return `${year}-${month}-${day}${candidate ? ` ${candidate}` : ""}`;
  }
  return /^\d/.test(version) ? `v${version}` : version;
}

const COMPATIBILITY_TITLES = {
  get graceful() {
    return uiText("Limited support");
  },
  get unsupported() {
    return uiText("Unsupported version");
  },
  get broken() {
    return uiText("Known broken version");
  },
} as const;

export function getProviderVersionAdvisoryPresentation(
  advisory: ServerProviderVersionAdvisory | undefined,
  compatibility?: ServerProviderCompatibilityAdvisory | undefined,
  showCompatibility = true,
  resolve: MessageResolver = m,
): {
  readonly title: string;
  readonly detail: string;
  readonly updateCommand: string | null;
  readonly emphasis: "normal" | "strong";
  readonly targetVersion: string | null;
} | null {
  const latestIsIncompatible =
    compatibility?.latestVersionStatus === "broken" ||
    compatibility?.latestVersionStatus === "unsupported";
  if (
    showCompatibility &&
    compatibility &&
    (compatibility.status === "graceful" ||
      compatibility.status === "unsupported" ||
      compatibility.status === "broken")
  ) {
    const targetVersion = compatibility.recommendedVersion;
    const recommendation = getProviderVersionLabel(targetVersion) ?? compatibility.recommendedRange;
    // Latest package versions cannot be updated into recommendations requiring another package.
    const isAlreadyLatest = advisory?.status === "current";
    return {
      title: resolve(COMPATIBILITY_TITLES[compatibility.status]),
      detail:
        compatibility.message ??
        (recommendation
          ? resolve(msg("Use {version} for full support.", { version: recommendation }))
          : resolve(msg("Update for full support."))),
      updateCommand:
        targetVersion || latestIsIncompatible || isAlreadyLatest
          ? null
          : (advisory?.updateCommand ?? null),
      emphasis: compatibility.status === "graceful" ? "normal" : "strong",
      targetVersion,
    };
  }
  if (
    !advisory ||
    advisory.status === "current" ||
    advisory.status === "unknown" ||
    latestIsIncompatible
  ) {
    return null;
  }

  const label = uiText("Update available");
  const version = advisory.latestVersion;
  const versionLabel = getProviderVersionLabel(version);

  return {
    title: label,
    detail: versionLabel
      ? uiText("Version {version} available. Select to update.", { version: versionLabel })
      : advisory.message
        ? uiText(advisory.message)
        : uiText("Update available. Select to update."),
    updateCommand: advisory.updateCommand,
    emphasis: "normal" as const,
    targetVersion: null,
  };
}
