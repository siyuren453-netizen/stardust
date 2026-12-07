import { EnvironmentId, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../test/render";
import { SidebarBotsSection } from "./SidebarBotsSection";
import { createAssistantPreset } from "./assistantHub.logic";
import { useVisibleThreadShells } from "../state/entities";

vi.mock("../state/entities", () => ({ useVisibleThreadShells: vi.fn() }));
vi.mock("../state/session", () => ({ useEnvironmentScope: () => false }));
vi.mock("../state/environments", () => ({ useEnvironment: () => null }));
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
