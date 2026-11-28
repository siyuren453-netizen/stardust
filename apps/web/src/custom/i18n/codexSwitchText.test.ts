import type { ProviderUsageAccessStatus, ServerProviderUsageLimits } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { testUiLocale } from "../../../test/uiLocale";
import {
  codexAutoSwitchCapsuleStatus,
  codexQuotaAutoSwitchHint,
  codexQuotaBlockCopy,
} from "./codexSwitchText";

const CHECKED_AT = "2026-11-28T03:00:00.000Z";

function limitsWithAccess(status: ProviderUsageAccessStatus): ServerProviderUsageLimits {
  return {
    checkedAt: CHECKED_AT,
    windows: [],
    access: { status, checkedAt: CHECKED_AT },
  };
}

describe("codexSwitchText auto-switch hints", () => {
  it.each([
    {
      status: "creditsDepleted" as const,
      zhReason: "余额已用完",
      enReason: "Credits exhausted",
      zhAutoTooltip: "余额已用完。如果有其他可用的 Codex 账号，发送消息时会自动切换。",
      enAutoTooltip:
        "Credits exhausted. If another Codex account is available, it will switch automatically when you send.",
      zhManualTooltip: "余额已用完。智能切号已关闭，发送前不会自动换号。",
      enManualTooltip:
        "Credits exhausted. Smart switching is off, so it will not switch accounts when you send.",
    },
    {
      status: "spendLimitReached" as const,
      zhReason: "已达支出上限",
      enReason: "Spending limit reached",
      zhAutoTooltip: "已达支出上限。如果有其他可用的 Codex 账号，发送消息时会自动切换。",
      enAutoTooltip:
        "Spending limit reached. If another Codex account is available, it will switch automatically when you send.",
      zhManualTooltip: "已达支出上限。智能切号已关闭，发送前不会自动换号。",
      enManualTooltip:
        "Spending limit reached. Smart switching is off, so it will not switch accounts when you send.",
    },
    {
      status: "rateLimitReached" as const,
      zhReason: "请求太频繁",
      enReason: "Rate limit reached",
      zhAutoTooltip: "请求太频繁。如果有其他可用的 Codex 账号，发送消息时会自动切换。",
      enAutoTooltip:
        "Rate limit reached. If another Codex account is available, it will switch automatically when you send.",
      zhManualTooltip: "请求太频繁。智能切号已关闭，发送前不会自动换号。",
      enManualTooltip:
        "Rate limit reached. Smart switching is off, so it will not switch accounts when you send.",
    },
    {
      status: "restricted" as const,
      zhReason: "不可用",
      enReason: "Unavailable",
      zhAutoTooltip: "当前账号暂不可用。如果有其他可用的 Codex 账号，发送消息时会自动切换。",
      enAutoTooltip:
        "This account is unavailable. If another Codex account is available, it will switch automatically when you send.",
      zhManualTooltip: "当前账号暂不可用。智能切号已关闭，发送前不会自动换号。",
      enManualTooltip:
        "This account is unavailable. Smart switching is off, so it will not switch accounts when you send.",
    },
  ])(
    "formats blocked account hints and capsule status for $status in zh-CN and en",
    ({
      status,
      zhReason,
      enReason,
      zhAutoTooltip,
      enAutoTooltip,
      zhManualTooltip,
      enManualTooltip,
    }) => {
      const limits = limitsWithAccess(status);
      expect(codexQuotaBlockCopy(limits)).toBe(enReason);

      {
        using _zh = testUiLocale("zh-CN");
        expect(codexQuotaAutoSwitchHint(limits, true)).toEqual({
          label: "发送时自动换号",
          tooltip: zhAutoTooltip,
        });
        expect(codexQuotaAutoSwitchHint(limits, false)).toEqual({ label: zhReason });
        expect(
          codexAutoSwitchCapsuleStatus({
            enabled: true,
            limits,
            available: true,
            percent: 0,
          }),
        ).toEqual({
          status: "发送时自动换号",
          tooltip: zhAutoTooltip,
        });
        expect(
          codexAutoSwitchCapsuleStatus({
            enabled: false,
            limits,
            available: true,
            percent: 0,
          }),
        ).toEqual({
          status: `已关闭 · ${zhReason}`,
          tooltip: zhManualTooltip,
        });
      }

      {
        using _en = testUiLocale("en");
        expect(codexQuotaAutoSwitchHint(limits, true)).toEqual({
          label: "Auto-switches on send",
          tooltip: enAutoTooltip,
        });
        expect(codexQuotaAutoSwitchHint(limits, false)).toEqual({ label: enReason });
        expect(
          codexAutoSwitchCapsuleStatus({
            enabled: true,
            limits,
            available: true,
            percent: 0,
          }),
        ).toEqual({
          status: "Auto-switches on send",
          tooltip: enAutoTooltip,
        });
        expect(
          codexAutoSwitchCapsuleStatus({
            enabled: false,
            limits,
            available: true,
            percent: 0,
          }),
        ).toEqual({
          status: `Off · ${enReason}`,
          tooltip: enManualTooltip,
        });
      }
    },
  );

  it("keeps percentage, Auto, and Off labels for unrestricted accounts", () => {
    using _zh = testUiLocale("zh-CN");
    const allowed = limitsWithAccess("allowed");

    expect(codexQuotaAutoSwitchHint(allowed, true)).toBeNull();
    expect(codexQuotaAutoSwitchHint(undefined, true)).toBeNull();
    expect(
      codexAutoSwitchCapsuleStatus({
        enabled: true,
        limits: allowed,
        available: true,
        percent: 72,
      }),
    ).toEqual({
      status: "72%",
      tooltip: "Codex 智能切号",
    });
    expect(
      codexAutoSwitchCapsuleStatus({
        enabled: true,
        limits: undefined,
        available: false,
        percent: null,
      }),
    ).toEqual({
      status: "自动",
      tooltip: "Codex 智能切号",
    });
    expect(
      codexAutoSwitchCapsuleStatus({
        enabled: false,
        limits: allowed,
        available: true,
        percent: 72,
      }),
    ).toEqual({
      status: "已关闭",
      tooltip: "Codex 智能切号",
    });
  });
});
