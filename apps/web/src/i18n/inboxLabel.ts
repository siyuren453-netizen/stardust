import { uiText } from "./index";

const reasonSources: Readonly<Record<string, string>> = {
  待授权: "Needs approval",
  待回答: "Needs an answer",
  运行失败: "Run failed",
  有新结果: "New results",
  待验收: "Ready for review",
  待决定: "Decision pending",
  需要解锁: "Needs unlocking",
};

export function inboxReasonSource(reason: string): string {
  return reasonSources[reason] ?? reason;
}

export function inboxLabel(reason: string): string {
  return uiText(inboxReasonSource(reason));
}

export function isInboxReason(reason: string | null | undefined, source: string): boolean {
  return Object.entries(reasonSources).some(
    ([localized, english]) => localized === reason && english === source,
  );
}
