import type { MilestoneEvent, NotificationEvents } from "@t3tools/contracts";

export function pushEvent(
  event: MilestoneEvent,
  channel: "web" | "bark",
): keyof NotificationEvents | null {
  if (channel === "web" && event.isSubagentChild) return null;
  if (event.type === "thread.run_settled") {
    if (event.isSubagentChild || (channel === "bark" && event.workflowRunId !== undefined))
      return null;
    if (event.outcome === "completed") return "completion";
    if (event.outcome === "failed") return "failure";
  } else if (event.type === "thread.needs_input") {
    if (event.kind === "approval") return "approval";
    if (event.kind === "user_input") return "input";
  }
  return null;
}

export const PUSH_TITLES = {
  approval: "需要你的审批",
  input: "等待你的回复",
  completion: "任务已完成",
  failure: "任务执行失败",
} satisfies Record<keyof NotificationEvents, string>;
