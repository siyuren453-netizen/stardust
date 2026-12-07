import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { render } from "../../test/render";
import { BotGroupApprovalDock } from "./BotGroupApprovalDock";
import type { GroupRoomMessagePendingRequests } from "./groupRoomRunTypes";
import type { GroupChatRoom } from "./orchestratorRooms";

it("switches between members with pending requests and hides after the requests clear", async () => {
  const environmentId = EnvironmentId.make("group-environment");
  const alpha = "thread-alpha";
  const beta = "thread-beta";
  const room: GroupChatRoom = {
    id: "group",
    name: "Group",
    projectKey: "",
    mode: "parallel",
    executionMode: "readonly",
    maxRounds: 1,
    participants: [],
    messages: [alpha, beta].map((id) => ({
      id,
      role: "assistant",
      authorName: id === alpha ? "Alpha" : "Beta",
      text: "",
      round: 1,
      createdAt: "",
      updatedAt: "",
      status: "streaming",
    })),
    createdAt: "",
    updatedAt: "",
  };
  const live: Record<string, GroupRoomMessagePendingRequests> = {
    [alpha]: {
      threadRef: scopeThreadRef(environmentId, ThreadId.make(alpha)),
      approvals: [
        {
          requestId: RuntimeRequestId.make("approval"),
          requestKind: "command",
          detail: "Run the verification command",
          createdAt: "",
          responseCapability: "live",
        },
      ],
      userInputs: [],
    },
    [beta]: {
      threadRef: scopeThreadRef(environmentId, ThreadId.make(beta)),
      approvals: [],
      userInputs: [
        {
          requestId: RuntimeRequestId.make("question"),
          createdAt: "",
          questions: [
            {
              id: "choice",
              header: "Choice",
              question: "Which option?",
              options: [{ label: "First", description: "First choice" }],
              multiSelect: false,
            },
          ],
          responseCapability: "live",
          dismissible: false,
        },
      ],
    },
  };

  await using screen = await render(
    <BotGroupApprovalDock room={room} threadShellByKey={new Map()} live={live} />,
  );
  await expect.element(screen.getByText("Run the verification command")).toBeVisible();
  await screen.getByRole("combobox", { name: "Select member" }).click();
  await screen.getByRole("option", { name: "Beta" }).click();
  await expect.element(screen.getByText("Which option?")).toBeVisible();
  await screen.rerender(
    <BotGroupApprovalDock room={room} threadShellByKey={new Map()} live={{}} />,
  );
  await expect
    .element(screen.getByRole("region", { name: "Group requests" }))
    .not.toBeInTheDocument();
});
