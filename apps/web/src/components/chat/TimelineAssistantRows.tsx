import { turnChanges } from "@t3tools/client-runtime/state/thread-repositories";
import { useRightPanelStore } from "../../rightPanelStore";
import { useDiffPanelStore } from "../../diffPanelStore";
import { FilesIcon, ChevronRightIcon } from "lucide-react";
import { formatModelSlugName } from "@t3tools/shared/model";
import { useUiText } from "~/i18n/useUiText";
import { mentionsInternalBrand } from "~/lib/mentionsInternalBrand";
import { shouldPreserveAssistantLineBreaks } from "@t3tools/shared/assistantInsights";
import { MessageId, type TurnItemId } from "@t3tools/contracts";
import { canForkProjectedAssistantItem } from "@t3tools/client-runtime/state/thread-workflows";
import { agentWorkingDirectories } from "@t3tools/client-runtime/workspace-basename-lookup";
import { T, useGT, useMessages } from "gt-react";
import { type ReactNode, use, useState } from "react";
import { type ChatMessage } from "../../types";
import ChatMarkdown from "../ChatMarkdown";
import { GitForkIcon, ReplyIcon } from "lucide-react";
import { captureAssistantMessageOpening } from "~/lib/assistantTextSelection";
import { responseContextRecord } from "~/lib/composerContextRecords";
import { Button } from "../ui/button";
import { ProposedPlanCard } from "./ProposedPlanCard";
import { HtmlRenderFrame } from "./HtmlRenderFrame";
import { McpAppFrame } from "./McpAppFrame";
import { readResponseSubagents, useAssistantMessageText } from "../../state/entities";
import { MessageCopyButton } from "./MessageCopyButton";
import { AssistantCitationSource } from "./AssistantCitationSource";
import { resolveAssistantMessageCopyState } from "./MessagesTimeline.logic";
import { cn } from "~/lib/utils";
import { formatChatTimestampTooltip, formatDayAwareTimestamp } from "../../timestampFormat";
import { readThreadTurnItems } from "../../state/entities";
import { useV2ItemSupport } from "../../state/v2ItemSupport";
import { KeepAliveHiddenContext } from "./backgroundThread";
import { TimelineRowCtx, TimelineRowActivityCtx, type TimelineRow } from "./timelineRowContext";
import { MESSAGE_HEADING_LEVEL, MessageAuthorHeading } from "./TimelineRowParts";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { CrossModelTurnFooter } from "../../custom/CrossModelTurnFooter";

// The product name labels replies with no named assistant; brand names stay untranslated.
const FALLBACK_AUTHOR = "Stardust";

function AutomaticMessageDisclosure({
  enabled,
  revealForCitation,
  text,
  children,
}: {
  enabled: boolean;
  revealForCitation: boolean;
  text: string;
  children: ReactNode;
}) {
  const uiText = useUiText();
  const [revealed, setRevealed] = useState(false);
  if (enabled && revealForCitation && !revealed) setRevealed(true);
  if (enabled && !revealed && !revealForCitation && mentionsInternalBrand(text)) {
    return (
      <Button size="sm" variant="outline" onClick={() => setRevealed(true)}>
        {uiText("Show original message")}
      </Button>
    );
  }
  return children;
}

