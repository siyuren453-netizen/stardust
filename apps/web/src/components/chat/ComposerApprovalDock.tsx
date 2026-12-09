import type { ProviderApprovalDecision } from "@t3tools/contracts";
import {
  FULL_ACCESS_OVERRIDE_QUESTION,
  fullAccessOverrideExplanation,
  PUSH_HOOKS_APPROVAL_QUESTION,
} from "@t3tools/client-runtime/state/thread-requests";
import { T, useGT, useMessages } from "gt-react";
import { TriangleAlertIcon } from "lucide-react";
import { useState, type KeyboardEventHandler } from "react";
import type { PendingApproval } from "../../session-logic";
import { cn } from "~/lib/utils";
import { DirectionAStatusMark } from "../shell/DirectionAStatusMark";
import { ApprovalText } from "./ApprovalText";
import { DEFAULT_APPROVAL_OPTIONS } from "./ComposerPendingApprovalActions";
import { PushHooksApprovalDetails } from "./PushHooksApprovalDetails";
import { APPROVAL_PRESENTATION } from "./TimelinePendingApprovalRow";

export function ComposerApprovalDock({
  approval,
  projectName,
  disabled,
  onConfirm,
}: {
  approval: PendingApproval;
  projectName?: string | null | undefined;
  disabled: boolean;
  onConfirm: (decision: ProviderApprovalDecision) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const presentation = APPROVAL_PRESENTATION[approval.requestKind];
  const isCommand = approval.requestKind === "command";
  const order: ProviderApprovalDecision[] = [
    "accept",
    "acceptForSession",
    "decline",
    "acceptAlways",
  ];
  const sourceOptions = approval.options ?? DEFAULT_APPROVAL_OPTIONS;
  // Direction A omits the extra "Cancel" button and keeps the 3 core approval decisions.
  const options = order.flatMap((decision) =>
    sourceOptions.filter((option) => option.decision === decision),
  );
  const [selected, setSelected] = useState<ProviderApprovalDecision | null>(
    options.find((option) => option.decision === "accept")?.decision ?? null,
  );
  const canRespond = approval.responseCapability === "live" && !disabled;
  const selectedOption = options.find((option) => option.decision === selected);
  const labels = {
    accept: gt("Run once"),
    acceptForSession: gt("Allow for this conversation"),
    decline: gt("Decline"),
  };
  const optionLabel = (option: (typeof options)[number]) =>
    isCommand &&
    !option.warning &&
    option.decision !== "cancel" &&
    option.decision !== "acceptAlways"
      ? labels[option.decision]
      : sourceOptions === DEFAULT_APPROVAL_OPTIONS
        ? m(option.label)
        : option.label;
  // Visually arrange Direction A buttons: Reject (gray bg red text) -> Allow for session -> Run once (Glimmer blue).
  const displayOrder: ProviderApprovalDecision[] = [
    "decline",
    "acceptForSession",
    "acceptAlways",
    "accept",
  ];
  const visualOptions = displayOrder.flatMap((decision) =>
    options.filter((option) => option.decision === decision),
  );
  const onKeyDown: KeyboardEventHandler<HTMLElement> = (event) => {
    if (
      !canRespond ||
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey ||
      event.repeat
    )
      return;
    if (
      event.target instanceof HTMLElement &&
      event.target.closest("input, textarea, [contenteditable], code, summary, [role=menu]")
    )
      return;
    if (/^[1-9]$/.test(event.key)) {
      const option = options[Number(event.key) - 1];
      if (!option) return;
      event.preventDefault();
      event.stopPropagation();
      setSelected(option.decision);
    } else if (
      event.key === "Enter" &&
      selectedOption &&
      !(
        event.target instanceof HTMLElement &&
        event.target.closest("button:not([data-approval-option])")
      )
    ) {
      event.preventDefault();
      event.stopPropagation();
      onConfirm(selectedOption.decision);
    }
  };
  const buttonToneClass = (decision: ProviderApprovalDecision) => {
    if (decision === "decline" || decision === "cancel") return "a-btn-danger-soft";
    if (decision === "accept") return "a-btn-primary";
    return "a-btn-secondary-soft";
  };

  const explanationText = [approval.appName, approval.reason].filter(Boolean).join(" · ");

  return (
    <section
      onKeyDown={onKeyDown}
      data-composer-approval-dock=""
      data-composer-banner-surface="attached"
      tabIndex={0}
      aria-label={m(presentation.label)}
      className="a-chat-approval-card max-h-[45dvh] overflow-auto focus-visible:outline-2 focus-visible:outline-ring"
    >
      <div className="a-chat-approval-head">
        <div className="a-chat-approval-title">
          <DirectionAStatusMark status="approval" />
          <span>
            {approval.pushHooks ? m(PUSH_HOOKS_APPROVAL_QUESTION) : gt("Waiting for approval")}
          </span>
        </div>
      </div>

      {explanationText ? (
        <p className="a-chat-approval-reason">{explanationText}</p>
      ) : (
        <p className="a-chat-approval-reason">
          {isCommand ? gt("Review the command before running it.") : m(presentation.label)}
        </p>
      )}

      {approval.pushHooks ? (
        <div className="a-chat-approval-cmd-bar">
          <PushHooksApprovalDetails pushHooks={approval.pushHooks} />
        </div>
      ) : approval.detail ? (
        <div className="a-chat-approval-cmd-bar">
          <ApprovalText
            text={approval.detail}
            label={m(presentation.detailLabel)}
            className="min-w-0 flex-1 bg-transparent p-0 font-mono text-xs text-(--a-t1)"
          />
          {projectName ? (
            <span className="a-chat-approval-dir font-mono">{projectName}</span>
          ) : null}
        </div>
      ) : null}

      {approval.fullAccessOverride ? (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">{m(FULL_ACCESS_OVERRIDE_QUESTION)}</summary>
          <p className="pt-1">{fullAccessOverrideExplanation(approval.fullAccessOverride, m)}</p>
        </details>
      ) : null}

      {approval.responseCapability === "live" ? (
        <div className="a-chat-approval-foot" role="group" aria-label={gt("Approval options")}>
          {visualOptions.map((option) => {
            const shortcutIndex = options.indexOf(option) + 1;
            const checked = option.decision === selected;
            return (
              <button
                key={option.decision}
                type="button"
                data-approval-option={shortcutIndex}
                aria-keyshortcuts={String(shortcutIndex)}
                aria-pressed={checked}
                disabled={!canRespond}
                onClick={() => {
                  setSelected(option.decision);
                  onConfirm(option.decision);
                }}
                className={cn(
                  "inline-flex h-8.5 cursor-pointer items-center gap-1.5 px-3.5 text-xs focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50",
                  buttonToneClass(option.decision),
                )}
              >
                <span>{optionLabel(option)}</span>
                {option.warning ? (
                  <span className="inline-flex items-center gap-1 text-2xs opacity-80">
                    <TriangleAlertIcon aria-hidden className="size-3 shrink-0" />
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : (
        <p className="text-xs text-destructive">
          <T>Provider process is gone. Interrupt or restart the run to respond.</T>
        </p>
      )}
    </section>
  );
}
