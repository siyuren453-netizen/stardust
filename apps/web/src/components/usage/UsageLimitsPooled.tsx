import "./usagePresentation.css";
import { formatProviderPlanName, formatUsageErrorForClient } from "@t3tools/shared/usageFormatCopy";
import { useMessages } from "gt-react";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { buildHttpQuotaSourceCardModel } from "./httpQuotaSourceCardModel";
import "./limitsV9.css";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { restrictToParentElement } from "@dnd-kit/modifiers";
import { SortableContext, arrayMove, rectSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  applyLimitCardOrder,
  moveLimitCard,
  readLimitCardOrder,
  saveLimitCardOrder,
} from "./limitCardOrder";
import { Link } from "@tanstack/react-router";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  DEFAULT_SERVER_SETTINGS,
  isCodexQuotaPoolEligibleProvider,
  isCustomApiEndpointProvider,
  ProviderDriverKind,
  type ServerProviderUsageWindow,
  type ServerSettings,
} from "@t3tools/contracts";
import { UsageLimitsCompass } from "./UsageLimitsCompass";
import {
  resetAffectedWindows,
  resetCreditChoices,
  resetEffectLabel,
  resetExpiry,
} from "./usageResetCreditPresentation";
import { t3LimitWindows } from "./usageQuotaPresentation";
import { uiText as copy } from "~/i18n";
import { codexQuotaBlockCopy, useCodexSwitchText } from "../../custom/i18n/codexSwitchText";
import { UsageResetTimeline } from "./UsageResetTimeline";
import { StardustOrbitMeter, gapText, healthSentence } from "./UsageLimitsHealth";
import {
  poolHealth,
  resetAdvice,
  resetPreviewOutcome,
  groupByProvider,
  sortPoolsByRemaining,
  summarizeHealth,
  type PoolHealth,
  type ResetCardScope,
} from "./limitsHealthModel";
import { limitPoolTitles } from "./limitPoolTitle";
import { useAppleMaterialTheme } from "../../hooks/useTheme";
import { UsageLimitRings, quotaStateText } from "./UsageLimitRings";
import {
  pooledForecastWindow,
  pooledQuotaForecastState,
  quotaReadingStale,
  quotaReadingLabel,
  quotaPlanLabel,
  quotaWindowLabel,
  quotaForecast,
} from "./usageQuotaPresentation";
import { CursorUsageHint } from "./CursorUsageHint";
import { useUiText } from "~/i18n/useUiText";
import { UsageCount } from "./UsageMotion";
import { readUiLocale } from "~/i18n";
import {
  CHATGPT_USAGE_URL,
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectExternalUsageLinks,
  collectLimitPools,
  limitPoolId,
  cursorUsageWindowDetails,
  displayLimitWindows,
  type LimitAccount,
  type LimitPool,
  type LimitPoolMember,
  type LimitPoolWindow,
  paceRemainingPercent,
  quotaEarlyRunout,
  remainingPercent,
  type ResetCreditChoice,
} from "@t3tools/shared/usageLimits";
import { collectLimitNotices } from "@t3tools/shared/usageLimitsCopy";
import type { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import {
  AlertTriangleIcon,
  ArrowLeftRightIcon,
  ChevronRightIcon,
  ClockIcon,
  ExternalLinkIcon,
  GlobeIcon,
  RotateCcwIcon,
  TicketIcon,
} from "lucide-react";
import {
  createContext,
  Fragment,
  type CSSProperties,
  type ReactNode,
  type RefObject,
  use,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ensureLocalApi } from "../../localApi";
import { usePrimarySettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { formatDateTimeTimestamp, formatUpcomingTimestamp } from "../../timestampFormat";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { providerClients } from "../settings/providerDriverMeta";
import { RedactedSensitiveText } from "../settings/RedactedSensitiveText";
import { Button } from "../ui/button";
import { OpenAI } from "../Icons";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "../ui/alert";
import { Popover, PopoverCreateHandle, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { ResetCreditDialog, useResetCredit } from "./UsageLimits";
import {
  formatQuotaDuration,
  quotaPanelText,
  useQuotaPanelText,
  type QuotaPanelTranslator,
} from "../../custom/i18n/quotaPanelText";
import {
  collectUnavailablePoolAccounts,
  filterRedundantLimitNotices,
  formatLimitNoticeProvider,
  formatQuotaAccountIdentity,
  formatQuotaResetCountdown,
  partitionWindowRows,
  quotaRemainingTone,
  quotaWindowDisplayTitle,
  type QuotaRemainingTone,
  type UnavailableReasonInfo,
} from "./quotaPanelPresentation";

function accountInitials(email: string): string {
  const [local = "", domain = ""] = email.split("@");
  return `${local[0] ?? ""}${domain[0] ?? ""}`.toUpperCase() || "?";
}

function accountHue(email: string): number {
  let hash = 0;
  for (let index = 0; index < email.length; index += 1) {
    hash = (hash * 31 + email.charCodeAt(index)) | 0;
  }
  return Math.abs(hash) % 360;
}
function AccountChip({ email }: { readonly email: string }) {
  const uiText = useUiText();
  const hue = accountHue(email);
  return (
    <span
      role="img"
      aria-label={uiText("Account {0}", { "0": accountInitials(email) })}
      className="inline-flex size-4 shrink-0 items-center justify-center rounded-full text-3xs leading-none font-semibold"
      style={{ backgroundColor: `oklch(0.85 0.08 ${hue})`, color: `oklch(0.35 0.1 ${hue})` }}
    >
      {accountInitials(email)}
    </span>
  );
}
function AccountAvatar({
  account,
  className,
}: {
  readonly account: LimitAccount;
  readonly className?: string;
}) {
  if (account.redeem) {
    return (
      <ProviderInstanceIcon
        driverKind={account.driver}
        displayName={
          account.displayName ??
          providerClients.get(account.driver)?.label ??
          String(account.driver)
        }
        accentColor={account.accentColor}
        showBadge={Boolean(account.displayName)}
        indicatorBackground="var(--popover)"
        className={cn("size-5", className)}
        iconClassName="size-4 text-foreground/80"
      />
    );
  }
  return account.email ? <AccountChip email={account.email} /> : null;
}
function AccountName({
  account,
  className,
}: {
  readonly account: LimitAccount;
  readonly className?: string;
}) {
  if (account.displayName) return <span className={className}>{account.displayName}</span>;
  if (account.email) {
    return (
      <span className={cn("inline-flex min-w-0 items-center", className)}>
        <AccountChip email={account.email} />
      </span>
    );
  }
  return (
    <span className={className}>
      {providerClients.get(account.driver)?.label ?? String(account.driver)}
    </span>
  );
}
function Row({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3">
      <span className="text-muted-foreground">{label}</span>
      <span className="min-w-0 text-foreground tabular-nums">{children}</span>
    </div>
  );
}
function SegmentPopover({
  account,
  window,
  reset,
  now,
  redeem,
  onRedeem,
}: {
  readonly account: LimitAccount;
  readonly window: LimitPoolMember["window"];
  readonly reset: LimitPoolWindow["resets"][number] | undefined;
  readonly now: number;
  readonly redeem: ReturnType<typeof useResetCredit> | null;
  readonly onRedeem: (choice: ResetCreditChoice) => void;
}) {
  const uiText = useUiText();
  const { t } = useQuotaPanelText();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const remaining = remainingPercent(window);
  const timeLeft = paceRemainingPercent(window, now);
  const resetsIn = formatQuotaResetCountdown(window, now, t, "header");
  const where =
    account.environments.length > 0
      ? account.environments.map((environment) => environment.label).join(", ")
      : account.sourceLabel;
  const choices =
    redeem && account.redeem && account.limits.resetCredits?.availableCount
      ? resetCreditChoices(account.limits.resetCredits, account.redeem.input, now, true)
      : [];
  return (
    <div className="flex w-72 max-w-[calc(100vw-3rem)] flex-col gap-2.5 text-xs">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="flex items-center gap-2 text-sm font-medium text-foreground">
          <AccountAvatar account={account} />
          <span className="truncate">
            {account.displayName ?? providerClients.get(account.driver)?.label ?? account.driver}
          </span>
        </span>
        {account.email ? (
          <RedactedSensitiveText
            value={account.email}
            ariaLabel={uiText("Toggle account email visibility")}
            revealTooltip={uiText("Click to reveal email")}
            hideTooltip={uiText("Click to hide email")}
            className="w-fit"
          />
        ) : null}
      </div>
      <div className="flex flex-col gap-1 border-t border-border/60 pt-2.5">
        {formatProviderPlanName(account.plan) ? (
          <Row label={uiText("Subscription plan")}>
            {quotaPlanLabel(formatProviderPlanName(account.plan) ?? "", uiText)}
          </Row>
        ) : null}
        {where ? (
          <Row label={account.environments.length > 0 ? uiText("Signed in") : uiText("Via")}>
            {where}
          </Row>
        ) : null}
      </div>
      <div className="flex flex-col gap-1 border-t border-border/60 pt-2.5">
        <Row label={uiText("Left")}>{remaining}%</Row>
        {window.resetsAt ? (
          <Row label={uiText("Resets")}>
            {formatUpcomingTimestamp(window.resetsAt, timestampFormat, now)}
            {resetsIn ? ` · ${resetsIn}` : ""}
          </Row>
        ) : null}
        {timeLeft !== null ? (
          <Row label={uiText("Even pace")}>
            {timeLeft}
            {uiText("% left by now")}
          </Row>
        ) : null}
        {reset && reset.restoresPercent > 0 ? (
          <Row label={uiText("Restores")}>
            +{reset.restoresPercent}
            {uiText("% of pool")}
          </Row>
        ) : null}
      </div>
      {choices.length > 0 && redeem ? (
        <div className="flex flex-col gap-1.5 border-t border-border/60 pt-2.5 text-muted-foreground">
          {choices.map((choice) => (
            <span key={choice.key} className="flex items-center gap-3">
              <span className="tabular-nums">{choice.summary}</span>
              {choice.availableCount > 0 ? (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={redeem.busy || !redeem.canManageProviders}
                  className="ms-auto"
                  onClick={() => onRedeem(choice)}
                >
                  {redeem.busy ? uiText("Using…") : choice.actionLabel}
                </Button>
              ) : null}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
/**
 * Every segment on the page shares one popover, so hovering or clicking another
 * segment moves it instead of opening a second one. The payload is the segment
 * it currently describes.
 */
type SegmentPayload = Omit<Parameters<typeof SegmentPopover>[0], "now" | "onRedeem">;
const SegmentPopoverContext = createContext<ReturnType<
  typeof PopoverCreateHandle<SegmentPayload>
> | null>(null);
function ActiveSegmentPopover({
  handle,
  actions,
  payload,
  pools,
  now,
}: {
  readonly handle: ReturnType<typeof PopoverCreateHandle<SegmentPayload>>;
  readonly actions: RefObject<PopoverPrimitive.Root.Actions | null>;
  readonly payload: SegmentPayload;
  readonly pools: readonly LimitPool[];
  readonly now: number;
}) {
  const available = pools.some((pool) =>
    displayLimitWindows(pool).some((window) =>
      window.members.some(
        (member) =>
          member.account.key === payload.account.key &&
          member.window.id === payload.window.id &&
          member.window.kind === payload.window.kind &&
          Boolean(member.account.redeem) === Boolean(payload.redeem),
      ),
    ),
  );
  // The trigger is gone, so the popup has nothing to anchor to: an exit transition would
  // slide it to the viewport origin. Unmount it outright, which also clears Base UI's
  // active-trigger bookkeeping so the segment can open again when it comes back.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the popover handle and unmounts the Base UI popup before paint when its trigger is gone
  useLayoutEffect(() => {
    if (available) return;
    handle.close();
    actions.current?.unmount();
  }, [available, handle, actions]);
  return (
    <PopoverPopup data-usage-portal side="top" sideOffset={6}>
      <SegmentPopover
        {...payload}
        now={now}
        onRedeem={(choice) => {
          handle.close();
          payload.redeem?.confirm(choice);
        }}
      />
    </PopoverPopup>
  );
}
const TONE_DOT_CLASS: Record<QuotaRemainingTone, string> = {
  healthy: "bg-success",
  warning: "bg-warning",
  critical: "bg-destructive",
  unavailable: "bg-muted-foreground/45",
};

const TONE_BAR_CLASS: Record<QuotaRemainingTone, string> = {
  healthy: "bg-success",
  warning: "bg-warning",
  critical: "bg-destructive",
  unavailable: "bg-muted-foreground/40",
};

const TONE_TEXT_CLASS: Record<QuotaRemainingTone, string> = {
  healthy: "text-foreground",
  warning: "text-warning-foreground",
  critical: "text-destructive-foreground",
  unavailable: "text-muted-foreground",
};

function ResetCreditMicroTag({
  count,
  nextExpiresAt,
  t,
}: {
  readonly count: number;
  readonly nextExpiresAt?: string | undefined;
  readonly t: QuotaPanelTranslator;
}) {
  const expiryDate =
    nextExpiresAt && Number.isFinite(Date.parse(nextExpiresAt)) ? resetExpiry(nextExpiresAt) : null;
  const tooltipCopy = expiryDate
    ? t(
        "{count} reset credits available (earliest expiry {date}). Click row to refill quota early.",
        {
          count,
          date: expiryDate,
        },
      )
    : t("{count} reset credits available. Click row to refill quota early.", { count });
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="quota-credit-tag" />}>
        {t("Reset ×{count}", { count })}
      </TooltipTrigger>
      <TooltipPopup data-usage-portal side="top">
        {tooltipCopy}
      </TooltipPopup>
    </Tooltip>
  );
}

/**
 * The confirm dialog sits beside the popover because dialogs stack under popovers
 * and the popover closes as the confirmation opens.
 */
function RedeemableAccountRow({
  redeemAt,
  ...props
}: Omit<Parameters<typeof AccountLimitRowButton>[0], "redeem"> & {
  readonly redeemAt: NonNullable<LimitAccount["redeem"]>;
}) {
  const credits = props.account.limits.resetCredits;
  const choices = credits ? resetCreditChoices(credits, redeemAt.input, props.now, true) : [];
  const redeem = useResetCredit(redeemAt.environmentId, credits?.availableCount);
  return (
    <>
      <AccountLimitRowButton redeem={redeem} {...props} />
      <ResetCreditDialog
        open={redeem.confirming}
        onOpenChange={redeem.setConfirming}
        choice={redeem.choice}
        choices={choices}
        onChoice={redeem.confirm}
        credits={credits}
        windows={props.account.limits.windows}
        provider={providerClients.get(props.account.driver)?.label ?? props.account.driver}
        now={props.now}
        onConfirm={() => void redeem.redeem()}
        disabled={!redeem.canManageProviders}
      />
      {redeem.busy || redeem.status ? (
        <span role="status" className="px-2 text-2xs text-muted-foreground">
          <AccountName account={props.account} className="font-medium text-foreground" />{" "}
          {redeem.busy ? copy("Applying quota reset…") : redeem.status}
        </span>
      ) : null}
    </>
  );
}

function AccountLimitRowButton({
  account,
  window,
  reset,
  redeem,
  now,
  index,
  showResetColumn,
  t,
}: SegmentPayload & {
  readonly now: number;
  readonly index: number;
  readonly showResetColumn: boolean;
  readonly t: QuotaPanelTranslator;
}) {
  const popover = use(SegmentPopoverContext) ?? undefined;
  const payload: SegmentPayload = { account, window, reset, redeem };
  const remaining = remainingPercent(window);
  const tone = quotaRemainingTone(remaining);
  const resetsIn = formatQuotaResetCountdown(window, now, t, "row");
  const credits = account.limits.resetCredits?.availableCount ?? 0;
  const driverLabel = providerClients.get(account.driver)?.label ?? String(account.driver);
  const identity = formatQuotaAccountIdentity({
    displayName: account.displayName,
    email: account.email,
    plan: account.plan,
    driverLabel,
    fallbackKey: account.key,
  });
  const rowDelay = `${Math.min(index, 7) * 30}ms`;
  const barDelay = `${60 + Math.min(index, 7) * 30}ms`;
  const ariaLabel = `${t("{account}: {percent}% remaining", { account: identity.name, percent: remaining })}${identity.plan ? ` · ${identity.plan}` : ""}${resetsIn ? ` · ${resetsIn}` : ""}`;

  return (
    <PopoverTrigger
      handle={popover}
      payload={payload}
      render={
        <button
          type="button"
          className="quota-account-row quota-panel-reveal"
          style={{ "--quota-row-delay": rowDelay } as CSSProperties}
          aria-label={ariaLabel}
        />
      }
    >
      <span className={cn("size-2 shrink-0 rounded-full", TONE_DOT_CLASS[tone])} aria-hidden />
      <span className="min-w-0 truncate text-stardust-body font-medium text-foreground">
        {identity.name}
      </span>
      {identity.plan ? <span className="quota-plan-tag">{identity.plan}</span> : null}
      {credits > 0 ? (
        <ResetCreditMicroTag
          count={credits}
          nextExpiresAt={account.limits.resetCredits?.nextExpiresAt}
          t={t}
        />
      ) : null}
      <span className="ml-auto flex shrink-0 items-center gap-2.5">
        <span
          className="quota-account-track"
          role="progressbar"
          aria-label={t("{percent}% remaining", { percent: remaining })}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={remaining}
        >
          <span
            className={cn("quota-account-fill", TONE_BAR_CLASS[tone])}
            style={
              {
                width: remaining > 0 ? `max(3px, ${remaining}%)` : "0%",
                "--quota-bar-delay": barDelay,
              } as CSSProperties
            }
          />
        </span>
        <span
          className={cn(
            "w-9 shrink-0 text-right text-xs font-semibold tabular-nums",
            TONE_TEXT_CLASS[tone],
          )}
        >
          {remaining}%
        </span>
        {showResetColumn ? (
          <span className="w-21 shrink-0 text-right text-2xs whitespace-nowrap text-muted-foreground tabular-nums">
            {resetsIn ?? ""}
          </span>
        ) : null}
      </span>
    </PopoverTrigger>
  );
}

function UnavailableAccountRow({
  displayName,
  email,
  plan,
  driverLabel,
  fallbackKey,
  reason,
  resetHint,
  index,
  t,
}: {
  readonly displayName: string | null;
  readonly email: string | undefined;
  readonly plan: string | undefined;
  readonly driverLabel: string;
  readonly fallbackKey: string;
  readonly reason: UnavailableReasonInfo;
  readonly resetHint?: string | null | undefined;
  readonly index: number;
  readonly t: QuotaPanelTranslator;
}) {
  const identity = formatQuotaAccountIdentity({
    displayName,
    email,
    plan,
    driverLabel,
    fallbackKey,
  });
  const reasonLabel = t(reason.key);
  const tooltipDetail =
    resetHint ?? (reason.rawDetail ? t("Details: {reason}", { reason: reason.rawDetail }) : null);
  const reasonNode = (
    <span
      className={cn(
        "ml-auto shrink-0 text-xs font-medium whitespace-nowrap",
        reason.severity === "error" ? "text-destructive-foreground" : "text-muted-foreground",
      )}
    >
      {reasonLabel}
    </span>
  );
  return (
    <div
      className="quota-account-row quota-panel-reveal"
      data-unavailable=""
      style={{ "--quota-row-delay": `${Math.min(index, 7) * 30}ms` } as CSSProperties}
      aria-label={t("{account}: {reason}", { account: identity.name, reason: reasonLabel })}
    >
      <span className="size-2 shrink-0 rounded-full bg-muted-foreground/45" aria-hidden />
      <span className="min-w-0 truncate text-stardust-body font-medium text-foreground/85">
        {identity.name}
      </span>
      {identity.plan ? <span className="quota-plan-tag">{identity.plan}</span> : null}
      {tooltipDetail ? (
        <Tooltip>
          <TooltipTrigger render={reasonNode} />
          <TooltipPopup data-usage-portal side="top">
            {tooltipDetail}
          </TooltipPopup>
        </Tooltip>
      ) : (
        reasonNode
      )}
    </div>
  );
}

function PoolBar({ pool, now }: { readonly pool: LimitPoolWindow; readonly now: number }) {
  const { t } = useQuotaPanelText();
  const restores = new Map(pool.resets.map((reset) => [reset.member.account.key, reset]));
  const { active, unavailable } = partitionWindowRows(pool);
  const showResetColumn = active.some(
    (member) => formatQuotaResetCountdown(member.window, now, t, "row") !== null,
  );
  return (
    <div className="quota-account-list min-w-0">
      {active.map((member, index) => {
        const rowProps = {
          account: member.account,
          window: member.window,
          reset: restores.get(member.account.key),
          now,
          index,
          showResetColumn,
          t,
        };
        return member.account.redeem ? (
          <RedeemableAccountRow
            key={member.account.key}
            redeemAt={member.account.redeem}
            {...rowProps}
          />
        ) : (
          <AccountLimitRowButton key={member.account.key} redeem={null} {...rowProps} />
        );
      })}
      {unavailable.map((entry, offset) => {
        const index = active.length + offset;
        if (entry.kind === "exhausted") {
          const { account, window } = entry.member;
          const driverLabel = providerClients.get(account.driver)?.label ?? String(account.driver);
          return (
            <UnavailableAccountRow
              key={account.key}
              displayName={account.displayName}
              email={account.email}
              plan={account.plan}
              driverLabel={driverLabel}
              fallbackKey={account.key}
              reason={{ key: "Quota exhausted", severity: "error" }}
              resetHint={formatQuotaResetCountdown(window, now, t, "header")}
              index={index}
              t={t}
            />
          );
        }
        const { account } = entry;
        const driverLabel = providerClients.get(account.driver)?.label ?? String(account.driver);
        return (
          <UnavailableAccountRow
            key={account.key}
            displayName={account.displayName}
            email={account.email}
            plan={account.plan}
            driverLabel={driverLabel}
            fallbackKey={account.key}
            reason={{ key: "Spending limit reached", severity: "error" }}
            index={index}
            t={t}
          />
        );
      })}
    </div>
  );
}

function PoolWindowCard({
  pool,
  now,
  label,
  description,
  stale = false,
  windowIndex = 0,
}: {
  readonly pool: LimitPoolWindow;
  readonly now: number;
  readonly label?: string | null | undefined;
  readonly description?: string | undefined;
  readonly stale?: boolean;
  readonly windowIndex?: number;
}) {
  const { locale, t } = useQuotaPanelText();
  const segmentPopover = use(SegmentPopoverContext);
  const [accountsExpanded, setAccountsExpanded] = useState(false);
  const nextRefill = pool.resets.find((reset) => reset.at > now && reset.restoresPercent > 0);
  const earliestReset = nextRefill ?? pool.resets.find((reset) => reset.at > now);
  // Keep the pace tick aligned with the same reset clock shown in the top-right countdown.
  const anchorTimeLeft =
    !stale && earliestReset ? paceRemainingPercent(earliestReset.member.window, now) : null;
  const fallbackElapsed = pool.members.map((m) => paceRemainingPercent(m.window, now));
  const timeUsed = stale
    ? null
    : anchorTimeLeft !== null
      ? 100 - anchorTimeLeft
      : fallbackElapsed.length > 0 && fallbackElapsed.every((v) => v !== null)
        ? 100 -
          fallbackElapsed.reduce<number>((sum, v) => sum + (v ?? 0), 0) / fallbackElapsed.length
        : null;
  const elapsedPct = timeUsed === null ? null : Math.max(0, Math.min(100, Math.round(timeUsed)));
  const timeLeftPct = elapsedPct === null ? null : 100 - elapsedPct;
  const forecastWindow = stale ? null : pooledForecastWindow(pool, now);
  const earlyRunout = forecastWindow ? quotaEarlyRunout(forecastWindow, now) : null;
  const ahead = earlyRunout === null ? null : Math.round(earlyRunout.ahead);
  const tone = stale ? "unavailable" : quotaRemainingTone(pool.remainingPercent);
  const titleText = quotaWindowDisplayTitle(pool, label, locale, t);
  const resetDuration = earliestReset ? formatQuotaDuration(earliestReset.at - now, t) : null;
  const resetHeaderCopy = resetDuration
    ? t("Resets in {duration}", { duration: resetDuration })
    : null;
  const refillDuration = nextRefill ? formatQuotaDuration(nextRefill.at - now, t) : null;
  const showRefillSummary =
    !stale &&
    pool.members.length > 1 &&
    nextRefill !== undefined &&
    refillDuration !== null &&
    nextRefill.restoresPercent >= 5;
  const refillTooltip =
    pool.members.length > 1 && nextRefill && refillDuration
      ? t("When {account} resets in {duration}, pooled quota recovers by ~{restore}%", {
          account: formatQuotaAccountIdentity({
            displayName: nextRefill.member.account.displayName,
            email: nextRefill.member.account.email,
            plan: nextRefill.member.account.plan,
            driverLabel:
              providerClients.get(nextRefill.member.account.driver)?.label ??
              String(nextRefill.member.account.driver),
            fallbackKey: nextRefill.member.account.key,
          }).name,
          duration: refillDuration,
          restore: nextRefill.restoresPercent,
        })
      : null;
  const { active, unavailable } = partitionWindowRows(pool);
  const accountCount = active.length + unavailable.length;
  const showAccountRows = (pool.columns.length > 1 || unavailable.length > 0) && accountCount > 0;
  const cardDelay = `${Math.min(windowIndex, 7) * 45}ms`;

  return (
    <div
      className="quota-panel-reveal flex flex-col gap-2 border-t border-border/45 pt-2.5 first-of-type:border-t-0 first-of-type:pt-0"
      style={{ "--quota-row-delay": cardDelay } as CSSProperties}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          {titleText !== null ? (
            <span className="truncate text-xs font-medium tracking-tight text-foreground">
              {titleText}
            </span>
          ) : null}
          {resetHeaderCopy ? (
            refillTooltip ? (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <time
                      dateTime={
                        earliestReset ? new Date(earliestReset.at).toISOString() : undefined
                      }
                      className="shrink-0 cursor-default text-2xs whitespace-nowrap text-muted-foreground tabular-nums"
                    />
                  }
                >
                  {resetHeaderCopy}
                </TooltipTrigger>
                <TooltipPopup data-usage-portal side="top">
                  {refillTooltip}
                </TooltipPopup>
              </Tooltip>
            ) : (
              <time
                dateTime={earliestReset ? new Date(earliestReset.at).toISOString() : undefined}
                className="shrink-0 text-2xs whitespace-nowrap text-muted-foreground tabular-nums"
              >
                {resetHeaderCopy}
              </time>
            )
          ) : null}
        </div>
        <strong
          className={cn(
            "shrink-0 text-sm leading-none font-semibold tracking-tight tabular-nums",
            TONE_TEXT_CLASS[tone],
          )}
        >
          <UsageCount value={pool.remainingPercent} format={formatLimitPercent} />
        </strong>
      </div>

      <div
        className="quota-window-track"
        role="progressbar"
        aria-label={t("{percent}% remaining", { percent: pool.remainingPercent })}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pool.remainingPercent}
      >
        <span
          className={cn("quota-bar-fill", TONE_BAR_CLASS[tone])}
          style={
            {
              width: pool.remainingPercent > 0 ? `max(4px, ${pool.remainingPercent}%)` : "0%",
              "--quota-bar-delay": `${40 + Math.min(windowIndex, 7) * 45}ms`,
            } as CSSProperties
          }
        />
        {elapsedPct !== null && timeLeftPct !== null ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <span
                  data-usage-pace
                  className="quota-pace-trigger"
                  aria-label={t("Time elapsed {percent}%", { percent: elapsedPct })}
                  style={{ left: `clamp(4px, ${timeLeftPct}%, calc(100% - 4px))` }}
                />
              }
            >
              <span className="quota-pace-tick" aria-hidden />
            </TooltipTrigger>
            <TooltipPopup data-usage-portal side="top">
              <div className="flex flex-col gap-0.5 text-xs">
                <span className="font-medium text-foreground">
                  {t("Time elapsed {percent}%", { percent: elapsedPct })}
                </span>
                <span className="text-muted-foreground">
                  {t("At an even pace, {percent}% should remain", { percent: timeLeftPct })}
                </span>
              </div>
            </TooltipPopup>
          </Tooltip>
        ) : null}
      </div>

      {ahead !== null ? (
        <p className="text-2xs leading-snug text-warning-foreground">
          {showRefillSummary
            ? t(
                "Faster than time by {percent}%, may run out early · ~{restore}% refills in {duration}",
                {
                  percent: ahead,
                  restore: nextRefill.restoresPercent,
                  duration: refillDuration,
                },
              )
            : t("Faster than time by {percent}%, may run out early", { percent: ahead })}
        </p>
      ) : showRefillSummary ? (
        <p className="text-2xs leading-snug text-muted-foreground">
          {t("Next refill of ~{restore}% in {duration}", {
            restore: nextRefill.restoresPercent,
            duration: refillDuration,
          })}
        </p>
      ) : null}

      {showAccountRows ? (
        <div className="flex flex-col gap-1.5 pt-0.5">
          <button
            type="button"
            data-quota-accounts-toggle=""
            aria-expanded={accountsExpanded}
            onClick={() => {
              if (accountsExpanded) segmentPopover?.close();
              setAccountsExpanded((current) => !current);
            }}
            className="-ms-1.5 inline-flex min-h-7 w-fit cursor-pointer items-center gap-1 rounded-md px-1.5 text-xs font-medium text-muted-foreground outline-none transition-[background-color,color,transform] duration-150 ease-out hover:bg-accent/65 hover:text-foreground active:scale-[0.98] focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:min-h-9 motion-reduce:transition-colors motion-reduce:active:scale-100"
          >
            <ChevronRightIcon
              aria-hidden
              className={cn(
                "size-3.5 shrink-0 transition-transform duration-180 ease-out motion-reduce:transition-none",
                accountsExpanded && "rotate-90",
              )}
            />
            <span>
              {accountsExpanded
                ? accountCount === 1
                  ? t("Hide 1 account")
                  : t("Hide {count} accounts", { count: accountCount })
                : accountCount === 1
                  ? t("Show 1 account")
                  : t("Show {count} accounts", { count: accountCount })}
            </span>
          </button>
          {accountsExpanded ? <PoolBar pool={pool} now={now} /> : null}
        </div>
      ) : null}
      {description ? <p className="text-2xs text-muted-foreground">{description}</p> : null}
    </div>
  );
}
function formatLimitPercent(n: number) {
  return `${Math.round(n)}%`;
}

function PoolResetButton({
  account,
  now,
  showAccountName = false,
}: {
  readonly account: LimitAccount & { redeem: NonNullable<LimitAccount["redeem"]> };
  readonly now: number;
  readonly showAccountName?: boolean;
}) {
  const uiText = useUiText();
  const redeem = useResetCredit(
    account.redeem.environmentId,
    account.limits.resetCredits?.availableCount,
  );
  const credits = account.limits.resetCredits;
  const choices = credits ? resetCreditChoices(credits, account.redeem.input, now) : [];
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      {showAccountName ? (
        <AccountName account={account} className="min-w-0 truncate font-medium text-foreground" />
      ) : null}
      <span>
        {uiText("{count} reset credits available", { count: credits?.availableCount ?? 0 })}
      </span>
      <Button
        size="xs"
        variant="outline"
        disabled={
          redeem.busy || !redeem.canManageProviders || !choices.some((c) => c.availableCount > 0)
        }
        onClick={() => {
          const first = choices.find((c) => c.availableCount > 0);
          if (first) redeem.confirm(first);
        }}
      >
        {redeem.busy ? uiText("Using…") : uiText("Use reset now")}
      </Button>
      {redeem.status ? <span role="status">{redeem.status}</span> : null}
      <ResetCreditDialog
        open={redeem.confirming}
        onOpenChange={redeem.setConfirming}
        choice={redeem.choice}
        choices={choices}
        onChoice={redeem.confirm}
        credits={credits}
        windows={account.limits.windows}
        provider={
          account.displayName ?? providerClients.get(account.driver)?.label ?? account.driver
        }
        now={now}
        onConfirm={() => void redeem.redeem()}
        disabled={redeem.busy || !redeem.canManageProviders}
      />
    </div>
  );
}
function choiceScope(
  optionLabel: string | undefined,
  affected: readonly { readonly kind: string }[],
): ResetCardScope {
  if (optionLabel === "Weekly reset" || optionLabel === "Full reset") return "weekly";
  if (optionLabel === "5-hour reset") return "session";
  if (affected.some((w) => w.kind === "weekly")) return "weekly";
  if (affected.some((w) => w.kind === "session")) return "session";
  return "other";
}

function formatTimingStamp(at: number, now: number): string {
  const stamp = new Date(at);
  const today = new Date(now);
  const day =
    stamp.toLocaleDateString(readUiLocale()) === today.toLocaleDateString(readUiLocale())
      ? copy("Today")
      : stamp.toLocaleDateString(readUiLocale(), { weekday: "short" });
  const time = stamp.toLocaleTimeString(readUiLocale(), {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  return `${day} ${time}`;
}

function PoolResetTray({
  pool,
  health,
  title,
  account,
  now,
  selectedKey,
  onSelectKey,
  onClose,
}: {
  readonly pool: LimitPool;
  readonly health: PoolHealth | undefined;
  readonly title: string;
  readonly account: LimitAccount & { redeem: NonNullable<LimitAccount["redeem"]> };
  readonly now: number;
  readonly selectedKey: string | null;
  readonly onSelectKey: (key: string) => void;
  readonly onClose: () => void;
}) {
  const uiText = useUiText();
  const [confirmingKey, setConfirmingKey] = useState<string | null>(null);
  const credits = account.limits.resetCredits;
  const choices = credits ? resetCreditChoices(credits, account.redeem.input, now) : [];
  const availableChoices = choices.filter((c) => c.availableCount > 0);
  const cardsMeta = availableChoices.map((choice) => {
    const option = credits?.options?.find((o) => o.creditId === choice.key);
    const affected = resetAffectedWindows(choice, credits, account.limits.windows);
    const scope = choiceScope(option?.label, affected);
    const rawExpiry = option?.expiresAt ?? credits?.nextExpiresAt;
    const expiresAt =
      rawExpiry && Number.isFinite(Date.parse(rawExpiry)) ? Date.parse(rawExpiry) : null;
    const expiresDays =
      expiresAt !== null ? Math.max(0, Math.ceil((expiresAt - now) / 86_400_000)) : null;
    const label = resetEffectLabel(option?.label ?? choice.actionLabel);
    return { choice, option, affected, scope, rawExpiry, expiresAt, expiresDays, label };
  });
  const advice = resetAdvice({
    cards: cardsMeta.map((m) => ({
      key: m.choice.key,
      scope: m.scope,
      expiresAt: m.expiresAt,
      count: m.choice.availableCount,
    })),
    gapMs: health?.gapMs ?? null,
    remaining: health?.lowest ?? null,
    now,
  });
  const selectedMeta =
    cardsMeta.find((m) => m.choice.key === selectedKey) ??
    cardsMeta.find((m) => m.choice.key === advice.bestKey) ??
    cardsMeta[0] ??
    null;
  const selected = selectedMeta?.choice ?? null;
  const redeem = useResetCredit(account.redeem.environmentId, credits?.availableCount);
  const preview = selectedMeta
    ? resetPreviewOutcome(selectedMeta.scope, health?.gapMs ?? null)
    : null;
  const totalCount = credits?.availableCount ?? 0;
  const plan = quotaPlanLabel(
    health?.plans.join(" / ") || formatProviderPlanName(account.plan) || "",
    uiText,
  );

  const previewSummary = (() => {
    if (!preview || !selectedMeta) return null;
    if (preview.kind === "weekly-gap") {
      return uiText("Preview: {label} fills the dry gap before reset", {
        label: selectedMeta.label,
      });
    }
    if (preview.kind === "session-gap") {
      return uiText("Preview: refills 5-hour window only; weekly gap stays");
    }
    return uiText("Preview: refills {count} quota window(s) to 100%", {
      count: Math.max(1, selectedMeta.affected.length),
    });
  })();

  const adviceTone = advice.kind === "gap" ? "urgent" : advice.kind === "calm" ? "calm" : "";
  const timingNodes: Array<{ readonly text: string; readonly best: boolean }> = (() => {
    const resetStamp = health?.gapResetAt ? formatTimingStamp(health.gapResetAt, now) : null;
    const runOutStamp = health?.gapRunOutAt ? formatTimingStamp(health.gapRunOutAt, now) : null;
    if (advice.kind === "gap") {
      return [
        { text: uiText("Use now (best value)"), best: true },
        ...(runOutStamp
          ? [{ text: uiText("Est. run-out · {time}", { time: runOutStamp }), best: false }]
          : []),
        ...(resetStamp
          ? [{ text: uiText("Natural reset · {time}", { time: resetStamp }), best: false }]
          : []),
      ];
    }
    if (advice.kind === "expiring") {
      return [
        { text: uiText("Now (not urgent)"), best: false },
        { text: uiText("Before heavy load (recommended)"), best: true },
        ...(advice.soonestDays !== null
          ? [
              {
                text: uiText("Card expires · in {days}d", { days: advice.soonestDays }),
                best: false,
              },
            ]
          : []),
      ];
    }
    return [
      { text: uiText("Now (early)"), best: false },
      { text: uiText("Below 15% or 5h limit (recommended)"), best: true },
      ...(resetStamp
        ? [{ text: uiText("Natural reset · {time}", { time: resetStamp }), best: false }]
        : []),
    ];
  })();

  return (
    <div
      data-usage-reset-tray
      data-lv9="rc-tray"
      role="region"
      aria-label={uiText("{provider} · Reset credits", { provider: title })}
    >
      <div data-lv9="rc-tray-head">
        <span data-lv9="logo-slot">
          <ProviderInstanceIcon
            driverKind={pool.driver}
            displayName={title}
            className="size-3.5"
            iconClassName="size-3.5"
          />
        </span>
        <b>{uiText("{provider} · Reset credits", { provider: title })}</b>
        <span data-lv9="badge muted">
          {plan
            ? uiText("Matched by {plan} · {count} left", { plan, count: totalCount })
            : uiText("{count} remaining", { count: totalCount })}
        </span>
        {previewSummary && preview ? (
          <span data-lv9={preview.fillsGap ? "badge ok" : "badge muted"}>{previewSummary}</span>
        ) : null}
        <span data-lv9="sp" />
        <button
          type="button"
          data-lv9="chip-btn"
          onClick={() => {
            setConfirmingKey(null);
            onClose();
          }}
        >
          {uiText("Collapse")}
        </button>
      </div>

      <div data-lv9={adviceTone ? `rc-advice ${adviceTone}` : "rc-advice"}>
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9Z" />
        </svg>
        <div>
          {advice.kind === "gap"
            ? uiText(
                "Recommended now: quota may run out before natural reset. Spending one credit bridges the gap.",
              )
            : advice.kind === "expiring"
              ? uiText(
                  "A reset credit expires in {days} day(s). Use it before heavy work so it does not go to waste.",
                  { days: advice.soonestDays ?? 0 },
                )
              : uiText(
                  "Balance is still healthy (≥{percent}%). Waiting until quota drops lower makes this credit go further.",
                  { percent: Math.round(health?.lowest ?? 50) },
                )}
        </div>
      </div>

      <div data-lv9="rc-cards-grid">
        {cardsMeta.map((meta) => {
          const isSelected = selected?.key === meta.choice.key;
          const isRecommended = meta.choice.key === advice.bestKey;
          const expiryDate = resetExpiry(meta.rawExpiry);
          const soon = meta.expiresDays !== null && meta.expiresDays <= 4;
          const scopeLabel =
            meta.scope === "session"
              ? uiText("5h window")
              : meta.scope === "weekly"
                ? uiText("Weekly 100%")
                : uiText("All windows");
          return (
            <button
              key={meta.choice.key}
              type="button"
              data-lv9={isSelected ? "rc-card sel" : "rc-card"}
              data-pick-card={meta.choice.key}
              data-selected={isSelected || undefined}
              onClick={() => {
                setConfirmingKey(null);
                onSelectKey(meta.choice.key);
              }}
            >
              <div data-lv9="rc-card-top">
                <span data-lv9="rc-card-title">
                  <TicketIcon aria-hidden="true" />
                  <span>{meta.label}</span>
                </span>
                <span data-lv9="rc-card-badges">
                  {isRecommended ? (
                    <span data-lv9={advice.kind === "gap" ? "badge warn" : "badge ok"}>
                      {advice.kind === "gap" ? uiText("Top pick") : uiText("Best match")}
                    </span>
                  ) : null}
                  <span data-lv9="badge muted num">×{meta.choice.availableCount}</span>
                </span>
              </div>
              <div data-lv9="rc-card-desc">
                {meta.affected.length > 0
                  ? meta.affected
                      .map(
                        (w) =>
                          `${quotaWindowLabel(w.label, readUiLocale() === "zh-CN")} ${remainingPercent(w)}% → 100%`,
                      )
                      .join(" · ")
                  : meta.choice.confirmDescription}
              </div>
              <div data-lv9="rc-card-meta">
                <span data-lv9={soon ? "rc-exp soon" : "rc-exp"}>
                  {meta.expiresDays !== null
                    ? uiText("Expires in {days}d ({date})", {
                        days: meta.expiresDays,
                        date: expiryDate,
                      })
                    : uiText("Earliest expiry {date}", { date: expiryDate })}
                </span>
                <span>{scopeLabel}</span>
              </div>
            </button>
          );
        })}
      </div>

      <div data-lv9="rc-foot">
        {redeem.status ? (
          <span role="status" className="text-xs text-muted-foreground">
            {redeem.status}
          </span>
        ) : (
          <div data-lv9="rc-timing">
            <span data-lv9="rc-timing-lead">
              <ClockIcon aria-hidden="true" />
              <span>{uiText("Timing")}</span>
            </span>
            {timingNodes.map((node, index) => (
              <Fragment key={node.text}>
                {index > 0 ? <span data-lv9="rc-arrow">→</span> : null}
                <span data-lv9={node.best ? "rc-node best" : "rc-node"}>{node.text}</span>
              </Fragment>
            ))}
          </div>
        )}
        {selected && selectedMeta ? (
          confirmingKey === selected.key ? (
            <div data-lv9="rc-confirm-bar">
              <span>
                {uiText("Confirm spending 1 {label}? This cannot be undone.", {
                  label: selectedMeta.label,
                })}
              </span>
              <button type="button" data-lv9="chip-btn" onClick={() => setConfirmingKey(null)}>
                {uiText("Cancel")}
              </button>
              <button
                type="button"
                data-lv9="rc-btn-danger"
                disabled={redeem.busy || !redeem.canManageProviders}
                onClick={() => {
                  setConfirmingKey(null);
                  void redeem.redeemChoice(selected);
                }}
              >
                {redeem.busy ? uiText("Using…") : uiText("Confirm reset now")}
              </button>
            </div>
          ) : (
            <button
              type="button"
              data-lv9="rc-btn-primary"
              disabled={redeem.busy || !redeem.canManageProviders}
              onClick={() => setConfirmingKey(selected.key)}
            >
              <TicketIcon aria-hidden="true" />
              <span>{uiText("Use {label}", { label: selectedMeta.label })}</span>
            </button>
          )
        ) : null}
      </div>
    </div>
  );
}

/**
 * V14: a limit card the user can drag within the grid (after a 6px move, so clicks still work).
 * The others slide aside with the spring; Esc cancels; ⌥← / ⌥→ moves it from the keyboard.
 */
function SortableLimitCard({
  id,
  onStep,
  children,
}: {
  readonly id: string;
  readonly onStep: (delta: -1 | 1) => void;
  readonly children: React.ReactNode;
}) {
  const { setNodeRef, listeners, transform, transition, isDragging } = useSortable({
    id,
    transition: { duration: 280, easing: "cubic-bezier(0.3, 0.7, 0.2, 1)" },
  });
  return (
    <div
      ref={setNodeRef}
      data-limit-sortable={id}
      data-dragging={isDragging || undefined}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      {...listeners}
      onKeyDown={(event) => {
        if (!event.altKey || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
        event.preventDefault();
        onStep(event.key === "ArrowLeft" ? -1 : 1);
      }}
    >
      {children}
    </div>
  );
}

function readCodexPoolSettings(
  presentations: Parameters<typeof collectLimitAccounts>[0],
): Pick<ServerSettings, "codexQuotaPoolEnabled" | "codexQuotaPoolThreshold"> {
  for (const presentation of presentations.values()) {
    const serverConfig = presentation.serverConfig as
      | (NonNullable<typeof presentation.serverConfig> & {
          readonly settings?: Pick<
            ServerSettings,
            "codexQuotaPoolEnabled" | "codexQuotaPoolThreshold"
          >;
        })
      | null;
    if (!serverConfig?.providers.some(isCodexQuotaPoolEligibleProvider)) {
      continue;
    }
    if (serverConfig.settings) {
      return {
        codexQuotaPoolEnabled:
          serverConfig.settings.codexQuotaPoolEnabled ??
          DEFAULT_SERVER_SETTINGS.codexQuotaPoolEnabled,
        codexQuotaPoolThreshold:
          serverConfig.settings.codexQuotaPoolThreshold ??
          DEFAULT_SERVER_SETTINGS.codexQuotaPoolThreshold,
      };
    }
  }
  return {
    codexQuotaPoolEnabled: DEFAULT_SERVER_SETTINGS.codexQuotaPoolEnabled,
    codexQuotaPoolThreshold: DEFAULT_SERVER_SETTINGS.codexQuotaPoolThreshold,
  };
}

function PoolSection({
  pool,
  presentations,
  health,
  title,
  now,
  highlighted,
  flashHighlighted,
  resetTrayOpen,
  onToggleResetTray,
  onHoverStart,
  onHoverEnd,
  previewAffectedWindowIds,
}: {
  readonly pool: LimitPool;
  readonly presentations: Parameters<typeof collectLimitAccounts>[0];
  readonly health?: PoolHealth | undefined;
  readonly title: string;
  readonly now: number;
  readonly highlighted?: boolean;
  readonly flashHighlighted?: boolean;
  readonly resetTrayOpen?: boolean;
  readonly onToggleResetTray?: () => void;
  readonly onHoverStart?: (() => void) | undefined;
  readonly onHoverEnd?: (() => void) | undefined;
  readonly previewAffectedWindowIds?: ReadonlySet<string> | undefined;
}) {
  const uiText = useUiText();
  const { t } = useQuotaPanelText();
  const codexT = useCodexSwitchText();
  const apple = useAppleMaterialTheme();
  const [unavailableExpanded, setUnavailableExpanded] = useState(false);
  const label =
    !apple && pool.driver === "antigravity" && title === "Antigravity"
      ? `${title} (Gemini)`
      : title;
  const driverLabel = providerClients.get(pool.driver)?.label ?? String(pool.driver);
  const fullLabel =
    pool.id === undefined || label === driverLabel ? label : `${label} · ${driverLabel}`;
  const windows = t3LimitWindows(pool);
  const poolStale = pool.accounts.some((account) => quotaReadingStale(account.limits, now));
  const unavailableAccounts = collectUnavailablePoolAccounts(pool, presentations);
  const codexPoolSettings = pool.driver === "codex" ? readCodexPoolSettings(presentations) : null;
  const totalAccountCount = pool.accounts.length + unavailableAccounts.length;
  const usableAccountCount = pool.accounts.length;
  const isCodexMultiAccount = pool.driver === "codex" && totalAccountCount >= 2;
  const codexPoolPill =
    isCodexMultiAccount && codexPoolSettings
      ? codexPoolSettings.codexQuotaPoolEnabled
        ? codexPoolSettings.codexQuotaPoolThreshold === 100
          ? `${codexT("Smart switch")} · ${codexT("When quota runs out")}`
          : `${codexT("Smart switch")} · ${codexPoolSettings.codexQuotaPoolThreshold}%`
        : `${codexT("Smart switch")} · ${codexT("Off")}`
      : null;
  const blockedAccounts =
    unavailableAccounts.length > 0 ? (
      <div className="space-y-0.5">
        {unavailableAccounts.map((account) => {
          const identity = formatQuotaAccountIdentity({
            displayName: account.displayName,
            email: account.email,
            plan: account.plan,
            driverLabel,
            fallbackKey: account.key,
          });
          return (
            <div
              key={account.key}
              className="flex items-center gap-1.5 rounded-md px-1.5 py-1 text-xs opacity-60"
            >
              <span className="size-1.5 shrink-0 rounded-full bg-muted-foreground/50" aria-hidden />
              <span className="min-w-0 truncate font-medium text-foreground">{identity.name}</span>
              {identity.plan ? <span className="quota-plan-tag">{identity.plan}</span> : null}
              <span
                className={cn(
                  "ml-auto shrink-0 text-2xs font-medium",
                  account.reason.severity === "error"
                    ? "text-destructive-foreground"
                    : "text-muted-foreground",
                )}
              >
                {t(account.reason.key)}
              </span>
            </div>
          );
        })}
      </div>
    ) : null;
  const state = pooledQuotaForecastState(windows, now);
  const stateBadgeClass =
    state === "early"
      ? "bg-error-surface text-destructive-foreground"
      : state === "tight"
        ? "bg-warning-surface text-warning-foreground"
        : "bg-success/12 text-success-foreground";
  const totalCredits = pool.accounts.reduce(
    (sum, account) =>
      sum + (account.redeem ? (account.limits.resetCredits?.availableCount ?? 0) : 0),
    0,
  );
  const recommendReset = Boolean(
    !resetTrayOpen &&
    (health?.gapMs !== null ? (health?.gapMs ?? 0) > 0.35 * 86_400_000 : state === "early"),
  );
  if (apple)
    return (
      <section
        data-usage-card
        className="usage-limit-ring-card"
        data-highlighted={highlighted || undefined}
        id={`usage-limit-${limitPoolId(pool)}`}
      >
        <UsageLimitRings
          pool={pool}
          poolId={limitPoolId(pool)}
          now={now}
          label={label}
          fullLabel={fullLabel}
          flashHighlighted={flashHighlighted}
          runsOutToday={health?.runsOutToday ?? false}
          gapMs={health?.gapMs ?? null}
          onHoverStart={onHoverStart}
          onHoverEnd={onHoverEnd}
          previewAffectedWindowIds={previewAffectedWindowIds}
          blockedAccounts={blockedAccounts}
        >
          {totalCredits > 0 && onToggleResetTray ? (
            <button
              type="button"
              data-lv9={
                resetTrayOpen ? "rc-pill open" : recommendReset ? "rc-pill recommend" : "rc-pill"
              }
              data-open={resetTrayOpen || undefined}
              data-recommend={recommendReset || undefined}
              onClick={(event) => {
                event.stopPropagation();
                onToggleResetTray();
              }}
            >
              <TicketIcon aria-hidden="true" />
              <span data-lv9="num">{uiText("Reset ×{count}", { count: totalCredits })}</span>
              {recommendReset ? (
                <>
                  <span data-lv9="rc-dot" aria-hidden="true" />
                  <span data-lv9="rc-suggest">{uiText("Suggested now")}</span>
                </>
              ) : null}
            </button>
          ) : null}
        </UsageLimitRings>
      </section>
    );
  return (
    <section
      data-usage-card
      id={`usage-limit-${limitPoolId(pool)}`}
      className="flex flex-col gap-3 rounded-xl border border-border/70 bg-card p-4 text-card-foreground"
    >
      <div className="flex flex-col gap-1.5">
        <h2 className="flex items-center gap-2 text-sm font-semibold tracking-tight text-foreground">
          <ProviderInstanceIcon
            driverKind={pool.driver}
            displayName={label}
            indicatorBackground="var(--background)"
            className="size-5 shrink-0"
            iconClassName="size-4 text-foreground/80"
          />
          <Tooltip>
            <TooltipTrigger render={<span className="min-w-0 truncate" />}>{label}</TooltipTrigger>
            <TooltipPopup data-usage-portal side="top">
              {fullLabel}
            </TooltipPopup>
          </Tooltip>
          {windows.length > 0 && !poolStale ? (
            <span
              className={cn(
                "ml-auto shrink-0 rounded-full px-2 py-0.5 text-2xs font-medium",
                stateBadgeClass,
              )}
            >
              {copy(quotaStateText[state])}
            </span>
          ) : null}
        </h2>
        {codexPoolPill || totalAccountCount >= 2 ? (
          <div className="flex flex-wrap items-center gap-1.5 pl-7">
            {codexPoolPill ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-muted/65 px-2 py-0.5 text-2xs font-medium text-muted-foreground">
                <ArrowLeftRightIcon
                  aria-hidden
                  className={cn(
                    "size-2.5 shrink-0",
                    codexPoolSettings?.codexQuotaPoolEnabled
                      ? "text-primary"
                      : "text-muted-foreground",
                  )}
                />
                <span>{codexPoolPill}</span>
              </span>
            ) : null}
            {totalAccountCount >= 2 ? (
              <span className="rounded-full bg-muted/65 px-2 py-0.5 text-2xs font-medium text-muted-foreground tabular-nums">
                {unavailableAccounts.length > 0 || isCodexMultiAccount
                  ? `${usableAccountCount}/${totalAccountCount}`
                  : uiText("{count} accounts", { count: totalAccountCount })}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
      {pool.accounts.map((account) =>
        account.redeem &&
        (account.limits.resetCredits?.availableCount ?? 0) > 0 &&
        (pool.driver !== "codex" ||
          !windows.some((window) =>
            window.members.some((member) => member.account === account),
          )) ? (
          <PoolResetButton
            key={account.key}
            account={{ ...account, redeem: account.redeem }}
            now={now}
            showAccountName={pool.accounts.length > 1}
          />
        ) : null,
      )}
      {windows.length > 0 ? (
        <div className="flex flex-col gap-2.5 rounded-lg bg-muted/30 p-3">
          {windows.map((window, windowIndex) => {
            const details =
              pool.driver === "cursor" ? cursorUsageWindowDetails(window.id, pool) : undefined;
            return (
              <PoolWindowCard
                key={`${window.kind}:${window.id}`}
                pool={window}
                now={now}
                label={details?.label}
                description={details?.description}
                stale={poolStale}
                windowIndex={windowIndex}
              />
            );
          })}
        </div>
      ) : null}
      {unavailableAccounts.length > 0 ? (
        <div
          className={cn(
            "flex min-w-0 flex-col gap-1.5",
            windows.length > 0 && "border-t border-border/50 pt-2.5",
          )}
          role="group"
          aria-label={t("Unavailable accounts")}
        >
          {windows.length > 0 ? (
            <button
              type="button"
              data-quota-unavailable-toggle=""
              aria-expanded={unavailableExpanded}
              onClick={() => setUnavailableExpanded((current) => !current)}
              className="-ms-1.5 inline-flex min-h-7 w-fit cursor-pointer items-center gap-1 rounded-md px-1.5 text-xs font-medium text-muted-foreground outline-none transition-[background-color,color,transform] duration-150 ease-out hover:bg-accent/65 hover:text-foreground active:scale-[0.98] focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:min-h-9 motion-reduce:transition-colors motion-reduce:active:scale-100"
            >
              <ChevronRightIcon
                aria-hidden
                className={cn(
                  "size-3.5 shrink-0 transition-transform duration-180 ease-out motion-reduce:transition-none",
                  unavailableExpanded && "rotate-90",
                )}
              />
              <span>
                {unavailableExpanded
                  ? unavailableAccounts.length === 1
                    ? t("Hide 1 unavailable account")
                    : t("Hide {count} unavailable accounts", { count: unavailableAccounts.length })
                  : unavailableAccounts.length === 1
                    ? t("Show 1 unavailable account")
                    : t("Show {count} unavailable accounts", { count: unavailableAccounts.length })}
              </span>
            </button>
          ) : null}
          {windows.length === 0 || unavailableExpanded ? (
            <div className="quota-account-list min-w-0">
              {unavailableAccounts.map((account, index) => (
                <UnavailableAccountRow
                  key={account.key}
                  displayName={account.displayName}
                  email={account.email}
                  plan={account.plan}
                  driverLabel={driverLabel}
                  fallbackKey={account.key}
                  reason={account.reason}
                  index={index}
                  t={t}
                />
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
/** 限额页结论：找出本周用得比时间快最多的一家（真实读数），给出用完与重置时间。 */
function limitsHeadline(
  pools: ReturnType<typeof collectLimitPools>,
  titles: ReadonlyMap<string, string>,
  now: number,
): { readonly lead: string; readonly figure?: string; readonly detail: string } | null {
  const fmt = (at: number) => {
    const date = new Date(at);
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);
    const days = Math.floor((date.getTime() - today.getTime()) / 86_400_000);
    const time = date.toLocaleTimeString(readUiLocale(), {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    const day =
      days === 0
        ? copy("Today")
        : days === 1
          ? copy("Tomorrow")
          : date.toLocaleDateString(readUiLocale(), { weekday: "short" });
    return `${day} ${time}`;
  };
  let best: {
    label: string;
    ahead: number;
    runOutAt: number | null;
    resetAt: number | null;
    elapsedHours: number;
  } | null = null;
  for (const pool of pools) {
    const label = titles.get(limitPoolId(pool)) ?? String(pool.driver);
    for (const group of t3LimitWindows(pool)) {
      if (group.kind !== "weekly") continue;
      const window = pooledForecastWindow(group, now);
      if (!window) continue;
      const resetAt = window.resetsAt ? Date.parse(window.resetsAt) : Number.NaN;
      if (Number.isFinite(resetAt) && resetAt <= now) continue;
      const { elapsed } = quotaForecast(window, now);
      const earlyRunout = quotaEarlyRunout(window, now);
      if (elapsed === null || elapsed <= 0.05) continue;
      const ahead = window.usedPercent - elapsed * 100;

      if (best === null || ahead > best.ahead) {
        best = {
          label,
          ahead,
          runOutAt: earlyRunout?.runOutAt ?? null,
          resetAt: Number.isFinite(resetAt) ? resetAt : null,
          elapsedHours: Math.max(1, Math.round((elapsed * (window.windowDurationMins ?? 0)) / 60)),
        };
      }
    }
  }
  if (best === null) return null;
  const detail = quotaPanelText("Based on average usage over the last {hours} hours", {
    hours: best.elapsedHours,
  });
  if (best.runOutAt !== null && best.resetAt !== null)
    return {
      lead: copy("At this pace, {provider} runs out at {runOut} and resets at {reset}", {
        provider: best.label,
        runOut: fmt(best.runOutAt),
        reset: fmt(best.resetAt),
      }),
      detail,
    };
  return { lead: copy("Weekly quota is on track"), detail };
}

// Claude logins are separate subscriptions; averaging them hides which one is nearly spent.
const SEPARATE_LIMIT_DRIVERS = [ProviderDriverKind.make("claudeAgent")];

function qtSourceLabel(t: QuotaPanelTranslator): string {
  return t("Quota");
}

function HttpQuotaSourceCard({
  source,
  now,
}: {
  readonly source: ReturnType<typeof collectHttpQuotaSources>[number];
  readonly now: number;
}) {
  const uiText = useUiText();
  const messages = useMessages();
  const { locale, t } = useQuotaPanelText();
  const formattingLocale = useFormattingLocale();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const [expanded, setExpanded] = useState(false);
  const quotaAccounts = source.quotaAccounts ?? [];
  const { summary, creditWindows } = buildHttpQuotaSourceCardModel(
    source,
    formattingLocale,
    messages,
  );
  const multiAccount = quotaAccounts.length >= 2;
  const showReadings = !creditWindows || expanded;

  const summaryWindows = (() => {
    if (creditWindows) {
      return creditWindows.map(({ window, ...reading }) => ({
        ...reading,
        resetsIn: formatQuotaResetCountdown(window, now, t, "header"),
      }));
    }
    const groups = new Map<
      string,
      {
        readonly key: string;
        readonly label: string;
        readonly percents: number[];
        soonestWindow: ServerProviderUsageWindow;
        soonestResetAt: number;
      }
    >();
    for (const account of quotaAccounts) {
      for (const window of account.windows) {
        const key = `${window.kind}:${window.id}`;
        const remaining = remainingPercent(window);
        const resetAt = window.resetsAt ? Date.parse(window.resetsAt) : Number.POSITIVE_INFINITY;
        const normalizedReset =
          Number.isFinite(resetAt) && resetAt > now ? resetAt : Number.POSITIVE_INFINITY;
        const existing = groups.get(key);
        if (existing) {
          existing.percents.push(remaining);
          if (normalizedReset < existing.soonestResetAt) {
            existing.soonestResetAt = normalizedReset;
            existing.soonestWindow = window;
          }
        } else {
          groups.set(key, {
            key,
            label:
              quotaWindowDisplayTitle(window, undefined, locale, t) ??
              quotaWindowLabel(window.label, locale === "zh-CN"),
            percents: [remaining],
            soonestWindow: window,
            soonestResetAt: normalizedReset,
          });
        }
      }
    }
    return [...groups.values()].map((group) => ({
      key: group.key,
      label: group.label,
      remaining: Math.round(
        group.percents.reduce((sum, value) => sum + value, 0) / group.percents.length,
      ),
      resetsIn: formatQuotaResetCountdown(group.soonestWindow, now, t, "header"),
      balanceLabel: undefined,
    }));
  })();

  return (
    <section
      data-usage-card
      className="flex flex-col gap-3 rounded-xl border border-border/70 bg-card p-4 text-card-foreground"
    >
      {creditWindows ? (
        <h2>
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
            className="flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-sm text-start outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:min-h-11"
          >
            <GlobeIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
              <span className="text-sm font-semibold text-foreground">{source.label}</span>
              <span className="text-xs text-muted-foreground tabular-nums">{summary}</span>
            </span>
            <ChevronRightIcon
              className={cn("size-4 shrink-0 text-muted-foreground", expanded && "rotate-90")}
              aria-hidden
            />
          </button>
        </h2>
      ) : (
        <h2 className="flex items-center gap-2 text-sm font-semibold tracking-tight text-foreground">
          <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-md bg-muted/70 text-muted-foreground">
            <GlobeIcon className="size-3.5" aria-hidden />
          </span>
          <span className="min-w-0 truncate">{source.label}</span>
          {summary ? (
            <span className="shrink-0 text-2xs font-medium text-muted-foreground tabular-nums">
              {summary}
            </span>
          ) : null}
          <span className="ml-auto shrink-0 rounded-full bg-muted/65 px-2 py-0.5 text-2xs font-medium text-muted-foreground tabular-nums">
            {multiAccount
              ? uiText("{count} accounts", { count: quotaAccounts.length })
              : qtSourceLabel(t)}
          </span>
        </h2>
      )}
      {showReadings ? (
        <time
          dateTime={source.checkedAt}
          className="-mt-1 text-2xs text-muted-foreground tabular-nums"
        >
          {uiText("Last checked")} · {formatDateTimeTimestamp(source.checkedAt, timestampFormat)}
        </time>
      ) : null}

      {showReadings && summaryWindows.length > 0 ? (
        <div className="flex flex-col gap-2.5 rounded-lg bg-muted/30 p-3">
          {summaryWindows.map((window, index) => {
            const tone = quotaRemainingTone(window.remaining);
            return (
              <div
                key={window.key}
                className="flex flex-col gap-1.5 border-t border-border/45 pt-2.5 first-of-type:border-t-0 first-of-type:pt-0"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    <span className="truncate text-xs font-medium text-foreground">
                      {window.label}
                    </span>
                    {window.resetsIn ? (
                      <span className="shrink-0 text-2xs whitespace-nowrap text-muted-foreground tabular-nums">
                        {window.resetsIn}
                      </span>
                    ) : null}
                  </div>
                  <strong
                    className={cn(
                      "shrink-0 text-sm leading-none font-semibold tabular-nums",
                      TONE_TEXT_CLASS[tone],
                    )}
                  >
                    {window.balanceLabel ?? `${window.remaining}%`}
                  </strong>
                </div>
                <div
                  className="quota-window-track"
                  role="progressbar"
                  aria-label={t("{percent}% remaining", { percent: window.remaining })}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={window.remaining}
                  aria-valuetext={window.balanceLabel}
                >
                  <span
                    className={cn("quota-bar-fill", TONE_BAR_CLASS[tone])}
                    style={
                      {
                        width: window.remaining > 0 ? `max(4px, ${window.remaining}%)` : "0%",
                        "--quota-bar-delay": `${40 + Math.min(index, 7) * 45}ms`,
                      } as CSSProperties
                    }
                  />
                </div>
              </div>
            );
          })}
        </div>
      ) : showReadings && source.error ? (
        <p className="text-xs text-muted-foreground">
          {uiText("Quota read failed")} · {formatUsageErrorForClient(source.error, messages)}
        </p>
      ) : null}

      {multiAccount ? (
        <div className="flex flex-col gap-1.5">
          <button
            type="button"
            data-quota-accounts-toggle=""
            aria-expanded={expanded}
            onClick={() => setExpanded((current) => !current)}
            className="-ms-1.5 inline-flex min-h-7 w-fit cursor-pointer items-center gap-1 rounded-md px-1.5 text-xs font-medium text-muted-foreground outline-none transition-[background-color,color,transform] duration-150 ease-out hover:bg-accent/65 hover:text-foreground active:scale-[0.98] focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:min-h-9 motion-reduce:transition-colors motion-reduce:active:scale-100"
          >
            <ChevronRightIcon
              aria-hidden
              className={cn(
                "size-3.5 shrink-0 transition-transform duration-180 ease-out motion-reduce:transition-none",
                expanded && "rotate-90",
              )}
            />
            <span>
              {expanded
                ? t("Hide {count} accounts", { count: quotaAccounts.length })
                : t("Show {count} accounts", { count: quotaAccounts.length })}
            </span>
          </button>
          {expanded ? (
            <div className="flex flex-col gap-1.5">
              {quotaAccounts.map((account) => {
                const minRemaining =
                  account.windows.length > 0
                    ? Math.min(...account.windows.map((window) => remainingPercent(window)))
                    : null;
                const dotTone = quotaRemainingTone(minRemaining);
                return (
                  <div
                    key={account.id}
                    className="flex flex-col gap-1.5 rounded-lg border border-border/50 bg-muted/20 px-2.5 py-2"
                  >
                    <div className="flex items-center gap-1.5">
                      <span
                        className={cn("size-1.5 shrink-0 rounded-full", TONE_DOT_CLASS[dotTone])}
                        aria-hidden
                      />
                      <span className="min-w-0 truncate text-xs font-medium text-foreground">
                        {account.label}
                      </span>
                    </div>
                    {account.windows.map((window) => {
                      const remaining = remainingPercent(window);
                      const tone = quotaRemainingTone(remaining);
                      const reset = formatQuotaResetCountdown(window, now, t, "row");
                      return (
                        <div
                          key={`${window.kind}:${window.id}`}
                          className="flex items-center gap-2 pl-3 text-2xs tabular-nums"
                        >
                          <span className="w-16 shrink-0 truncate text-muted-foreground">
                            {quotaWindowDisplayTitle(window, undefined, locale, t) ??
                              quotaWindowLabel(window.label, locale === "zh-CN")}
                          </span>
                          <span className="quota-account-track quota-account-track-fluid">
                            <span
                              className={cn("quota-account-fill", TONE_BAR_CLASS[tone])}
                              style={{
                                width: remaining > 0 ? `max(3px, ${remaining}%)` : "0%",
                              }}
                            />
                          </span>
                          <span
                            className={cn(
                              "w-8 shrink-0 text-right font-semibold",
                              TONE_TEXT_CLASS[tone],
                            )}
                          >
                            {remaining}%
                          </span>
                          {reset ? (
                            <span className="shrink-0 text-right whitespace-nowrap text-muted-foreground">
                              {reset}
                            </span>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

export function HttpQuotaSourceCards({
  sources,
  now,
}: {
  readonly sources: ReturnType<typeof collectHttpQuotaSources>;
  readonly now: number;
}) {
  return sources.map((source) => (
    <HttpQuotaSourceCard key={source.key} source={source} now={now} />
  ));
}

export function UsageLimitsPooled({
  presentations,
  now,
  refreshControl,
}: {
  readonly refreshControl?: React.ReactNode;
  readonly presentations: Parameters<typeof collectLimitAccounts>[0];
  readonly now: number;
}) {
  const messages = useMessages();
  const uiText = useUiText();
  const { t: qt } = useQuotaPanelText();
  const apple = useAppleMaterialTheme();
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const [flashPoolId, setFlashPoolId] = useState<string | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the 800ms highlight-flash timeout on unmount
  useEffect(
    () => () => {
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
    },
    [],
  );
  const [openResetPoolId, setOpenResetPoolId] = useState<string | null>(null);
  const [selectedResetAccountKey, setSelectedResetAccountKey] = useState<string | null>(null);
  const [selectedResetChoiceKey, setSelectedResetChoiceKey] = useState<string | null>(null);
  const [segmentPopover] = useState(() => PopoverCreateHandle<SegmentPayload>());
  const segmentPopoverActions = useRef<PopoverPrimitive.Root.Actions | null>(null);
  const accounts = collectLimitAccounts(presentations).map((account) =>
    codexQuotaBlockCopy(account.limits)
      ? { ...account, limits: { ...account.limits, windows: [] } }
      : account,
  );
  const collected = collectLimitPools(accounts, now, {
    separateDrivers: SEPARATE_LIMIT_DRIVERS,
  });
  const titles = limitPoolTitles(collected);
  const healthOf = (pool: LimitPool) =>
    poolHealth(pool, titles.get(limitPoolId(pool)) ?? String(pool.driver), now);
  // V11/V14: most quota left first, one provider's accounts side by side, then the user's own drag
  // order on top (kept on this device). Cards, chips and lanes share the one order.
  const [savedOrder, setSavedOrder] = useState(() => readLimitCardOrder());
  const providerOf = (pool: LimitPool) => String(pool.driver);
  const pools = applyLimitCardOrder(
    groupByProvider(sortPoolsByRemaining(collected, healthOf), providerOf),
    savedOrder,
    limitPoolId,
    providerOf,
  );
  const poolIds = pools.map(limitPoolId);
  const reorderCards = (next: readonly string[] | null) => {
    setSavedOrder(next);
    saveLimitCardOrder(next);
  };
  const cardSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );
  const handleCardDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const from = poolIds.indexOf(String(active.id));
    const to = poolIds.indexOf(String(over.id));
    if (from === -1 || to === -1) return;
    reorderCards(arrayMove(poolIds, from, to));
  };
  const health = pools.map(healthOf);
  const healthById = new Map(health.map((entry) => [entry.id, entry]));
  const activeResetPool = apple
    ? (pools.find((p) => limitPoolId(p) === openResetPoolId) ?? null)
    : null;
  const resetAccounts =
    activeResetPool?.accounts.filter(
      (account): account is LimitAccount & { redeem: NonNullable<LimitAccount["redeem"]> } =>
        Boolean(account.redeem) && (account.limits.resetCredits?.availableCount ?? 0) > 0,
    ) ?? [];
  const activeResetAccount =
    resetAccounts.find((account) => account.key === selectedResetAccountKey) ??
    resetAccounts[0] ??
    null;
  const resetAccountPool =
    activeResetPool && activeResetPool.accounts.length > 1 && activeResetAccount
      ? collectLimitPools([activeResetAccount], now)[0]
      : activeResetPool;
  const activeResetHealth = resetAccountPool ? healthOf(resetAccountPool) : undefined;
  const activeResetChoices =
    activeResetAccount && activeResetAccount.limits.resetCredits
      ? resetCreditChoices(
          activeResetAccount.limits.resetCredits,
          activeResetAccount.redeem.input,
          now,
        ).filter((c) => c.availableCount > 0)
      : [];
  const activeResetBestKey =
    activeResetAccount && activeResetChoices.length > 0
      ? resetAdvice({
          cards: activeResetChoices.map((choice) => {
            const option = activeResetAccount.limits.resetCredits?.options?.find(
              (o) => o.creditId === choice.key,
            );
            const affected = resetAffectedWindows(
              choice,
              activeResetAccount.limits.resetCredits,
              activeResetAccount.limits.windows,
            );
            const rawExp =
              option?.expiresAt ?? activeResetAccount.limits.resetCredits?.nextExpiresAt;
            return {
              key: choice.key,
              scope: choiceScope(option?.label, affected),
              expiresAt: rawExp && Number.isFinite(Date.parse(rawExp)) ? Date.parse(rawExp) : null,
              count: choice.availableCount,
            };
          }),
          gapMs: activeResetHealth?.gapMs ?? null,
          remaining: activeResetHealth?.lowest ?? null,
          now,
        }).bestKey
      : null;
  const activeResetChoice =
    activeResetChoices.find((c) => c.key === selectedResetChoiceKey) ??
    activeResetChoices.find((c) => c.key === activeResetBestKey) ??
    activeResetChoices[0] ??
    null;
  const activeResetAffected =
    activeResetAccount && activeResetChoice
      ? resetAffectedWindows(
          activeResetChoice,
          activeResetAccount.limits.resetCredits,
          activeResetAccount.limits.windows,
        )
      : [];
  const previewAffectedWindowIds =
    activeResetPool === resetAccountPool && activeResetAffected.length > 0
      ? new Set(activeResetAffected.map((w) => w.id))
      : undefined;
  const resetPreview =
    activeResetPool &&
    activeResetPool === resetAccountPool &&
    activeResetAccount &&
    activeResetChoice
      ? (() => {
          const option = activeResetAccount.limits.resetCredits?.options?.find(
            (o) => o.creditId === activeResetChoice.key,
          );
          const scope = choiceScope(option?.label, activeResetAffected);
          const outcome = resetPreviewOutcome(scope, activeResetHealth?.gapMs ?? null);
          return {
            poolId: limitPoolId(activeResetPool),
            fillsGap: outcome.fillsGap,
            label: resetEffectLabel(option?.label ?? activeResetChoice.actionLabel),
          };
        })()
      : null;
  const staleAccount = pools
    .flatMap((p) => p.accounts)
    .find((a) => quotaReadingStale(a.limits, now));
  const quotaSources = collectHttpQuotaSources(presentations);
  const environmentLabels = new Set(
    [...presentations.values()].map((presentation) => presentation.entry.target.label),
  );
  const displayedUnavailable = pools.flatMap((pool) =>
    collectUnavailablePoolAccounts(pool, presentations),
  );
  const notices = filterRedundantLimitNotices(
    collectLimitNotices(presentations, messages),
    displayedUnavailable,
    environmentLabels,
  );
  const externalLinks = collectExternalUsageLinks(presentations);
  const headline = limitsHeadline(pools, titles, now);
  const healthSummary = summarizeHealth(health);
  const sentence = healthSentence(uiText, healthSummary);
  const showHealthHero = sentence.alert !== null || sentence.rest !== null;
  const focusPool = (poolId: string) => {
    setHighlighted(poolId);
    setFlashPoolId(poolId);
    if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
    flashTimerRef.current = window.setTimeout(() => {
      setFlashPoolId((cur) => (cur === poolId ? null : cur));
      flashTimerRef.current = null;
    }, 800);
    document.getElementById(`usage-limit-${poolId}`)?.scrollIntoView({
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
      block: "nearest",
    });
  };
  const missing = [
    ...new Set(
      [...presentations].flatMap(([, p]) =>
        (p.serverConfig?.providers ?? [])
          .filter(
            (provider) =>
              provider.enabled &&
              provider.installed &&
              provider.usageLimits?.coveredByHttpPool !== true &&
              ((provider.driver === "codex"
                ? isCodexQuotaPoolEligibleProvider(provider)
                : ["claudeAgent", "grok", "antigravity", "cursor"].includes(provider.driver)) ||
                (provider.status === "ready" && !isCustomApiEndpointProvider(provider))),
          )
          .map((provider) => provider.driver),
      ),
    ),
  ].filter((driver) => !pools.some((pool) => pool.driver === driver));

  if (apple) {
    const trayOpen = Boolean(activeResetPool && activeResetAccount);
    return (
      <div data-usage-limit-page data-lv9-root="">
        <div data-lv9="risk-hero">
          {savedOrder !== null ? (
            <button
              type="button"
              data-lv9="chip-btn restore-order"
              data-usage-restore-order
              onClick={() => reorderCards(null)}
            >
              <RotateCcwIcon aria-hidden="true" />
              {uiText("Restore auto order")}
            </button>
          ) : null}
          <div>
            <div data-lv9="risk-eyebrow">
              {showHealthHero
                ? uiText(
                    pools.length === 1
                      ? "Quota health · {count} subscription"
                      : "Quota health · {count} subscriptions",
                    { count: pools.length },
                  )
                : pools.length > 0
                  ? copy(
                      pools.length === 1
                        ? "{count} subscription · Quota from official sources"
                        : "{count} subscriptions · Quota from official sources",
                      { count: pools.length },
                    )
                  : copy("Quota from official sources")}
            </div>
            <div data-lv9="risk-headline">
              {showHealthHero ? (
                <span data-usage-health-headline>
                  {sentence.alert ? <em>{sentence.alert}</em> : null}
                  {sentence.alert && sentence.rest ? uiText("; ") : null}
                  {sentence.alert ? (
                    sentence.rest
                  ) : sentence.rest ? (
                    <em data-lv9="ok">{sentence.rest}</em>
                  ) : null}
                </span>
              ) : staleAccount ? (
                quotaReadingLabel(staleAccount.limits)
              ) : headline ? (
                <>
                  {headline.lead}
                  {headline.figure ? <em>{headline.figure}</em> : null}
                </>
              ) : pools.length === 0 && quotaSources.length > 0 ? (
                copy("Quota from official sources")
              ) : pools.length === 0 ? (
                uiText("Quota is not available yet")
              ) : (
                uiText("Weekly quota and reset times")
              )}
            </div>
            {pools.length > 0 ? (
              <div data-lv9="risk-chips" role="group" aria-label={uiText("Account status")}>
                {health.map((entry) => {
                  // V13: the chip shares its card's verdict; only warn/bad are tinted.
                  const chipTone =
                    entry.tone === "bad" ? "bad" : entry.tone === "warn" ? "warn" : null;
                  const parts: string[] = [];
                  if (entry.gapMs !== null) parts.push(gapText(qt, entry.gapMs));
                  if ((entry.credits ?? 0) > 0) {
                    parts.push(
                      uiText(entry.credits === 1 ? "{count} card" : "{count} cards", {
                        count: entry.credits,
                      }),
                    );
                  }
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      data-lv9={chipTone ? `risk-chip ${chipTone}` : "risk-chip"}
                      data-jump-card={entry.id}
                      data-state={entry.state}
                      data-active={highlighted === entry.id || undefined}
                      onClick={() => focusPool(entry.id)}
                    >
                      {entry.label}
                      {entry.lowest !== null ? ` ${Math.round(entry.lowest)}%` : ""}
                      {parts.length ? ` · ${parts.join(" · ")}` : ""}
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
        </div>

        {pools.length === 0 && externalLinks.length === 0 && quotaSources.length === 0 ? (
          <div
            data-usage-limits-empty
            className="flex min-h-56 flex-col items-center justify-center gap-2 text-center"
          >
            <h2 className="text-sm font-medium">{uiText("No quota data yet")}</h2>
            <p className="text-xs text-muted-foreground">
              {uiText("Enable a provider and sign in to view its quota here.")}
            </p>
          </div>
        ) : null}

        <div
          data-usage-limit-grid
          data-lv9="limit-4grid"
          data-highlighted={highlighted ?? undefined}
        >
          <SegmentPopoverContext value={segmentPopover}>
            <DndContext
              sensors={cardSensors}
              collisionDetection={closestCenter}
              modifiers={[restrictToParentElement]}
              onDragEnd={handleCardDragEnd}
            >
              <SortableContext items={poolIds} strategy={rectSortingStrategy}>
                {pools.map((pool) => {
                  const poolId = limitPoolId(pool);
                  const isResetOpen =
                    activeResetPool !== null && limitPoolId(activeResetPool) === poolId;
                  return (
                    <SortableLimitCard
                      key={poolId}
                      id={poolId}
                      onStep={(delta) =>
                        reorderCards(
                          moveLimitCard(poolIds, poolId, poolIds.indexOf(poolId) + delta),
                        )
                      }
                    >
                      <PoolSection
                        pool={pool}
                        presentations={presentations}
                        health={healthById.get(poolId)}
                        title={titles.get(poolId) ?? String(pool.driver)}
                        now={now}
                        highlighted={highlighted === poolId || isResetOpen}
                        flashHighlighted={flashPoolId === poolId}
                        resetTrayOpen={isResetOpen}
                        onToggleResetTray={() => {
                          setSelectedResetAccountKey(null);
                          setSelectedResetChoiceKey(null);
                          setOpenResetPoolId((cur) => (cur === poolId ? null : poolId));
                        }}
                        onHoverStart={() => setHighlighted(poolId)}
                        onHoverEnd={() => setHighlighted((cur) => (cur === poolId ? null : cur))}
                        previewAffectedWindowIds={
                          isResetOpen ? previewAffectedWindowIds : undefined
                        }
                      />
                    </SortableLimitCard>
                  );
                })}
              </SortableContext>
            </DndContext>
          </SegmentPopoverContext>
          {pools.length > 0 ? (
            <UsageLimitsCompass
              pools={pools}
              health={health}
              presentations={presentations}
              onFocusPool={focusPool}
            />
          ) : null}
          <Popover handle={segmentPopover} actionsRef={segmentPopoverActions}>
            {({ payload }) =>
              payload ? (
                <ActiveSegmentPopover
                  handle={segmentPopover}
                  actions={segmentPopoverActions}
                  payload={payload}
                  pools={pools}
                  now={now}
                />
              ) : null
            }
          </Popover>
          <HttpQuotaSourceCards sources={quotaSources} now={now} />
          {externalLinks.map((link) => (
            <section
              key={link.url}
              data-lv9="lv9-external"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4"
            >
              <div className="flex min-w-0 flex-1 items-center gap-3">
                {link.url === CHATGPT_USAGE_URL ? (
                  <OpenAI className="size-5 shrink-0" aria-hidden="true" />
                ) : null}
                <div className="min-w-0 space-y-1">
                  <h2 className="text-sm font-medium">{link.label}</h2>
                  <p className="text-xs break-words text-muted-foreground">
                    {link.accounts.join(", ")}
                  </p>
                  {link.url !== CHATGPT_USAGE_URL && link.message ? (
                    <p className="max-w-xl text-xs text-muted-foreground">{link.message}</p>
                  ) : null}
                </div>
              </div>
              <Button
                variant="ghost-muted"
                size="xs"
                onClick={() => void ensureLocalApi().shell.openExternal(link.url)}
              >
                {uiText("Manage usage")}
                <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
              </Button>
            </section>
          ))}
          {missing.filter((driver) => driver !== "cursor").length ? (
            <div data-usage-no-reading className="usage-limit-missing">
              {uiText("No quota reported by {names}. Usage is still available.", {
                names: missing
                  .filter((driver) => driver !== "cursor")
                  .map((driver) => uiText(providerClients.get(driver)?.label ?? driver))
                  .join(copy(", ")),
              })}
            </div>
          ) : null}
        </div>

        <div
          data-lv9={trayOpen ? "rc-tray-shell open" : "rc-tray-shell"}
          data-usage-reset-tray-shell
          data-open={trayOpen || undefined}
        >
          <div data-lv9="rc-tray-clip">
            {resetAccounts.length > 1 ? (
              <div className="flex flex-wrap gap-1 px-3 py-2">
                {resetAccounts.map((account) => (
                  <Button
                    key={account.key}
                    size="xs"
                    variant={activeResetAccount === account ? "outline" : "ghost-muted"}
                    aria-pressed={activeResetAccount === account}
                    onClick={() => {
                      setSelectedResetAccountKey(account.key);
                      setSelectedResetChoiceKey(null);
                    }}
                  >
                    <AccountName account={account} className="min-w-0 truncate" />
                    {uiText("Reset ×{count}", {
                      count: account.limits.resetCredits?.availableCount ?? 0,
                    })}
                  </Button>
                ))}
              </div>
            ) : null}
            {activeResetPool && activeResetAccount ? (
              <PoolResetTray
                key={activeResetAccount.key}
                pool={activeResetPool}
                health={activeResetHealth}
                title={
                  (resetAccounts.length > 1 ? activeResetAccount.displayName : null) ??
                  titles.get(limitPoolId(activeResetPool)) ??
                  String(activeResetPool.driver)
                }
                account={activeResetAccount}
                now={now}
                selectedKey={activeResetChoice?.key ?? null}
                onSelectKey={setSelectedResetChoiceKey}
                onClose={() => {
                  setOpenResetPoolId(null);
                  setSelectedResetChoiceKey(null);
                }}
              />
            ) : null}
          </div>
        </div>

        <UsageResetTimeline
          pools={pools}
          now={now}
          v9
          resetPreview={resetPreview}
          onOpenResetPool={(poolId) => {
            setSelectedResetAccountKey(null);
            setSelectedResetChoiceKey(null);
            setOpenResetPoolId(poolId);
          }}
        />

        {pools.length > 0 ? <StardustOrbitMeter pools={health} onFocusPool={focusPool} /> : null}
        {missing.some((driver) => driver === "cursor") ? (
          <div data-usage-cursor-notice>
            <CursorUsageHint />
          </div>
        ) : null}
        <LimitNotices notices={notices} environmentLabels={environmentLabels} />
      </div>
    );
  }

  return (
    <div data-usage-limit-page className="space-y-3">
      <div className="usage-limits-heading flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="usage-limits-eyebrow text-xs text-muted-foreground">
            <span>
              {pools.length > 0
                ? copy(
                    pools.length === 1
                      ? "{count} subscription · Quota from official sources"
                      : "{count} subscriptions · Quota from official sources",
                    { count: pools.length },
                  )
                : copy("Quota from official sources")}
              {staleAccount
                ? ` · ${quotaReadingLabel(staleAccount.limits)}`
                : headline
                  ? ` · ${headline.detail}`
                  : ""}
            </span>
          </div>
          <h2 className="usage-limits-conclusion">
            {staleAccount ? (
              quotaReadingLabel(staleAccount.limits)
            ) : headline ? (
              <>
                {headline.lead}
                {headline.figure ? <em>{headline.figure}</em> : null}
              </>
            ) : pools.some((p) => pooledQuotaForecastState(t3LimitWindows(p), now) === "early") ? (
              uiText("Some quota may run out before it resets")
            ) : pools.length === 0 ? (
              uiText("Quota is not available yet")
            ) : (
              uiText("Weekly quota and reset times")
            )}
          </h2>
        </div>
        {refreshControl}
      </div>
      {pools.length === 0 && externalLinks.length === 0 && quotaSources.length === 0 ? (
        <div
          data-usage-limits-empty
          className="flex min-h-56 flex-col items-center justify-center gap-2 text-center"
        >
          <h2 className="text-sm font-medium">{uiText("No quota data yet")}</h2>
          <p className="text-xs text-muted-foreground">
            {uiText("Enable a provider and sign in to view its quota here.")}
          </p>
        </div>
      ) : null}
      <div
        data-usage-limit-grid
        className={cn(
          "grid grid-cols-1 items-start gap-4",
          pools.length === 3 ? "lg:grid-cols-3" : "lg:grid-cols-2",
        )}
        data-highlighted={highlighted ?? undefined}
      >
        <SegmentPopoverContext value={segmentPopover}>
          {pools.map((pool) => {
            const poolId = limitPoolId(pool);
            return (
              <Fragment key={poolId}>
                <PoolSection
                  pool={pool}
                  presentations={presentations}
                  health={healthById.get(poolId)}
                  title={titles.get(poolId) ?? String(pool.driver)}
                  now={now}
                  highlighted={highlighted === poolId}
                />
              </Fragment>
            );
          })}
        </SegmentPopoverContext>
        <Popover handle={segmentPopover} actionsRef={segmentPopoverActions}>
          {({ payload }) =>
            payload ? (
              <ActiveSegmentPopover
                handle={segmentPopover}
                actions={segmentPopoverActions}
                payload={payload}
                pools={pools}
                now={now}
              />
            ) : null
          }
        </Popover>
        <HttpQuotaSourceCards sources={quotaSources} now={now} />
        {externalLinks.map((link) => (
          <section
            key={link.url}
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4 text-card-foreground"
          >
            <div className="flex min-w-0 flex-1 items-center gap-3">
              {link.url === CHATGPT_USAGE_URL ? (
                <OpenAI className="size-5 shrink-0" aria-hidden="true" />
              ) : null}
              <div className="min-w-0 space-y-1">
                <h2 className="text-sm font-medium">{link.label}</h2>
                <p className="text-xs break-words text-muted-foreground">
                  {link.accounts.join(", ")}
                </p>
                {link.url !== CHATGPT_USAGE_URL && link.message ? (
                  <p className="max-w-xl text-xs text-muted-foreground">{link.message}</p>
                ) : null}
              </div>
            </div>
            <Button
              variant="ghost-muted"
              size="xs"
              onClick={() => void ensureLocalApi().shell.openExternal(link.url)}
            >
              {uiText("Manage usage")}
              <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
            </Button>
          </section>
        ))}
        {missing.filter((driver) => driver !== "cursor").length ? (
          <div
            data-usage-no-reading
            className="usage-limit-missing col-span-full rounded-lg border border-border/50 bg-card/50 px-3.5 py-2 text-xs text-muted-foreground"
          >
            {uiText("No quota reported by {names}. Usage is still available.", {
              names: missing
                .filter((driver) => driver !== "cursor")
                .map((driver) => uiText(providerClients.get(driver)?.label ?? driver))
                .join(copy(", ")),
            })}
          </div>
        ) : null}
        <UsageResetTimeline pools={pools} now={now} />
      </div>
      {missing.some((driver) => driver === "cursor") ? (
        <div data-usage-cursor-notice>
          <CursorUsageHint />
        </div>
      ) : null}
      <LimitNotices notices={notices} environmentLabels={environmentLabels} />
    </div>
  );
}
function LimitNotices({
  notices,
  environmentLabels,
}: {
  readonly notices: readonly string[];
  readonly environmentLabels?: ReadonlySet<string>;
}) {
  const text = useUiText();
  if (notices.length === 0) return null;
  return (
    <div className="space-y-2">
      {notices.map((notice) => {
        const rawProvider = notice.split(": ", 1)[0] ?? "";
        const provider = formatLimitNoticeProvider(rawProvider, environmentLabels);
        const needsLogin = /not authenticated|sign[ -]?in|log[ -]?in|unauthorized/i.test(notice);
        return (
          <Alert key={notice} variant="warning" controlAlignment="first-line">
            <AlertTriangleIcon />
            <AlertTitle className="break-words">
              {text(
                needsLogin
                  ? "{provider} needs you to sign in to read its quota."
                  : "{provider} could not report quota.",
                { provider },
              )}
            </AlertTitle>
            {/* Alert sorts unknown children into its 16px icon slot; the details must be a description. */}
            <AlertDescription>
              <details className="min-w-0 text-xs">
                <summary className="cursor-pointer">{text("Technical details")}</summary>
                <pre className="mt-2 whitespace-pre-wrap break-all">{notice}</pre>
              </details>
            </AlertDescription>
            <AlertAction>
              <Button size="xs" variant="outline" render={<Link to="/settings/providers" />}>
                {text(needsLogin ? "Sign in" : "How to fix")}
              </Button>
            </AlertAction>
          </Alert>
        );
      })}
    </div>
  );
}
