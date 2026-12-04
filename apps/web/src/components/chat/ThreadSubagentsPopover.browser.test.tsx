import {
  EnvironmentId,
  NodeId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  type OrchestrationV2Subagent,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";

import { render } from "../../../test/render";
import { overviewText } from "../../custom/i18n/overviewText";
import { ThreadSubagentsPopover } from "./ThreadSubagentsPopover";

const ENV_ID = EnvironmentId.make("env-local");
const THREAD_ID = ThreadId.make("thread-parent");

function makeSubagent(
  overrides: Omit<Partial<OrchestrationV2Subagent>, "id"> & { readonly id: string },
): OrchestrationV2Subagent {
  const { id, ...rest } = overrides;
  return {
    id: NodeId.make(id),
    threadId: THREAD_ID,
    runId: null,
    parentNodeId: NodeId.make("node-parent"),
    origin: "app_owned",
    createdBy: "agent",
    driver: ProviderDriverKind.make("codex"),
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerThreadId: null,
    childThreadId: ThreadId.make(`thread-${id}`),
    nativeTaskRef: null,
    prompt: "Investigate module",
    title: "Worker",
    status: "completed",
    model: "gpt-5.4",
    result: null,
    startedAt: DateTime.makeUnsafe("2026-12-04T08:00:00.000Z"),
    completedAt: DateTime.makeUnsafe("2026-12-04T08:01:30.000Z"),
    updatedAt: DateTime.makeUnsafe("2026-12-04T08:01:30.000Z"),
    ...rest,
  };
}

describe("ThreadSubagentsPopover", () => {
  it("shows persistent subagent count with running AgentStatusMark and opens a popover to navigate to each subagent", async () => {
    const onOpenThread = vi.fn();
    const runningChildId = ThreadId.make("child-running");
    const doneChildId = ThreadId.make("child-done");

    const subagents: ReadonlyArray<OrchestrationV2Subagent> = [
      makeSubagent({
        id: "sub-done",
        title: "Codebase audit",
        status: "completed",
        model: "claude-opus-4-6",
        driver: ProviderDriverKind.make("claudeAgent"),
        providerInstanceId: ProviderInstanceId.make("claudeAgent"),
        childThreadId: doneChildId,
      }),
      makeSubagent({
        id: "sub-running",
        title: "Patch runner",
        status: "running",
        model: "gpt-5.4",
        completedAt: null,
        childThreadId: runningChildId,
      }),
    ];

    await using screen = await render(
      <ThreadSubagentsPopover
        environmentId={ENV_ID}
        threadId={THREAD_ID}
        subagents={subagents}
        onOpenThread={onOpenThread}
      />,
    );

    const trigger = screen.container.querySelector<HTMLButtonElement>(
      "[data-thread-subagents-trigger]",
    )!;
    expect(trigger).not.toBeNull();
    expect(trigger.textContent).toContain(overviewText("Subagents badge {count}", { count: 2 }));
    expect(trigger.textContent).toContain(overviewText("Subagent summary running", { count: 1 }));
    expect(trigger.querySelector('[data-agent-status="running"]')).not.toBeNull();

    await screen.getByRole("button").click();

    await expect.element(screen.getByText("Patch runner")).toBeVisible();
    await expect.element(screen.getByText("Codebase audit")).toBeVisible();

    await screen.getByText("Patch runner").click();
    expect(onOpenThread).toHaveBeenCalledWith(runningChildId);
  });
});
