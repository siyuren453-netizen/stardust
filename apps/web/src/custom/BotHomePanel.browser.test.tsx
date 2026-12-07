import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { BotHomeSnapshot, BotItem } from "@t3tools/shared/custom/orca-bot-types";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../test/render";
import { BotHomePanel } from "./BotHomePanel";
import { botHomeClient } from "./botHomeClient";

vi.mock("./BotAutomations", () => ({ BotAutomations: () => null }));
vi.mock("./botHomeClient", () => ({
  botHomeClient: vi.fn(),
  useBotHomes: () => undefined,
  useBotAvatarUrl: () => undefined,
}));

it("links a worker approval to its full conversation and shows newly saved work items", async () => {
  const now = "2026-12-07T01:00:00.000Z";
  const assistant = {
    id: ThreadId.make("assistant"),
    environmentId: EnvironmentId.make("remote"),
    title: "Writer",
  } as EnvironmentThreadShell;
  const worker = {
    ...assistant,
    id: ThreadId.make("worker"),
    title: "Review worker",
    hasPendingApprovals: true,
  };
  const snapshot: BotHomeSnapshot = {
    id: "home",
    slug: "writer",
    threadId: assistant.id,
    name: assistant.title,
    avatar: "mascot:J1",
    templateId: null,
    createdAt: now,
    updatedAt: now,
    description: null,
    needsYouCount: 0,
    itemCounts: { needs_you: 0, in_progress: 0, waiting: 0, planned: 0, closed: 0 },
    homeDir: "/host/bots/writer",
    soul: "",
    memory: "",
    memoryTopics: [],
    skills: [],
    schedules: [],
    items: [],
  };
  const createItem: ReturnType<typeof botHomeClient>["createItem"] = async (_id, input) => {
    const item: BotItem = {
      id: "work",
      title: input.title,
      status: "planned",
      details: input.details ?? "",
      threadId: input.threadId ?? null,
      assignee: "owner",
      comments: [],
      createdAt: now,
      updatedAt: now,
    };
    return { ...snapshot, items: [item], itemCounts: { ...snapshot.itemCounts, planned: 1 } };
  };
  vi.mocked(botHomeClient).mockReturnValue({ createItem } as ReturnType<typeof botHomeClient>);
  await using screen = await render(
    <BotHomePanel
      data={snapshot}
      error={undefined}
      active={assistant}
      assistant={assistant}
      history={[assistant]}
      workers={[worker]}
      canOperate
      onClose={() => undefined}
    />,
  );
  await expect
    .element(screen.getByRole("link", { name: /Review worker/ }))
    .toHaveAttribute("href", "/remote/worker");
  await screen.getByRole("button", { name: "New work item" }).click();
  await screen.getByRole("textbox", { name: "Work item title" }).fill("Check the draft");
  await screen.getByRole("button", { name: "Save" }).click();
  await expect.element(screen.getByText("Check the draft")).toBeVisible();
});
