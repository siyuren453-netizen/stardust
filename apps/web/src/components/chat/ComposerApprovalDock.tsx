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
  disabled,
  onConfirm,
}: {
  approval: PendingApproval;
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
    "cancel",
  ];
  const sourceOptions = approval.options ?? DEFAULT_APPROVAL_OPTIONS;
  const orderedOptions = order.flatMap((decision) =>
    sourceOptions.filter((option) => option.decision === decision),
  );
  const cancelOption =
    isCommand && orderedOptions.length > 3
      ? orderedOptions.find((option) => option.decision === "cancel")
      : undefined;
  const options = cancelOption
    ? orderedOptions.filter((option) => option !== cancelOption)
    : orderedOptions;
  const [selected, setSelected] = useState<ProviderApprovalDecision | null>(
    options.find((option) => option.decision === "accept")?.decision ?? null,
  );
  const canRespond = approval.responseCapability === "live" && !disabled;
  const selectedOption = options.find((option) => option.decision === selected);
  const labels = {
    accept: gt("Run once"),
    acceptForSession: gt("Allow for this conversation"),
    decline: gt("Don't run"),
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
  // Visually arrange Direction A buttons: Reject (left, gray-bg red-text) -> Session allow -> Run once (right, sole blue primary),
  // while keeping numeric shortcut indices 1/2/3 mapped to `options` order (accept / acceptForSession / decline).
  const displayOrder: ProviderApprovalDecision[] = [
    "decline",
    "cancel",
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
  return (
    <section
      onKeyDown={onKeyDown}
      data-composer-approval-dock=""
      tabIndex={0}
      aria-label={m(presentation.label)}
      className="a-approval-card grid max-h-[45dvh] gap-2.5 overflow-auto focus-visible:outline-2 focus-visible:outline-ring"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <DirectionAStatusMark status="approval" />
        <strong className="text-sm font-semibold text-foreground">
          {approval.pushHooks
            ? m(PUSH_HOOKS_APPROVAL_QUESTION)
            : isCommand
              ? gt("Run this command?")
              : m(presentation.label)}
        </strong>
        {approval.appName || approval.reason ? (
          <span className="ms-auto min-w-0 text-xs text-muted-foreground wrap-anywhere">
            {[approval.appName, approval.reason].filter(Boolean).join(" · ")}
          </span>
        ) : null}
      </div>
      {approval.pushHooks ? (
        <div className="rounded-lg bg-(--chat-fill) px-2.5 py-2">
          <PushHooksApprovalDetails pushHooks={approval.pushHooks} />
        </div>
      ) : approval.detail ? (
        <ApprovalText
          text={approval.detail}
          label={m(presentation.detailLabel)}
          className={cn(
            "rounded-lg bg-(--chat-fill) px-2.5 py-2 font-mono text-xs",
            isCommand && "before:me-2 before:text-muted-foreground before:content-['$']",
          )}
        />
      ) : null}
      {approval.fullAccessOverride ? (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">{m(FULL_ACCESS_OVERRIDE_QUESTION)}</summary>
          <p className="pt-1">{fullAccessOverrideExplanation(approval.fullAccessOverride, m)}</p>
        </details>
      ) : null}
      {approval.responseCapability === "live" ? (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <span className="text-xs text-muted-foreground">
            <T>Press 1–3 to select, Enter to confirm</T>
          </span>
          <div
            className="ms-auto flex flex-wrap items-center gap-2"
            role="group"
            aria-label={gt("Approval options")}
          >
            {cancelOption ? (
              <button
                type="button"
                disabled={!canRespond}
                onClick={() => onConfirm(cancelOption.decision)}
                className="a-btn-secondary-soft inline-flex h-8 cursor-pointer items-center px-3 text-xs disabled:opacity-50"
              >
                {sourceOptions === DEFAULT_APPROVAL_OPTIONS
                  ? m(cancelOption.label)
                  : cancelOption.label}
              </button>
            ) : null}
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
                    "inline-flex h-8 cursor-pointer items-center gap-1.5 px-3 text-xs focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50",
                    buttonToneClass(option.decision),
                    checked && "ring-2 ring-ring/65 ring-offset-1 ring-offset-background",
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
        </div>
      ) : (
        <p className="text-xs text-destructive">
          <T>Provider process is gone. Interrupt or restart the run to respond.</T>
        </p>
      )}
    </section>
  );
}
