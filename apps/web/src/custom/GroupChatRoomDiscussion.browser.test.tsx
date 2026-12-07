import { type EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ProjectId, ProviderInstanceId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../test/render";

const fixtures = vi.hoisted(() => ({
  projects: [] as EnvironmentProject[],
  openTask: vi.fn(),
  runAtomCommand: vi.fn((..._args: unknown[]) =>
    Promise.resolve({ _tag: "Success" as const, value: undefined }),
  ),
}));

vi.mock("@t3tools/client-runtime/state/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@t3tools/client-runtime/state/runtime")>()),
  runAtomCommand: (...args: unknown[]) => fixtures.runAtomCommand(...args),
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
import { GroupRoomsSidebarList } from "./GroupRoomsSidebarList";
import { orchestratorRoomsText } from "./i18n/orchestratorRoomsText";
import {
  __resetOrchestratorRoomsForTests,
  appendGroupRoomMessage,
  bindGroupRoomParticipantThread,
  createGroupRoom,
  deleteGroupRoom,
  getGroupRoomsSnapshot,
  setActiveGroupRoom,
} from "./orchestratorRooms";

it("inserts a mention from the member strip, shows @handle, and opens a task draft from completed discussion replies", async () => {
  __resetOrchestratorRoomsForTests();
  const environmentId = EnvironmentId.make("local");
  const projectId = ProjectId.make("release");
  fixtures.projects = [{ environmentId, id: projectId, title: "Release" } as EnvironmentProject];
  fixtures.openTask.mockReset();
  fixtures.runAtomCommand.mockClear();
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
    const mentionBtn = screen.getByRole("button", { name: "Mention Reviewer" });
    await expect.element(screen.getByText("@reviewer", { exact: true })).toBeVisible();
    await mentionBtn.click();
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

it("keeps underlying threads intact by default when deleting a room and links sidebar creation to the main members panel", async () => {
  __resetOrchestratorRoomsForTests();
  const environmentId = EnvironmentId.make("local");
  const projectId = ProjectId.make("release");
  fixtures.projects = [{ environmentId, id: projectId, title: "Release" } as EnvironmentProject];
  fixtures.runAtomCommand.mockClear();

  const room = createGroupRoom({
    name: "Safe delete room",
    projectKey: `${environmentId}:${projectId}`,
    participants: [
      {
        name: "Architect",
        handle: "architect",
        providerInstanceId: ProviderInstanceId.make("claude"),
        model: "claude-opus-4-6",
        rolePrompt: "Architecture",
      },
    ],
  })!;
  bindGroupRoomParticipantThread(room.id, room.participants[0]!.id, {
    environmentId,
    threadId: "thread-keep-me",
  });

  try {
    await using screen = await render(
      <div className="flex h-screen">
        <GroupRoomsSidebarList />
        <GroupChatRoomsPage />
      </div>,
    );

    // Clicking Delete room in sidebar opens portaled confirm dialog with underlying-thread checkbox unchecked by default.
    await screen.getByRole("button", { name: "Delete room" }).click();
    const checkbox = page.getByRole("checkbox");
    await expect.element(checkbox).not.toBeChecked();
    await page.getByRole("button", { name: "Confirm delete" }).click();

    expect(getGroupRoomsSnapshot().rooms).toHaveLength(0);
    // Underlying thread delete command must NOT have been dispatched.
    expect(fixtures.runAtomCommand).not.toHaveBeenCalled();

    // Clicking New group in sidebar creates a room and automatically opens the participants panel in main page.
    await screen.getByRole("button", { name: "New group" }).first().click();
    await expect.element(screen.getByRole("region", { name: "Members" })).toBeVisible();
  } finally {
    for (const r of getGroupRoomsSnapshot().rooms) {
      deleteGroupRoom(r.id);
    }
  }
});

it("supports @ autocomplete, per-room drafts, real summary card, folded [PASS], retry button, and attachment echo", async () => {
  __resetOrchestratorRoomsForTests();
  const environmentId = EnvironmentId.make("local");
  const projectId = ProjectId.make("release");
  fixtures.projects = [{ environmentId, id: projectId, title: "Release" } as EnvironmentProject];
  fixtures.openTask.mockReset();

  const roomA = createGroupRoom({
    name: "Room Alpha",
    projectKey: `${environmentId}:${projectId}`,
    participants: [
      {
        name: "Reviewer",
        handle: "reviewer",
        providerInstanceId: ProviderInstanceId.make("codex"),
        model: "gpt-6.2-sol",
        rolePrompt: "Review",
      },
    ],
  })!;
  const roomB = createGroupRoom({
    name: "Room Beta",
    projectKey: `${environmentId}:${projectId}`,
    participants: [
      {
        name: "Architect",
        handle: "architect",
        providerInstanceId: ProviderInstanceId.make("claude"),
        model: "claude-opus-4-6",
        rolePrompt: "Design",
      },
    ],
  })!;
  setActiveGroupRoom(roomA.id);

  appendGroupRoomMessage(roomA.id, {
    role: "user",
    authorName: "You",
    text: "Inspect screenshot",
    round: 0,
    status: "done",
    attachments: [
      {
        id: "att-1",
        name: "mockup.png",
        mimeType: "image/png",
        sizeBytes: 2048,
      },
    ],
  });
  appendGroupRoomMessage(roomA.id, {
    role: "assistant",
    participantId: roomA.participants[0]!.id,
    authorName: "Reviewer",
    handle: "reviewer",
    text: "[PASS]",
    round: 1,
    status: "done",
    isPass: true,
  });
  appendGroupRoomMessage(roomA.id, {
    role: "assistant",
    participantId: roomA.participants[0]!.id,
    authorName: "Reviewer",
    handle: "reviewer",
    text: "",
    round: 1,
    status: "error",
    error: "Temporary network error",
  });
  appendGroupRoomMessage(roomA.id, {
    role: "assistant",
    kind: "summary",
    participantId: roomA.participants[0]!.id,
    authorName: "Reviewer",
    handle: "reviewer",
    text: "## Consensus\n- Ship v2",
    round: 1,
    status: "done",
  });

  try {
    await using screen = await render(<GroupChatRoomsPage />);

    // Renders attachment metadata, collapsed [PASS] notice, Retry member button, and real Host minutes card.
    await expect.element(screen.getByText("mockup.png")).toBeVisible();
    await expect.element(screen.getByText(/No new points/)).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Retry member" })).toBeVisible();
    await expect.element(screen.getByText("Host minutes")).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Copy Markdown" })).toBeVisible();

    // Typing @ opens autocomplete listbox; ArrowDown + Enter selects @reviewer.
    const textbox = screen.getByRole("textbox", {
      name: orchestratorRoomsText("Room input placeholder"),
    });
    await userEvent.click(textbox);
    await userEvent.type(textbox, "@");
    await expect.element(screen.getByRole("listbox")).toBeVisible();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect.element(textbox).toHaveValue("@reviewer ");

    // Switching to roomB and back to roomA preserves unsent draft text.
    setActiveGroupRoom(roomB.id);
    await expect.element(textbox).toHaveValue("");
    await userEvent.type(textbox, "Beta draft");
    await expect.element(textbox).toHaveValue("Beta draft");

    setActiveGroupRoom(roomA.id);
    await expect.element(textbox).toHaveValue("@reviewer ");
  } finally {
    deleteGroupRoom(roomA.id);
    deleteGroupRoom(roomB.id);
  }
});

it("keeps the project name alongside Summarized in the rooms sidebar once a discussion completes", async () => {
  __resetOrchestratorRoomsForTests();
  const environmentId = EnvironmentId.make("local");
  const projectId = ProjectId.make("release");
  fixtures.projects = [{ environmentId, id: projectId, title: "Release" } as EnvironmentProject];

  const room = createGroupRoom({
    name: "Postmortem room",
    projectKey: `${environmentId}:${projectId}`,
    participants: [
      {
        name: "Reviewer",
        handle: "reviewer",
        providerInstanceId: ProviderInstanceId.make("codex"),
        model: "gpt-6.2-sol",
        rolePrompt: "Review",
      },
    ],
  })!;
  appendGroupRoomMessage(room.id, {
    role: "system",
    authorName: "System",
    text: "This discussion has ended.",
    round: 1,
    status: "done",
    discussionCompleted: true,
  });

  try {
    await using screen = await render(<GroupRoomsSidebarList />);
    const roomButton = screen.getByRole("button", { name: /Postmortem room/ });
    await expect.element(roomButton).toBeVisible();
    expect(roomButton.element().textContent).toMatch(/Release\s*·\s*(Summarized|已总结)/);
  } finally {
    deleteGroupRoom(room.id);
  }
});
