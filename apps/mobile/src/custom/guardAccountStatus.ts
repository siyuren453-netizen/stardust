import {
  guardIssue,
  guardRemaining,
  type GuardAccount,
  type GuardWindow,
} from "@t3tools/shared/custom/guard";
import type { useGT } from "gt-react-native";
import { CODEX_PLAN_WEIGHT } from "./codexPlanWeight";

type Translate = ReturnType<typeof useGT>;
const time = (value?: string) => (value ? Date.parse(value) : NaN);
const priority = { issue: 0, busy: 1, week: 2, five: 3, pending: 4, available: 5 };
type Group = keyof typeof priority;

function readWindow(w: GuardWindow | undefined, now: number) {
  if (!w) return undefined;
  const at = time(w.resetsAt);
  const reset = at <= now;
  // Keep fractional percentages until after the plan-weighted total.
  const left =
    guardRemaining(w, reset) !== null && w.used !== null && w.used >= 0
      ? Math.max(0, 100 - w.used)
      : null;
  return { left, at, reset };
}

export type WindowReading = NonNullable<ReturnType<typeof readWindow>>;

export function guardStateLabel(state: string, gt: Translate) {
  switch (state) {
    case "冷号":
      return gt("Unused this cycle");
    case "刚点火":
      return gt("Just warmed up");
    case "待核实":
      return gt("Checking warm-up");
    case "待刷新":
    case "额度未知":
      return gt("Quota update pending");
    case "429 限流":
      return gt("Too many requests");
    case "冷静期":
      return gt("Warm-up paused");
    case "未绑守卫":
      return gt("No guard assigned");
    case "守卫未就绪":
      return gt("Guard disconnected");
    case "登录失效":
    case "登录已失效":
      return gt("Sign in again");
    case "5h 限流":
      return gt("5h limit reached");
    case "周额度用完":
      return gt("Weekly limit reached");
    case "已到期":
      return gt("Subscription expired");
    default:
      return state;
  }
}

function accountStatus(
  a: GuardAccount,
  expired: boolean,
  five: WindowReading | undefined,
  week: WindowReading | undefined,
  gt: Translate,
): { group: Group; label: string } {
  if (expired) return { group: "issue", label: gt("Subscription expired") };
  const issue = guardIssue(a);
  if (issue?.kind === "busy") return { group: "busy", label: gt("Service busy") };
  if (
    issue?.kind === "state" &&
    !["待刷新", "额度未知", "周额度用完", "5h 限流"].includes(issue.label)
  ) {
    return { group: "issue", label: guardStateLabel(issue.label, gt) };
  }
  if (week?.left === 0) return { group: "week", label: guardStateLabel("周额度用完", gt) };
  if (five?.left === 0) return { group: "five", label: guardStateLabel("5h 限流", gt) };
  if (week?.left === null || five?.left === null || (!five && !week)) {
    return { group: "pending", label: "" };
  }
  if (issue?.kind === "state") {
    return { group: "pending", label: gt("Quota update pending") };
  }
  return { group: "available", label: guardStateLabel(issue?.label ?? "", gt) };
}

export function describeAccount(a: GuardAccount, now: number, gt: Translate) {
  const five = readWindow(a.five, now);
  const week = readWindow(a.week, now);
  const expired = time(a.until) <= now || a.state === "已到期";
  const { group, label } = accountStatus(a, expired, five, week, gt);
  const plan = (a.plan ?? "")
    .trim()
    .replace(/^ChatGPT\s+/i, "")
    .replace(/\s+Subscription$/i, "");
  const capacity =
    a.provider === "codex" ? CODEX_PLAN_WEIGHT[`ChatGPT ${plan} Subscription`] : undefined;
  const remaining = Math.min(five?.left ?? Infinity, week?.left ?? Infinity);
  return { a, five, week, group, label, expired, plan, capacity, remaining };
}

export type Account = ReturnType<typeof describeAccount>;

export function majorityPlan(accounts: Account[]) {
  const counts = new Map<string, number>();
  for (const { plan } of accounts) {
    const key = plan.toLowerCase();
    const count = (counts.get(key) ?? 0) + 1;
    if (count > accounts.length / 2) return key;
    counts.set(key, count);
  }
  return undefined;
}

export function compareAccounts(a: Account, b: Account) {
  return (
    priority[a.group] - priority[b.group] ||
    a.remaining - b.remaining ||
    (a.week?.left ?? Infinity) - (b.week?.left ?? Infinity) ||
    (a.five?.left ?? Infinity) - (b.five?.left ?? Infinity) ||
    a.a.name.localeCompare(b.a.name)
  );
}

export function accountSummary(accounts: Account[], gt: Translate) {
  const counts = { issue: 0, busy: 0, week: 0, five: 0, pending: 0, available: 0 };
  for (const account of accounts) counts[account.group]++;
  return [
    gt("{count} total", { count: accounts.length }),
    gt("{count} available", { count: counts.available }),
    counts.week && gt("Weekly limit: {count}", { count: counts.week }),
    counts.five && gt("5h limit: {count}", { count: counts.five }),
    counts.issue && gt("Issues: {count}", { count: counts.issue }),
    counts.busy && gt("Busy: {count}", { count: counts.busy }),
    counts.pending && gt("Pending: {count}", { count: counts.pending }),
  ]
    .filter(Boolean)
    .join(", ");
}

export function maskAccountEmail(value: string) {
  return value.replace(
    /([^\s@]+)@([^\s@]+)/gu,
    (_, local: string, domain: string) =>
      local.slice(0, Math.min(5, local.length - 1)) + "•••@" + domain,
  );
}
