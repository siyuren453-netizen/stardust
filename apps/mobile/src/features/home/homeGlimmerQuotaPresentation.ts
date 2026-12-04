import { formatProviderPlanName } from "@t3tools/shared/usageFormatCopy";

export interface ResolveAccountRowSubtitleInput {
  readonly title: string;
  readonly accountName?: string | null | undefined;
  readonly displayName?: string | null | undefined;
  readonly plan?: string | null | undefined;
  readonly email?: string | null | undefined;
  readonly statusText?: string | null | undefined;
  readonly redundantLabels?: ReadonlyArray<string | null | undefined> | undefined;
}

function normalizeLabel(value: string | null | undefined): string {
  return value?.trim().toLowerCase() ?? "";
}

function isEmailPrefixOf(candidate: string, email: string | null | undefined): boolean {
  const trimmedEmail = email?.trim().toLowerCase();
  if (!trimmedEmail) return false;
  const atIndex = trimmedEmail.indexOf("@");
  if (atIndex <= 0) return false;
  return candidate.trim().toLowerCase() === trimmedEmail.slice(0, atIndex);
}

export function suppressDuplicateSubtitle(
  title: string,
  subtitle: string | null | undefined,
  redundantLabels?: ReadonlyArray<string | null | undefined>,
): string | null {
  const trimmed = subtitle?.trim();
  if (!trimmed) return null;
  const normalized = trimmed.toLowerCase();
  if (normalized === normalizeLabel(title)) return null;
  if (redundantLabels?.some((label) => normalizeLabel(label) === normalized)) {
    return null;
  }
  return trimmed;
}

export function resolveAccountRowSubtitle(input: ResolveAccountRowSubtitleInput): string | null {
  const titleKey = normalizeLabel(input.title);
  const redundantKeys = new Set<string>(titleKey ? [titleKey] : []);
  for (const label of input.redundantLabels ?? []) {
    const key = normalizeLabel(label);
    if (key) redundantKeys.add(key);
  }

  const parts: string[] = [];
  const seen = new Set<string>(redundantKeys);
  const pushUnique = (raw: string | null | undefined): boolean => {
    const trimmed = raw?.trim();
    if (!trimmed) return false;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    parts.push(trimmed);
    return true;
  };

  const trimmedAccountName = input.accountName?.trim();
  const trimmedDisplayName = input.displayName?.trim();
  const primaryName =
    trimmedAccountName && !isEmailPrefixOf(trimmedAccountName, input.email)
      ? trimmedAccountName
      : trimmedDisplayName;
  if (primaryName && !isEmailPrefixOf(primaryName, input.email)) {
    pushUnique(primaryName);
  }

  pushUnique(formatProviderPlanName(input.plan));
  pushUnique(input.email);

  if (parts.length > 0) {
    return parts.join(" · ");
  }

  return suppressDuplicateSubtitle(input.title, input.statusText, input.redundantLabels);
}
