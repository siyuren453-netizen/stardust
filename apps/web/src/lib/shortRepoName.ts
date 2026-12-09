import { stardustDisplayText } from "@t3tools/shared/stardustDisplayText";

/**
 * Strip owner/org prefixes (e.g. `siyuren453-netizen/stardust` -> `stardust`) and path prefixes
 * so project headers and chips consistently show only the short repository/folder name.
 */
export function formatShortRepoName(
  title: string | null | undefined,
  workspaceRoot?: string | null,
): string {
  const raw = (title ?? "").trim();
  const baseFromPath = (value: string) => {
    const cleaned = value.replace(/[\\/]+$/, "");
    const parts = cleaned.split(/[\\/]/).filter(Boolean);
    return parts.at(-1) ?? cleaned;
  };
  if (raw.length > 0) {
    const normalized = raw.includes("/") || raw.includes("\\") ? baseFromPath(raw) : raw;
    // Also strip truncated `owner…repo` or `owner/repo` forms if already ellipsized.
    const afterEllipsis = normalized.includes("…")
      ? (normalized
          .split("…")
          .at(-1)
          ?.replace(/^[\\/]+/, "") ?? normalized)
      : normalized;
    const result = afterEllipsis.trim() || normalized;
    return stardustDisplayText(result);
  }
  if (workspaceRoot && workspaceRoot.trim().length > 0) {
    return stardustDisplayText(baseFromPath(workspaceRoot.trim()));
  }
  return "";
}
