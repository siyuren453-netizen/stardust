import {
  ProjectId,
  ProviderInstanceId,
  ScheduledTaskId,
  type ScheduledTask,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("expo-haptics", () => ({
  selectionAsync: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("react-native", () => ({
  Pressable: () => null,
  StyleSheet: { hairlineWidth: 0.5 },
  View: () => null,
}));
vi.mock("react-native-svg", () => ({ default: () => null, Path: () => null }));
vi.mock("../../components/ProviderIcon", () => ({ ProviderIcon: () => null }));
vi.mock("../../components/ui/AppText", () => ({ AppText: () => null }));
vi.mock("../../components/ui/Menu", () => ({ Menu: () => null }));
vi.mock("../../components/ui/NeutralStatusMark", () => ({ NeutralStatusMark: () => null }));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: () => null }));
vi.mock("../../components/ui/ThemedSwitch", () => ({ ThemedSwitch: () => null }));
vi.mock("../../i18n/I18nProvider", () => ({ useFormattingLocale: () => "zh-CN" }));
vi.mock("./scheduledTaskPresentation", () => ({ formatNextScheduledTaskRun: () => "" }));

import { buildScheduledTaskHistoryDots, filterScheduledTasks } from "./ScheduledTasksV3List";

function makeTask(overrides: Partial<ScheduledTask> = {}): ScheduledTask {
  return {
    id: ScheduledTaskId.make("sched-1"),
    title: "Watch project",
    prompt: "Check CI",
    enabled: true,
    schedule: { type: "interval", everyMs: 900_000 },
    projectId: ProjectId.make("proj-1"),
    threadId: null,
    workspaceStrategy: { type: "root" },
    modelSelection: { instanceId: ProviderInstanceId.make("gemini"), model: "gemini-4-neon" },
    runtimeMode: "full-access",
    interactionMode: "default",
    createdBy: "user",
    creationSource: "mobile",
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-09T00:00:00.000Z",
    nextRunAt: "2026-12-09T12:15:00.000Z",
    lastRunAt: "2026-12-09T12:00:00.000Z",
    lastRunStatus: "succeeded",
    lastRunError: null,
    runCount: 7,
    ...overrides,
  };
}

describe("ScheduledTasksV3List logic", () => {
  it("filters tasks by all, enabled, and paused accurately", () => {
    const enabled = makeTask({ id: ScheduledTaskId.make("a"), enabled: true });
    const paused = makeTask({ id: ScheduledTaskId.make("b"), enabled: false });
    expect(filterScheduledTasks([enabled, paused], "all")).toHaveLength(2);
    expect(filterScheduledTasks([enabled, paused], "enabled").map((t) => t.id)).toEqual(["a"]);
    expect(filterScheduledTasks([enabled, paused], "paused").map((t) => t.id)).toEqual(["b"]);
  });

  it("builds 7-slot run history bars marking failed and paused slots", () => {
    const allOk = buildScheduledTaskHistoryDots(
      makeTask({ runCount: 7, lastRunStatus: "succeeded" }),
    );
    expect(allOk.dots).toEqual(["ok", "ok", "ok", "ok", "ok", "ok", "ok"]);
    expect(allOk.failedCount).toBe(0);

    const failed = buildScheduledTaskHistoryDots(
      makeTask({ runCount: 7, lastRunStatus: "failed" }),
    );
    expect(failed.dots[6]).toBe("fail");
    expect(failed.failedCount).toBe(1);

    const paused = buildScheduledTaskHistoryDots(
      makeTask({ enabled: false, runCount: 4, lastRunStatus: "succeeded" }),
    );
    expect(paused.dots).toEqual(["ok", "ok", "ok", "ok", "skip", "skip", "skip"]);
  });
});
