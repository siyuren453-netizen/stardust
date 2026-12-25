import type { ProviderApprovalDecision } from "@t3tools/contracts";
import {
  FULL_ACCESS_OVERRIDE_QUESTION,
  fullAccessOverrideExplanation,
  PUSH_HOOKS_APPROVAL_QUESTION,
} from "@t3tools/client-runtime/state/thread-requests";
import { T, useGT, useMessages } from "gt-react";
import { CheckIcon, TriangleAlertIcon } from "lucide-react";
import { useState, type KeyboardEventHandler } from "react";
import type { PendingApproval } from "../../session-logic";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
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
    decline: gt("Don't run. Tell the agent what to do"),
  };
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
  return (
    <section
      onKeyDown={onKeyDown}
      data-composer-approval-dock=""
      tabIndex={0}
      aria-label={m(presentation.label)}
      className="grid max-h-[45dvh] gap-2 overflow-auto border-b border-border/65 bg-muted/25 px-3.5 pt-3 pb-2.5 focus-visible:outline-2 focus-visible:outline-ring"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 px-1">
        <strong className="text-sm font-semibold">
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
        <div className="mx-1 rounded-md bg-(--chat-fill) px-2.5 py-1.75">
          <PushHooksApprovalDetails pushHooks={approval.pushHooks} />
        </div>
      ) : approval.detail ? (
        <ApprovalText
          text={approval.detail}
          label={m(presentation.detailLabel)}
          className={cn(
            "mx-1 rounded-md bg-(--chat-fill) px-2.5 py-1.75 text-xs",
            isCommand && "before:me-2 before:text-muted-foreground before:content-['$']",
          )}
        />
      ) : null}
      {approval.fullAccessOverride ? (
        <details className="px-1 text-xs text-muted-foreground">
          <summary className="cursor-pointer">{m(FULL_ACCESS_OVERRIDE_QUESTION)}</summary>
          <p className="pt-1">{fullAccessOverrideExplanation(approval.fullAccessOverride, m)}</p>
        </details>
      ) : null}
      {approval.responseCapability === "live" ? (
        <>
          <div className="grid gap-0.5" role="group" aria-label={gt("Approval options")}>
            {options.map((option, index) => {
              const checked = option.decision === selected;
              const label =
                isCommand &&
                !option.warning &&
                option.decision !== "cancel" &&
                option.decision !== "acceptAlways"
                  ? labels[option.decision]
                  : sourceOptions === DEFAULT_APPROVAL_OPTIONS
                    ? m(option.label)
                    : option.label;
              return (
                <button
                  key={option.decision}
                  type="button"
                  data-approval-option={index + 1}
                  aria-keyshortcuts={String(index + 1)}
                  aria-pressed={checked}
                  disabled={!canRespond}
                  onClick={() => setSelected(option.decision)}
                  className={cn(
                    "flex min-h-8 items-center gap-2.5 rounded-lg ps-1.5 pe-2 text-left text-stardust-body focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60",
                    checked ? "bg-(--chat-fill-strong)" : "hover:bg-(--chat-fill)",
                  )}
                >
                  <kbd className="grid size-5 shrink-0 place-items-center rounded-md border border-border/75 bg-card font-mono text-xs font-medium text-muted-foreground">
                    {index + 1}
                  </kbd>
                  <span className="min-w-0 flex-1">
                    {label}
                    {option.warning ? (
                      <span className="flex items-start gap-1 text-xs text-warning-foreground">
                        <TriangleAlertIcon aria-hidden className="size-3 shrink-0" />
                        {option.warning}
                      </span>
                    ) : null}
                  </span>
                  {checked ? (
                    <CheckIcon aria-hidden className="size-4 shrink-0 text-primary" />
                  ) : null}
                </button>
              );
            })}
          </div>
          <div className="flex items-center justify-between gap-2.5 px-1 pt-0.5">
            <span className="text-xs text-muted-foreground">
              <T>Press a number to select, Enter to confirm</T>
            </span>
            {cancelOption ? (
              <Button
                size="xs"
                variant="ghost"
                className="ms-auto"
                type="button"
                disabled={!canRespond}
                onClick={() => onConfirm(cancelOption.decision)}
              >
                {sourceOptions === DEFAULT_APPROVAL_OPTIONS
                  ? m(cancelOption.label)
                  : cancelOption.label}
              </Button>
            ) : null}
            <Button
              size="sm"
              type="button"
              disabled={!canRespond || !selectedOption}
              onClick={() => {
                if (selectedOption) onConfirm(selectedOption.decision);
              }}
            >
              <T>Confirm</T>
            </Button>
          </div>
        </>
      ) : (
        <p className="px-1 text-xs text-warning-foreground">
          <T>Provider process is gone. Interrupt or restart the run to respond.</T>
        </p>
      )}
    </section>
  );
}
