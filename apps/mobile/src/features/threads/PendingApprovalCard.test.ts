import type { ProviderApprovalOption } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { orderApprovalOptions } from "./pendingApprovalOrder";

describe("PendingApprovalCard option ordering", () => {
  it("always places decline first, acceptForSession middle, and accept (primary) last", () => {
    const input: ProviderApprovalOption[] = [
      { decision: "accept", label: "Approve run" },
      { decision: "acceptForSession", label: "Allow session" },
      { decision: "decline", label: "Decline" },
    ];
    expect(orderApprovalOptions(input).map((option) => option.decision)).toEqual([
      "decline",
      "acceptForSession",
      "accept",
    ]);
  });
});
