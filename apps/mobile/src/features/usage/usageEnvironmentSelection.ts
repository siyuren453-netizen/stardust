import { USAGE_CONTRACT_VERSION, type EnvironmentId } from "@t3tools/contracts";
import { isCompatibleUsageContractVersion } from "@t3tools/shared/usageMerge";

import type { EnvironmentUsageStatus } from "../../state/usage";

/** Null follows all environments, including ones connected after the menu opened. */
export function toggleUsageEnvironment(
  selected: ReadonlySet<EnvironmentId> | null,
  environments: readonly { readonly environmentId: EnvironmentId }[],
  toggledId: EnvironmentId,
): ReadonlySet<EnvironmentId> | null {
  const ids = environments.map(({ environmentId }) => environmentId);
  const next = new Set(ids.filter((id) => selected === null || selected.has(id)));
  if (ids.includes(toggledId)) {
    if (next.has(toggledId)) next.delete(toggledId);
    else next.add(toggledId);
  }
  return ids.every((id) => next.has(id)) ? null : next;
}

type Report = Pick<
  EnvironmentUsageStatus,
  "isConnected" | "isPending" | "canReadDiagnostics" | "error"
> & {
  readonly summary: { readonly contractVersion: number } | null;
};

export function hasUsageTotals(report: Report) {
  return (
    report.summary !== null &&
    isCompatibleUsageContractVersion(report.summary.contractVersion, USAGE_CONTRACT_VERSION)
  );
}

export function usageReportState<T extends Report>(reports: readonly T[]) {
  const hasTotals = reports.some(hasUsageTotals);
  const canRefresh = (report: Report) => report.isConnected && report.canReadDiagnostics;
  return {
    hasTotals,
    loading:
      !hasTotals &&
      reports.some(
        (report) => !report.summary && (report.isPending || report.isConnected) && !report.error,
      ),
    issues: reports.filter(
      (report) =>
        report.error ||
        (!report.isConnected && !report.isPending) ||
        (report.summary && !hasUsageTotals(report)),
    ),
    canRefresh: reports.some(canRefresh),
    canRetry: reports.some((report) => report.error && canRefresh(report)),
  };
}