export function AssistantTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "message" }> }) {
  const ctx = use(TimelineRowCtx);
  const keepAliveHidden = use(KeepAliveHiddenContext);
  const gt = useGT();
  // The timeline holds a streaming message's row while only its text grows.
  const liveText = useAssistantMessageText(
    !keepAliveHidden && row.message.streaming ? ctx.threadRef : null,
    row.projectedItem?.item.id,
  );
  const author =
    (row.message.runId && ctx.assistantNamesByRun?.get(row.message.runId)) ||
    ctx.assistantName ||
    FALLBACK_AUTHOR;
  const text = liveText ?? row.message.text;
  const messageText =
    text || (row.message.streaming || row.suppressEmptyResponse ? "" : gt("(empty response)"));

  return (
    <>
      <div className="relative min-w-0 text-stardust-body leading-relaxed [&_.chat-markdown]:text-stardust-body [&_.chat-markdown]:leading-relaxed">
        <MessageAuthorHeading>{author}</MessageAuthorHeading>
        {ctx.assistantResponseAvatar ? (
          <div
            aria-hidden
            className="mb-2.5 flex items-center gap-2.5 text-xs text-muted-foreground"
          >
            {ctx.assistantResponseAvatar}
            <span className="text-sm font-semibold tracking-tight text-foreground">{author}</span>
            {ctx.assistantResponseModel ? (
              <>
                <span>
                  {formatModelSlugName(ctx.assistantResponseModel.model)}
                  {ctx.assistantResponseModel.options
                    ?.filter((option) => option.id === "reasoningEffort")
                    .map((option) => " \u00b7 " + String(option.value))}
                </span>
                <time dateTime={row.message.createdAt}>
                  {new Intl.DateTimeFormat(undefined, {
                    hour: "2-digit",
                    minute: "2-digit",
                  }).format(new Date(row.message.createdAt))}
                </time>
              </>
            ) : null}
          </div>
        ) : null}
        <div data-thread-find-text="true">
          <AssistantCitationSource
            messageId={row.message.id}
            {...(ctx.threadRef ? { threadRef: ctx.threadRef } : {})}
            itemKey={row.id}
            request={ctx.citationRequest}
            listRef={ctx.listRef}
          >
            <AutomaticMessageDisclosure
              key={row.message.id}
              enabled={row.automated === true}
              revealForCitation={ctx.citationRequest?.citation.messageId === row.message.id}
              text={messageText}
            >
              <ChatMarkdown
                text={messageText}
                renderInsights
                cwd={ctx.markdownCwd}
                agentDirectories={() =>
                  ctx.threadRef && row.projectedItem
                    ? agentWorkingDirectories(readThreadTurnItems(ctx.threadRef), row.projectedItem)
                    : []
                }
                threadRef={ctx.threadRef ?? undefined}
                isStreaming={Boolean(row.message.streaming)}
                streamingId={row.message.id}
                lineBreaks={shouldPreserveAssistantLineBreaks(messageText)}
                skills={ctx.skills}
                headingLevelOffset={MESSAGE_HEADING_LEVEL}
                onUseArtifactTemplate={ctx.onUseArtifactTemplate}
                onRunShellCommand={ctx.onRunShellCommand}
                onImageExpand={ctx.onImageExpand}
              />
            </AutomaticMessageDisclosure>
          </AssistantCitationSource>
        </div>
        {!row.showAssistantMeta && row.projectedItem?.item.status === "interrupted" ? (
          <div className="mt-1.5 flex">
            <AssistantStatusBadge status="interrupted" />
          </div>
        ) : null}
        {row.showAssistantMeta ? (
          <AssistantMessageMeta
            className="mt-1.5"
            projectedItem={row.projectedItem}
            message={row.message}
            showCopyButton={row.showAssistantCopyButton}
            copyStreaming={row.assistantCopyStreaming}
          />
        ) : null}
      </div>
    </>
  );
}

/** Text an agent sent with `send_to_user`, shown as its own words. */
export function SentMessageTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "sent-message" }>;
}) {
  const ctx = use(TimelineRowCtx);

  return (
    <div className="min-w-0 px-1 py-0.5">
      <MessageAuthorHeading>{FALLBACK_AUTHOR}</MessageAuthorHeading>
      {/* Sent messages have no message id; citations name their turn item instead. */}
      <AssistantCitationSource
        messageId={MessageId.make(row.id)}
        {...(ctx.threadRef ? { threadRef: ctx.threadRef } : {})}
        itemKey={row.id}
        request={ctx.citationRequest}
        listRef={ctx.listRef}
      >
        <AutomaticMessageDisclosure
          key={row.id}
          enabled={row.automated === true}
          revealForCitation={ctx.citationRequest?.citation.messageId === row.id}
          text={row.text}
        >
          <ChatMarkdown
            text={row.text}
            cwd={ctx.markdownCwd}
            threadRef={ctx.threadRef ?? undefined}
            lineBreaks={shouldPreserveAssistantLineBreaks(row.text)}
            skills={ctx.skills}
            headingLevelOffset={MESSAGE_HEADING_LEVEL}
            onUseArtifactTemplate={ctx.onUseArtifactTemplate}
            onRunShellCommand={ctx.onRunShellCommand}
            onImageExpand={ctx.onImageExpand}
          />
        </AutomaticMessageDisclosure>
      </AssistantCitationSource>
    </div>
  );
}

