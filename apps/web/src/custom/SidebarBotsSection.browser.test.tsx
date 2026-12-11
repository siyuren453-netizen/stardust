import { EnvironmentId, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../test/render";
import { SidebarBotsSection } from "./SidebarBotsSection";
import { createAssistantPreset } from "./assistantHub.logic";
import { useVisibleThreadShells } from "../state/entities";
import { useEnvironmentScope } from "../state/session";
import { useEnvironments, type EnvironmentPresentation } from "../state/environments";

const deleteConversationMock = vi.fn();
const deleteBotMock = vi.fn();

vi.mock("../state/entities", () => ({ useVisibleThreadShells: vi.fn() }));
vi.mock("../state/session", () => ({ useEnvironmentScope: vi.fn(() => false) }));
vi.mock("../state/environments", () => ({
  useEnvironment: () => null,
  useEnvironments: vi.fn(() => ({ environments: [] })),
}));
vi.mock("../components/ThreadRouteView", () => ({ useOpenThreadFamily: () => undefined }));
vi.mock("./botHomeClient", () => ({
  useBotAvatarUrl: () => undefined,
  useBotHomes: () => undefined,
  useBotRuns: () => undefined,
}));
vi.mock("./orchestratorRooms", () => ({ useGroupChatRoomsState: () => ({ rooms: [] }) }));
vi.mock("./botConversations", () => ({
  botThreadParams: (thread: EnvironmentThreadShell) => ({
    environmentId: thread.environmentId,
    threadId: thread.id,
  }),
  useNewBotConversation: () => ({ creating: false, openNew: () => undefined }),
  useDeleteBotConversation: () => ({
    deletingId: null,
    deleteConversation: deleteConversationMock,
  }),
  useDeleteBot: () => ({
    deletingId: null,
    deleteBot: deleteBotMock,
  }),
}));

const local = EnvironmentId.make("local");
const projectId = ProjectId.make("project");
function thread(id: string, date: string, properties: Partial<EnvironmentThreadShell> = {}) {
  const threadId = ThreadId.make(id);
  return {
    environmentId: local,
    projectId,
    id: threadId,
    title: id,
    createdAt: date,
    updatedAt: date,
    modelSelection: { instanceId: ProviderInstanceId.make("test"), model: "test" },
    lineage: { parentThreadId: null, rootThreadId: threadId, relationshipToParent: null },
    delegatedFrom: null,
    latestUserMessageAt: null,
    lastVisitedAt: null,
    deletedAt: null,
    archivedAt: null,
    ...properties,
  } as EnvironmentThreadShell;
}

it("opens a Bot's latest full conversation in one click and exposes earlier discussions and workers", async () => {
  deleteConversationMock.mockReset();
  deleteBotMock.mockReset();
  vi.mocked(useEnvironmentScope).mockReturnValue(false);
  const bot = thread("Writer", "2026-12-01T10:00:00.000Z", {
    assistantProfile: createAssistantPreset("writing", "en").profile,
  });
  const recent = thread("newest", "2026-12-02T10:00:00.000Z", { assistantConversationOf: bot.id });
  const worker = thread("worker", "2026-12-03T10:00:00.000Z", {
    delegatedFrom: { environmentId: local, threadId: recent.id, title: recent.title },
  });
  vi.mocked(useVisibleThreadShells).mockReturnValue([bot, recent, worker]);
  await using screen = await render(<SidebarBotsSection environmentId={local} />);
  const mainRow = screen.getByRole("link", { name: "Writer", exact: true });
  await expect.element(mainRow).toHaveAttribute("href", "/local/newest");
  await screen.getByRole("button", { name: "Conversations for Writer" }).click();
  await expect
    .element(screen.getByRole("link", { name: "worker" }))
    .toHaveAttribute("href", "/local/worker");
  await expect
    .element(screen.getByRole("link", { name: "Writer", exact: true }).nth(1))
    .toHaveAttribute("href", "/local/Writer");
  await mainRow.nth(0).click();
  expect(screen.router?.state.location.pathname).toBe("/local/newest");
});

it("deletes a Bot's child conversation or the Bot itself from the sidebar when permitted", async () => {
  deleteConversationMock.mockReset();
  deleteBotMock.mockReset();
  vi.mocked(useEnvironmentScope).mockReturnValue(true);
  const bot = thread("Writer", "2026-12-01T10:00:00.000Z", {
    assistantProfile: createAssistantPreset("writing", "en").profile,
  });
  const recent = thread("newest", "2026-12-02T10:00:00.000Z", { assistantConversationOf: bot.id });
  vi.mocked(useVisibleThreadShells).mockReturnValue([bot, recent]);
  await using screen = await render(<SidebarBotsSection environmentId={local} />);
  await screen.getByRole("button", { name: "Conversations for Writer" }).click();

  await screen.getByRole("button", { name: "Delete conversation · newest" }).click();
  expect(deleteConversationMock).toHaveBeenCalledTimes(1);
  expect(deleteConversationMock.mock.calls[0]?.[0]?.id).toBe(recent.id);
  expect(screen.getByRole("button", { name: "Delete conversation · Writer" }).query()).toBeNull();

  await screen.getByRole("button", { name: "More actions · Writer" }).click();
  await screen.getByRole("menuitem", { name: "Delete assistant" }).click();
  expect(deleteBotMock).toHaveBeenCalledTimes(1);
  expect(deleteBotMock.mock.calls[0]?.[0]?.id).toBe(bot.id);
});

it("shows the owning computer and opens the matching conversation for same-named assistants", async () => {
  const remote = EnvironmentId.make("remote");
  const profile = createAssistantPreset("butler", "en").profile;
  const date = "2026-12-01T10:00:00.000Z";
  vi.mocked(useVisibleThreadShells).mockReturnValue([
    thread("Butler", date, { assistantProfile: profile }),
    thread("Butler", date, { assistantProfile: profile, environmentId: remote }),
  ]);
  vi.mocked(useEnvironmentScope).mockReturnValue(false);
  vi.mocked(useEnvironments).mockReturnValue({
    environments: [
      {
        environmentId: local,
        label: "Local",
        serverConfig: { environment: { label: "Mac mini" } },
      } as EnvironmentPresentation,
      { environmentId: remote, label: "DESKTOP-GKL51MT" } as EnvironmentPresentation,
    ],
    isReady: true,
    networkStatus: "online",
    presentationById: new Map(),
  });
  try {
    await using screen = await render(<SidebarBotsSection environmentId={local} />);
    await expect
      .element(screen.getByRole("link", { name: "Butler Mac mini" }))
      .toHaveAttribute("href", "/local/Butler");
    await expect
      .element(screen.getByRole("link", { name: "Butler DESKTOP-GKL51MT" }))
      .toHaveAttribute("href", "/remote/Butler");
  } finally {
    vi.mocked(useEnvironments).mockReset();
  }
});
