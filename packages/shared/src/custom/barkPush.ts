import type { NotificationEvents } from "@t3tools/contracts/settings";

export interface BarkPushTarget {
  readonly id: string;
  readonly label: string;
  readonly serverUrl: string;
  readonly maskedUrl: string;
  readonly enabled: boolean;
}

export interface BarkPushTargetInput {
  readonly id?: string | undefined;
  readonly label?: string | undefined;
  readonly serverUrl: string;
  readonly enabled?: boolean | undefined;
}

export interface BarkPushDeliveryLogEntry {
  readonly id: string;
  readonly at: string;
  readonly title: string;
  readonly targetId: string;
  readonly targetLabel: string;
  readonly maskedUrl: string;
  readonly ok: boolean;
  readonly statusCode: number | null;
  readonly error?: string | undefined;
}

export interface BarkPushTargetDeliveryResult {
  readonly targetId: string;
  readonly targetLabel: string;
  readonly maskedUrl: string;
  readonly ok: boolean;
  readonly statusCode: number | null;
  readonly error?: string | undefined;
}

export interface BarkPushConfig {
  readonly notificationEvents?: NotificationEvents | undefined;
  readonly enabled: boolean;
  readonly configured: boolean;
  readonly serverUrl: string;
  readonly maskedUrl: string;
  readonly targets?: ReadonlyArray<BarkPushTarget> | undefined;
  readonly recentDeliveries?: ReadonlyArray<BarkPushDeliveryLogEntry> | undefined;
  readonly updatedAt?: string | undefined;
}

export type BarkUrlValidationResult =
  | { readonly ok: true; readonly normalizedUrl: string; readonly isEmpty: boolean }
  | { readonly ok: false; readonly error: string };

export interface BarkPushTestResult {
  readonly ok: boolean;
  readonly statusCode: number | null;
  readonly error?: string | undefined;
  readonly deliveries?: ReadonlyArray<BarkPushTargetDeliveryResult> | undefined;
}

export function normalizeAndValidateBarkUrl(input: string): BarkUrlValidationResult {
  const trimmed = input.trim();
  if (trimmed.length === 0) {
    return { ok: true, normalizedUrl: "", isEmpty: true };
  }

  if (/\s/u.test(trimmed)) {
    return { ok: false, error: "Bark push URL cannot contain spaces." };
  }

  const withoutTrailingSlash = trimmed.replace(/\/+$/u, "");
  let parsed: URL;
  try {
    parsed = new URL(withoutTrailingSlash);
  } catch {
    return {
      ok: false,
      error: "Invalid Bark push URL. Paste a full http(s) link.",
    };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, error: "Bark push URL must use http or https." };
  }

  if (parsed.username.length > 0 || parsed.password.length > 0) {
    return { ok: false, error: "Bark push URL cannot contain embedded credentials." };
  }

  if (!parsed.hostname) {
    return { ok: false, error: "Bark push URL is missing a hostname." };
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/u, "");
  if (normalizedPath.length === 0) {
    return {
      ok: false,
      error:
        "Bark push URL must include your device key (for example, https://api.day.app/your-key).",
    };
  }

  const normalizedUrl = parsed.toString().replace(/\/+$/u, "");
  return { ok: true, normalizedUrl, isEmpty: false };
}

export function maskBarkServerUrl(url: string): string {
  const validation = normalizeAndValidateBarkUrl(url);
  if (!validation.ok || validation.isEmpty) return "";
  const parsed = new URL(validation.normalizedUrl);
  const segments = parsed.pathname.split("/").filter(Boolean);
  const masked = segments.map((segment) =>
    segment.length > 6 ? segment.slice(0, 3) + "****" + segment.slice(-3) : "****",
  );
  return parsed.origin + "/" + masked.join("/");
}

export interface BarkPushStoreState {
  readonly loading: boolean;
  readonly loaded: boolean;
  readonly loadError: string | null;
  readonly config: BarkPushConfig;
}
