import {
  FULL_ACCESS_OVERRIDE_QUESTION,
  fullAccessOverrideExplanation,
  PUSH_HOOKS_APPROVAL_LABEL,
  PUSH_HOOKS_APPROVAL_QUESTION,
} from "@t3tools/client-runtime/state/thread-requests";
import { msg, T, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, ShieldIcon } from "lucide-react";
import { memo, use } from "react";
import { type PendingApproval } from "../../session-logic";
import { DirectionAStatusMark } from "../shell/DirectionAStatusMark";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { ApprovalText } from "./ApprovalText";
import { ComposerPendingApprovalActions } from "./ComposerPendingApprovalActions";
import { PushHooksApprovalDetails } from "./PushHooksApprovalDetails";
import { ToolActivityIconView, type WorkEntryIconName } from "./TimelineToolActivityIcon";
import { TimelineRowCtx } from "./timelineRowContext";

export const APPROVAL_PRESENTATION = {
  command: {
    icon: "terminal",
    label: msg("Command approval"),
    detailLabel: msg("Command", { $context: "noun, shell command awaiting approval" }),
  },
  "file-change": {
    icon: "square-pen",
    label: msg("File change approval"),
    detailLabel: msg("File change"),
  },
  "file-read": { icon: "eye", label: msg("File read approval"), detailLabel: msg("File to read") },
  permission: {
    icon: "wrench",
    label: msg("App permission approval"),
    detailLabel: msg("Permission request"),
  },
  "mcp-elicitation": {
    icon: "hammer",
    label: msg("App access approval"),
    detailLabel: msg("App access request"),
  },
} satisfies Record<
  PendingApproval["requestKind"],
  { icon: WorkEntryIconName; label: string; detailLabel: string }
>;

export const TimelinePendingApprovalRow = memo(function TimelinePendingApprovalRow({
  approval,
}: {
  approval: PendingApproval;
}) {
  const { respondingRequestIds, canOperateThread, onRespondToApproval, approvalsInComposer } =
    use(TimelineRowCtx);
  const gt = useGT();
  const m = useMessages();
  const presentation = APPROVAL_PRESENTATION[approval.requestKind];
  // T3 Code's own question reads as the app asking: a plain sentence, then what it names.
  const { pushHooks } = approval;
  const label = pushHooks ? PUSH_HOOKS_APPROVAL_LABEL : presentation.label;
  const canRespond = approval.responseCapability === "live";
  if (approvalsInComposer) {
    return (
      <button
        type="button"
        data-v2-item-type="approval_request"
        className="flex min-h-[30px] cursor-pointer items-center gap-2 rounded-sm text-start text-stardust-body text-(--a-t1,var(--foreground)) focus-visible:outline-2 focus-visible:outline-ring"
        onClick={(event) => {
          event.currentTarget
            .closest("[data-chat-column]")
            ?.querySelector<HTMLElement>("[data-composer-approval-dock]")
            ?.focus();
        }}
      >
        <DirectionAStatusMark status="approval" />
        <span>
          {approval.requestKind === "command"
            ? gt("Waiting for you to approve a command")
            : m(label)}
        </span>
        <ChevronDownIcon aria-hidden className="size-3 text-(--a-t3,var(--muted-foreground))" />
      </button>
    );
  }
  return (
    <div
      role="group"
      aria-label={m(label)}
      data-v2-item-type="approval_request"
      data-fable-inverted-ask="true"
      className="fable-inverted-ask my-1.5 px-4 py-3"
    >
      <div className="fable-ask-muted flex items-center gap-1.5 text-xs font-semibold">
        <ShieldIcon aria-hidden className="size-3.5 shrink-0" />
        {canRespond ? (
          <T>Waiting for approval</T>
        ) : (
          <T>Provider process is gone. Interrupt or restart the run to respond.</T>
        )}
      </div>
      <div className="mt-1 flex items-start gap-2">
        <ToolActivityIconView
          icon={undefined}
          fallbackName={pushHooks ? "terminal" : presentation.icon}
          className="mt-0.5 block size-4 shrink-0 stroke-2 opacity-80"
          muted={false}
        />
        <div className="min-w-0 flex-1">
          {pushHooks ? (
            <span className="block min-w-0 text-sm font-semibold leading-5 select-text! wrap-anywhere">
              {m(PUSH_HOOKS_APPROVAL_QUESTION)}
            </span>
          ) : (
            <ApprovalText
              text={approval.detail || m(presentation.label)}
              label={m(presentation.detailLabel)}
              className="fable-ask-code px-2.5 py-1.5"
            />
          )}
        </div>
      </div>
      <div className="mt-2 flex min-w-0 flex-col gap-1.5 text-xs">
        {pushHooks ? (
          <div className="fable-ask-code px-2.5 py-1.5">
            <PushHooksApprovalDetails pushHooks={pushHooks} />
          </div>
        ) : null}
        {approval.appName ? (
          <span className="fable-ask-muted wrap-anywhere">{approval.appName}</span>
        ) : null}
        {approval.reason ? (
          <span className="fable-ask-muted select-text wrap-anywhere">{approval.reason}</span>
        ) : null}
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          {canRespond && onRespondToApproval ? (
            <ComposerPendingApprovalActions
              presentation="inverted"
              requestId={approval.requestId}
              disabled={!canOperateThread}
              isResponding={respondingRequestIds.includes(approval.requestId)}
              canRespond={canRespond}
              options={approval.options}
              onRespondToApproval={onRespondToApproval}
            />
          ) : null}
          {approval.fullAccessOverride ? (
            <Popover>
              <PopoverTrigger
                openOnHover
                render={
                  <button
                    type="button"
                    className="fable-ask-link ms-1 cursor-pointer text-xs underline-offset-2 transition-colors hover:underline"
                  />
                }
              >
                {m(FULL_ACCESS_OVERRIDE_QUESTION)}
              </PopoverTrigger>
              <PopoverPopup
                aria-label={m(FULL_ACCESS_OVERRIDE_QUESTION)}
                tooltipStyle
                side="top"
                className="max-w-[min(22rem,calc(100vw-2rem))] whitespace-normal"
              >
                {fullAccessOverrideExplanation(approval.fullAccessOverride, m)}
              </PopoverPopup>
            </Popover>
          ) : null}
        </div>
      </div>
    </div>
  );
});
