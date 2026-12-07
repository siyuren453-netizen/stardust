import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { BotHomeSnapshot, BotItem } from "@t3tools/shared/custom/orca-bot-types";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../test/render";
import { BotHomePanel } from "./BotHomePanel";
import { botHomeClient, useBotRuns } from "./botHomeClient";

vi.mock("./BotAutomations", () => ({ BotAutomations: () => null }));
vi.mock("./botHomeClient", () => ({
  botHomeClient: vi.fn(),
  useBotHomes: () => undefined,
  useBotAvatarUrl: () => undefined,
  useBotRuns: vi.fn(),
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
    itemCounts: {
      needs_you: 0,
      in_progress: 0,
      waiting: 0,
      planned: 0,
      closed: 0,
      open: 0,
      done: 0,
      dismissed: 0,
    },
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
      options: ["Approve draft", "Revise draft"],
      details: input.details ?? "",
      threadId: input.threadId ?? null,
      assignee: "owner",
      comments: [],
      createdAt: now,
      updatedAt: now,
    };
    return { ...snapshot, items: [item], itemCounts: { ...snapshot.itemCounts, planned: 1 } };
  };
  const updateItem: ReturnType<typeof botHomeClient>["updateItem"] = vi.fn(
    async (id, _itemId, patch) => {
      const home = await createItem(id, { title: "Check the draft" });
      return {
        ...home,
        items: home.items.map((item) => ({ ...item, status: patch.status ?? item.status })),
      };
    },
  );
  vi.mocked(botHomeClient).mockReturnValue({ createItem, updateItem } as ReturnType<
    typeof botHomeClient
  >);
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
  await screen.getByRole("button", { name: "Approve draft" }).click();
  await expect
    .element(screen.getByRole("button", { name: "Approve draft" }))
    .not.toBeInTheDocument();
  expect(updateItem).toHaveBeenCalledWith(snapshot.id, "work", {
    status: "done",
    comment: { text: "Approve draft", kind: "decision" },
  });
  vi.mocked(useBotRuns).mockReturnValue({
    data: {
      runs: [
        {
          id: "run",
          botId: snapshot.id,
          trigger: "schedule",
          title: "Daily review",
          status: "completed",
          startedAt: now,
          finishedAt: "2026-12-07T01:00:03.000Z",
          summary: "Checked the draft",
          threadId: "daily",
          parentThreadId: null,
          scheduleId: "schedule",
          error: null,
        },
      ],
      tree: [
        {
          threadId: "review",
          parentThreadId: "daily",
          title: "Review draft",
          children: [
            { threadId: "proof", parentThreadId: "review", title: "Proofread draft", children: [] },
          ],
        },
      ],
      nextOffset: null,
    },
  });
  await screen.getByRole("button", { name: "Run history" }).click();
  await expect
    .element(screen.getByRole("link", { name: /Daily review.*Checked the draft/ }))
    .toHaveAttribute("href", "/remote/daily");
  await expect
    .element(screen.getByRole("link", { name: "Proofread draft" }))
    .toHaveAttribute("href", "/remote/proof");
});
