import type {
  RelayAgentActivityAggregateState,
  RelayAgentAwarenessPhase,
} from "@t3tools/contracts/relay";

const chineseStatus: Readonly<Record<RelayAgentAwarenessPhase, string>> = {
  starting: "连接中",
  running: "进行中",
  waiting_for_approval: "待批准",
  waiting_for_input: "待回复",
  completed: "已完成",
  failed: "失败",
  stale: "等待更新",
};

export function usesChineseActivityCopy(locale: string | undefined): boolean {
  return /^zh(?:-|$)/i.test(locale ?? "");
}

export function activityStatus(
  row: { readonly phase: RelayAgentAwarenessPhase; readonly status: string },
  locale: string | undefined,
): string {
  return usesChineseActivityCopy(locale) ? chineseStatus[row.phase] : row.status;
}

export function activityNotificationBody(
  row: {
    readonly phase: RelayAgentAwarenessPhase;
    readonly status: string;
    readonly projectTitle: string;
  },
  locale: string | undefined,
): string {
  return usesChineseActivityCopy(locale)
    ? `${chineseStatus[row.phase]}：${row.projectTitle}`
    : `${row.status}: ${row.projectTitle}`;
}

export function groupedActivityNotificationCopy(
  titles: ReadonlyArray<string>,
  needsAttention: boolean,
  locale: string | undefined,
) {
  return usesChineseActivityCopy(locale)
    ? {
        title: needsAttention
          ? `${titles.length} 个任务需要你处理`
          : `${titles.length} 个任务已结束`,
        body: titles.join("、"),
      }
    : {
        title: `${titles.length} agents ${needsAttention ? "need attention" : "finished"}`,
        body: titles.join(", "),
      };
}

export function liveActivityCopy(
  state: RelayAgentActivityAggregateState,
  locale: string | undefined,
) {
  if (!usesChineseActivityCopy(locale)) return state;
  const active = state.activeCount;
  const attention = state.activities.filter(
    ({ phase }) => phase === "waiting_for_input" || phase === "waiting_for_approval",
  ).length;
  const failed = state.activities.some(({ phase }) => phase === "failed");
  const workFailed = "有任务执行失败";
  const workCompleted = "任务已完成";
  const outOfDate = "等待更新";
  return {
    ...state,
    title: "微光",
    subtitle: active > 0 ? "任务进行中" : failed ? workFailed : workCompleted,
    activities: state.activities.map((row) => ({ ...row, status: activityStatus(row, locale) })),
    text: {
      outOfDate,
      failed: chineseStatus.failed,
      done: chineseStatus.completed,
      workFailed,
      workCompleted,
      statusOutOfDate: "任务状态待更新",
      approval: chineseStatus.waiting_for_approval,
      input: chineseStatus.waiting_for_input,
      noActiveAgents: "没有进行中的任务",
      activeAgents: { [active]: `${active} 个任务进行中` },
      active: { [active]: `${active} 个进行中` },
      needAttention: { [attention]: `${attention} 个任务需要处理` },
      needYou: { [attention]: `${attention} 个任务需要你处理` },
    },
  };
}