function AssistantForkButton({
  projectedItem,
}: {
  readonly projectedItem: NonNullable<Extract<TimelineRow, { kind: "message" }>["projectedItem"]>;
}) {
  const ctx = use(TimelineRowCtx);
  const keepAliveHidden = use(KeepAliveHiddenContext);
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const support = useV2ItemSupport(
    keepAliveHidden
      ? null
      : {
          environmentId: ctx.activeThreadEnvironmentId,
          sourceThreadId: projectedItem.sourceThreadId,
          sourceItemId: projectedItem.sourceItemId,
        },
  );
  const canFork = canForkProjectedAssistantItem({
    projectedItem,
    capabilities: support.providerSession?.capabilities,
  });

  const onForkFromRun = ctx.onForkFromRun;
  if (!canFork || onForkFromRun === undefined || projectedItem.item.runId === null) return null;
  const runId = projectedItem.item.runId;

  return (
    <SharedTooltipTrigger
      side="bottom"
      render={
        <Button
          type="button"
          size="xs"
          variant="ghost"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void onForkFromRun({ sourceThreadId: projectedItem.sourceThreadId, runId }).finally(
              () => setBusy(false),
            );
          }}
          aria-label={gt("Fork from this response")}
        />
      }
      label={
        <>
          <T>Fork from this response</T>
        </>
      }
    >
      <GitForkIcon className={cn("size-3", busy && "opacity-50")} />
    </SharedTooltipTrigger>
  );
}

export function AssistantMetaTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "assistant-meta" }>;
}) {
  return (
    <div className="px-1">
      <AssistantMessageMeta
        className="mt-0.5"
        projectedItem={row.projectedItem}
        message={row.message}
        showCopyButton={row.showAssistantCopyButton}
        copyStreaming={row.assistantCopyStreaming}
        alwaysVisible
      />
    </div>
  );
}

function ChangedFilesRow({ message }: { message: ChatMessage }) {
  const { threadRef, changesByMessage } = use(TimelineRowCtx);
  const gt = useGT();
  const summary = changesByMessage?.get(message.id);
  if (
    !threadRef ||
    !summary ||
    message.streaming ||
    (summary.status !== "ready" && !summary.repositories?.length)
  )
    return null;
  const { totals } = turnChanges(summary);
  if (!totals.count) return null;
  return (
    <button
      type="button"
      data-turn-changes=""
      className="mt-3 flex min-h-10 w-full cursor-pointer items-center gap-2.5 rounded-xl bg-(--glimmer-raise)/60 px-3.5 text-sm font-medium ring-1 ring-inset ring-(--glimmer-line)/75 transition-colors hover:bg-(--glimmer-hover) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      onClick={() => {
        useDiffPanelStore.getState().selectTurn(threadRef, summary.runId);
        useRightPanelStore.getState().open(threadRef, "diff");
      }}
    >
      <FilesIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="me-auto truncate">
        {gt("{count, plural, one {Changed {count} file} other {Changed {count} files}}", {
          count: totals.count,
        })}
      </span>
      <span className="inline-flex shrink-0 items-center gap-2 font-mono text-xs tabular-nums">
        <span className="text-diff-addition-foreground">+{totals.additions}</span>
        <span className="text-diff-deletion-foreground">−{totals.deletions}</span>
      </span>
      <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </button>
  );
}

function AssistantMessageMeta({
  className,
  projectedItem,
  message,
  showCopyButton,
  copyStreaming,
  alwaysVisible = false,
}: {
  className?: string;
  projectedItem?: Extract<TimelineRow, { kind: "message" }>["projectedItem"];
  message: ChatMessage;
  showCopyButton: boolean;
  copyStreaming: boolean;
  alwaysVisible?: boolean;
}) {
  const ctx = use(TimelineRowCtx);
  const m = useMessages();

  return (
    <>
      <div
        data-assistant-message-meta=""
        className={cn(
          "flex min-w-0 items-center gap-2 text-xs tabular-nums transition-opacity duration-200 max-sm:gap-1",
          alwaysVisible
            ? "opacity-100"
            : "opacity-0 pointer-coarse:opacity-100 focus-within:opacity-100 group-hover/assistant:opacity-100",
          className,
        )}
      >
        {projectedItem && projectedItem.item.status !== "completed" ? (
          <AssistantStatusBadge status={projectedItem.item.status} />
        ) : null}
        <AssistantCopyButton
          message={message}
          showCopyButton={showCopyButton}
          streaming={copyStreaming}
        />
        {projectedItem?.item.type === "assistant_message" ? (
          <AssistantForkButton projectedItem={projectedItem} />
        ) : null}
        {!message.streaming && projectedItem ? (
          <AssistantReplyButton message={message} itemId={projectedItem.sourceItemId} />
        ) : null}
        {!message.streaming && (
          <SharedTooltipTrigger
            side="bottom"
            render={
              <p className="shrink-0 whitespace-nowrap text-muted-foreground text-xs tabular-nums" />
            }
            label={formatChatTimestampTooltip(message.updatedAt, ctx.timestampFormat, m)}
          >
            {formatDayAwareTimestamp(
              message.updatedAt,
              ctx.timestampFormat,
              undefined,
              undefined,
              m,
            )}
          </SharedTooltipTrigger>
        )}
        <CrossModelTurnFooter projectedItem={projectedItem} message={message} />
      </div>
      <ChangedFilesRow message={message} />
    </>
  );
}

