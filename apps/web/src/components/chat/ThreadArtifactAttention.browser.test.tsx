import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { threadResumeToken } from "../../resumeCard";
import { useResumeCardStore } from "../../resumeCardStore";
import { makeThreadFixture } from "../../test-fixtures";
import { ThreadArtifactAttention } from "./ThreadArtifactAttention";

const shell = vi.hoisted(() => ({ value: null as ReturnType<typeof makeThreadFixture> | null }));
vi.mock("../../state/entities", () => ({ useQuietThreadShell: () => shell.value }));
vi.mock("../../useWallArtifacts", () => ({
  useWallArtifacts: () => ({ artifacts: [{ createdAt: "2026-11-02T12:00:00Z" }] }),
}));
const ref = scopeThreadRef(EnvironmentId.make("attention"), ThreadId.make("attention"));
const key = scopedThreadKey(ref);

function setup(status: "completed" | "failed") {
  const previous = useResumeCardStore.getState();
  useResumeCardStore.setState({ selected: {}, hidden: {}, hiddenUntil: {} });
  const thread = {
    ...makeThreadFixture({ id: ref.threadId }),
    latestRun: {
      runId: RunId.make("run"),
      status,
      requestedAt: "2026-11-02T11:59:00Z",
      startedAt: null,
      completedAt: "2026-11-02T12:00:00Z",
      assistantMessageId: null,
    },
  };
  shell.value = thread;
  return {
    thread,
    [Symbol.dispose]() {
      shell.value = null;
      useResumeCardStore.setState(previous, true);
    },
  };
}

it("registers a finished artifact in the sidebar without rendering a composer notice", async () => {
  using _state = setup("completed");
  await using screen = await render(<ThreadArtifactAttention threadRef={ref} />);
  expect(useResumeCardStore.getState().selected[key]?.reason).toBe("有新结果");
  expect(screen.container.querySelector("[data-inbox-strip]")).toBeNull();
});

it.each(["运行失败", "待验收", "需要你扫码", "待授权"])(
  "keeps an existing %s request in the sidebar when the conversation reopens",
  async (reason) => {
    using state = setup("failed");
    const request = {
      key,
      token: threadResumeToken(state.thread, reason),
      ref,
      title: "Task",
      reason,
    };
    useResumeCardStore.getState().open(request);
    await using screen = await render(<ThreadArtifactAttention threadRef={ref} />);
    expect(screen.container.querySelector("[data-inbox-strip]")).toBeNull();
    expect(useResumeCardStore.getState().selected[key]).toEqual(request);
  },
);
