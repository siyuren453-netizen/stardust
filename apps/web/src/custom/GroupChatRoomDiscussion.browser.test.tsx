import { type EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ProjectId, ProviderInstanceId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";

import { render } from "../../test/render";

const fixtures = vi.hoisted(() => ({
  projects: [] as EnvironmentProject[],
  openTask: vi.fn(),
}));

vi.mock("../state/entities", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/entities")>()),
  useProjects: () => fixtures.projects,
}));

vi.mock("../state/environments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/environments")>()),
  useConnectedEnvironmentIds: () => fixtures.projects.map((project) => project.environmentId),
}));

vi.mock("../state/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/session")>()),
  readEnvironmentScope: () => true,
}));

vi.mock("../hooks/useHandleNewThread", () => ({
  useHandleNewThread: () => ({ handleNewThread: fixtures.openTask }),
}));

import { GroupChatRoomsPage } from "./GroupChatRoomsPage";
import { orchestratorRoomsText } from "./i18n/orchestratorRoomsText";
import { appendGroupRoomMessage, createGroupRoom, deleteGroupRoom } from "./orchestratorRooms";

it("inserts a mention from the member strip and opens a task draft from completed discussion replies", async () => {
  const environmentId = EnvironmentId.make("local");
  const projectId = ProjectId.make("release");
  fixtures.projects = [{ environmentId, id: projectId, title: "Release" } as EnvironmentProject];
  fixtures.openTask.mockReset();
  const room = createGroupRoom({
    name: "Release review",
    projectKey: `${environmentId}:${projectId}`,
    mode: "parallel",
    participants: [
      {
        name: "Reviewer",
        handle: "reviewer",
        providerInstanceId: ProviderInstanceId.make("codex"),
        model: "gpt-6.2-sol",
        rolePrompt: "Review the release",
      },
    ],
  });
  expect(room).not.toBeNull();
  const roomId = room!.id;
  try {
    appendGroupRoomMessage(roomId, {
      role: "user",
      authorName: "You",
      text: "Review the release",
      round: 0,
      status: "done",
    });
    appendGroupRoomMessage(roomId, {
      role: "assistant",
      authorName: "Reviewer",
      text: "Rerun the installer checks.",
      round: 1,
      status: "done",
    });
    appendGroupRoomMessage(roomId, {
      role: "system",
      authorName: "System",
      text: "This discussion has ended.",
      round: 1,
      status: "done",
      discussionCompleted: true,
    });

    await using screen = await render(<GroupChatRoomsPage />);
    await screen.getByRole("button", { name: "Mention Reviewer" }).click();
    await expect
      .element(
        screen.getByRole("textbox", { name: orchestratorRoomsText("Room input placeholder") }),
      )
      .toHaveValue("@reviewer ");
    await screen.getByRole("button", { name: "Create task from conclusion" }).click();
    expect(fixtures.openTask).toHaveBeenCalledWith(
      { environmentId, projectId },
      {
        forceNew: true,
        prompt: expect.stringMatching(/Review the release[\s\S]+Rerun the installer checks\./),
      },
    );
  } finally {
    deleteGroupRoom(roomId);
  }
});
