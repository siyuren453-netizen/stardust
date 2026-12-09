import type { ProviderApprovalDecision, ProviderApprovalOption } from "@t3tools/contracts";

/**
 * Resolves the canonical v3 approval button order:
 * [拒绝 (decline), 本会话都允许 (acceptForSession), 运行这一次 (accept)].
 */
export function orderApprovalOptions(
  options: ReadonlyArray<ProviderApprovalOption>,
): ReadonlyArray<ProviderApprovalOption> {
  const rank = (decision: ProviderApprovalDecision): number => {
    if (decision === "decline") return 0;
    if (decision === "acceptForSession") return 1;
    if (decision === "accept") return 2;
    return 3;
  };
  return [...options].sort((a, b) => rank(a.decision) - rank(b.decision));
}
