import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import type { BotItem } from "@t3tools/shared/custom/orca-bot-types";
import { expect, it } from "vite-plus/test";
import { groupPendingRequests } from "./BotGroupApprovalDock";
import { aggregateGroupBotItems } from "./botGroupItems";
import type { GroupRoomMessagePendingRequests } from "./groupRoomRunTypes";
import type { GroupRoomParticipant } from "./orchestratorRooms";

it("makes simultaneous approvals and questions selectable and drops cleared threads", () => {
  const environment = EnvironmentId.make("group-host");
  const alpha = scopeThreadRef(environment, ThreadId.make("alpha"));
  const beta = scopeThreadRef(environment, ThreadId.make("beta"));
  const approval: GroupRoomMessagePendingRequests = {
    threadRef: alpha,
    approvals: [
      {
        requestId: RuntimeRequestId.make("approval"),
        requestKind: "command",
        createdAt: "",
        responseCapability: "live",
      },
    ],
    userInputs: [],
  };
  const question: GroupRoomMessagePendingRequests = {
    threadRef: beta,
    approvals: [],
    userInputs: [
      {
        requestId: RuntimeRequestId.make("question"),
        createdAt: "",
        questions: [],
        responseCapability: "live",
        dismissible: false,
      },
    ],
  };
  expect([...groupPendingRequests([approval, question, approval]).values()]).toEqual([
    approval,
    question,
  ]);
  expect([...groupPendingRequests([{ ...approval, approvals: [] }, question]).keys()]).toEqual([
    scopedThreadKey(beta),
  ]);
});

it("groups Bot Home items by status and filters by the currently assigned group member", () => {
  const members: readonly GroupRoomParticipant[] = ["alpha", "beta"].map((id) => ({
    id,
    name: id,
    handle: id,
    botId: id,
    providerInstanceId: "provider",
    model: "model",
    rolePrompt: "",
  }));
  const item = (status: BotItem["status"], assignee: string, updatedAt: string): BotItem => ({
    id: "same-id",
    status,
    title: status,
    details: "",
    threadId: null,
    assignee,
    comments: [],
    createdAt: "",
    updatedAt,
  });
  const homes = [
    {
      id: "alpha",
      items: [
        item("needs_you", "beta", "2026-01-01"),
        ...(["closed", "open", "done", "dismissed"] as const).map((status) =>
          item(status, "owner", "2026-01-02"),
        ),
      ],
    },
    { id: "beta", items: [item("needs_you", "owner", "2026-01-03")] },
  ];
  const filtered = aggregateGroupBotItems(homes, members, "beta", true);
  expect(filtered[0]?.rows.map(({ botId, member }) => [botId, member.id])).toEqual([
    ["beta", "beta"],
    ["alpha", "beta"],
  ]);
  expect(filtered.slice(1).flatMap(({ rows }) => rows)).toEqual([]);
  const visible = aggregateGroupBotItems(homes, members, "alpha", false);
  expect(visible.flatMap((group) => group.rows.map((row) => row.item.status))).toEqual(
    expect.arrayContaining(["closed", "open", "done", "dismissed"]),
  );
});