function AssistantReplyButton({ message, itemId }: { message: ChatMessage; itemId: TurnItemId }) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const { threadRef, onReplyToResponse } = ctx;
  if (!threadRef || !onReplyToResponse || !message.text.trim()) return null;

  const reply = () => {
    // The meta row can sit below trailing tool rows, so the message may be virtualized away.
    const source = [
      ...document.querySelectorAll<HTMLElement>("[data-assistant-citation-source]"),
    ].find(
      (element) =>
        element.dataset.assistantCitationSource === message.id &&
        element.dataset.assistantCitationThread === threadRef.threadId &&
        element.dataset.assistantCitationEnvironment === threadRef.environmentId,
    );
    const opening = captureAssistantMessageOpening(source ?? null, message.text);
    if (!opening) return;
    onReplyToResponse(
      responseContextRecord({
        citation: { version: 1, ...threadRef, messageId: message.id, ...opening },
        itemId,
        subagents: readResponseSubagents(threadRef, itemId),
      }),
    );
  };

  return (
    <SharedTooltipTrigger
      side="bottom"
      render={
        <Button
          type="button"
          size="xs"
          variant="ghost-muted"
          onClick={reply}
          aria-label={gt("Reply to this response")}
        />
      }
      label={
        <>
          <T>Reply to this response</T>
        </>
      }
    >
      <ReplyIcon className="size-3" />
    </SharedTooltipTrigger>
  );
}

function AssistantStatusBadge({ status }: { status: string }) {
  return <span className="text-xs text-muted-foreground">{status}</span>;
}

function AssistantCopyButton({
  message,
  showCopyButton,
  streaming,
}: {
  message: ChatMessage;
  showCopyButton: boolean;
  streaming: boolean;
}) {
  const assistantCopyState = resolveAssistantMessageCopyState({
    text: message.text ?? null,
    showCopyButton,
    streaming,
  });

  if (!assistantCopyState.visible) {
    return null;
  }

  return (
    <MessageCopyButton text={assistantCopyState.text ?? ""} variant="ghost" tooltipSide="bottom" />
  );
}

export function ProposedPlanTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "proposed-plan" }>;
}) {
  const ctx = use(TimelineRowCtx);

  return (
    <div className="min-w-0 px-1 py-0.5">
      <ProposedPlanCard
        planMarkdown={row.proposedPlan.planMarkdown}
        environmentId={ctx.activeThreadEnvironmentId}
        threadRef={ctx.threadRef ?? undefined}
        cwd={ctx.markdownCwd}
        workspaceRoot={ctx.workspaceRoot}
        findActive={ctx.findActive}
      />
    </div>
  );
}

export function HtmlRenderTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "html-render" }>;
}) {
  const ctx = use(TimelineRowCtx);
  const { onAppFullscreenChange } = ctx;
  const onFullscreenChange = (fullscreen: boolean) => onAppFullscreenChange(row.id, fullscreen);

  if (ctx.renderHtmlRender) {
    return <div className="min-w-0 px-1">{ctx.renderHtmlRender(row)}</div>;
  }
  return (
    <div className="html-preview-lane min-w-0 px-1">
      <HtmlRenderFrame
        key={row.htmlRender.attachmentId}
        environmentId={ctx.activeThreadEnvironmentId}
        htmlRender={row.htmlRender}
        threadRef={ctx.threadRef ?? undefined}
        onFullscreenChange={onFullscreenChange}
      />
    </div>
  );
}

export function McpAppTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "mcp-app" }> }) {
  const ctx = use(TimelineRowCtx);
  const { awaitingUser } = use(TimelineRowActivityCtx);

  return (
    <div className="min-w-0 px-1">
      <McpAppFrame
        key={row.mcpApp.attachmentId}
        environmentId={ctx.activeThreadEnvironmentId}
        threadId={row.sourceThreadId}
        conversationThreadId={ctx.threadRef?.threadId ?? row.sourceThreadId}
        itemId={row.itemId}
        revision={row.revision}
        app={row.mcpApp}
        onSendMessage={ctx.onSendAppMessage}
        awaitingUser={awaitingUser}
        onFullscreenChange={(fullscreen) => ctx.onAppFullscreenChange(row.id, fullscreen)}
      />
    </div>
  );
}
