import { BotGroupMemberAvatar } from "./BotGroupFaceCluster";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { ProviderDriverKind, type EnvironmentId, type ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ProviderInstanceIcon } from "../components/chat/ProviderInstanceIcon";
import { inferDirectionADriverKind, shortProviderDisplayName } from "./directionAFormat";
import { isAttachmentOnlyBootstrapPrompt } from "@t3tools/shared/composerContextReferences";
import {
  ArrowUpRightIcon,
  Columns2Icon,
  CopyIcon,
  FileTextIcon,
  ImageIcon,
  ListTodoIcon,
  RotateCcwIcon,
} from "lucide-react";
import ChatMarkdown from "../components/ChatMarkdown";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import type { AssistantAvatar } from "./AssistantAvatar";
import type { useGroupRoomRunSnapshot } from "./groupRoomRunManager";
import { shortModelName } from "./GroupRoomsSidebarList";
import { useOrchestratorRoomsText } from "./i18n/orchestratorRoomsText";
import {
  isGroupRoomPassReply,
  type GroupChatRoom,
  type GroupRoomMessage,
  type GroupRoomParticipant,
} from "./orchestratorRooms";
import type { ComponentProps, RefObject } from "react";
import {
  type buildDiscussionMetaMap,
  formatRoomMessageTime,
  formatBytesShort,
  statusBadgeMeta,
} from "./groupRoomPageLogic";
import { getRoomAttachmentPreview } from "./groupRoomAttachments";
export function GroupRoomTimeline({
  discussionMeta,
  latestDiscussion,
  activeRoom,
  activeProject,
  activeEnvironmentOnline,
  activeEnvironmentOperable,
  isActiveRoomRunning,
  timelineScrollRef,
  handleTimelineScroll,
  liveReplyByMessageId,
  topicResetIndex,
  roomMemberAvatar,
  isRoomHost,
  handleGenerateSummary,
  handleCopySummaryMarkdown,
  handleCreateTaskFromConclusion,
  handleRetryMessage,
  openThreadPrimary,
  openThreadSplit,
  onSelectTemplate,
}: {
  readonly discussionMeta: ReturnType<typeof buildDiscussionMetaMap>;
  readonly latestDiscussion: GroupRoomMessage | undefined;
  readonly activeRoom: GroupChatRoom;
  readonly activeProject: EnvironmentProject | null;
  readonly activeEnvironmentOnline: boolean;
  readonly activeEnvironmentOperable: boolean;
  readonly isActiveRoomRunning: boolean;
  readonly timelineScrollRef: RefObject<HTMLDivElement | null>;
  readonly handleTimelineScroll: () => void;
  readonly liveReplyByMessageId: ReturnType<typeof useGroupRoomRunSnapshot>["liveReplyByMessageId"];
  readonly topicResetIndex: number;
  readonly roomMemberAvatar: (
    member: GroupRoomParticipant | undefined,
  ) => ComponentProps<typeof AssistantAvatar>["preset"];
  readonly isRoomHost: (id: string | undefined) => boolean;
  readonly handleGenerateSummary: (messageId?: string) => void;
  readonly handleCopySummaryMarkdown: (markdown: string) => Promise<void>;
  readonly handleCreateTaskFromConclusion: (topic: string, conclusion: string) => void;
  readonly handleRetryMessage: (messageId: string) => void;
  readonly openThreadPrimary: (environmentId: EnvironmentId, threadId: ThreadId) => void;
  readonly openThreadSplit: (
    environmentId: EnvironmentId,
    threadId: ThreadId,
    title: string,
  ) => void;
  readonly onSelectTemplate?: (prompt: string) => void;
}) {
  const gt = useGT();
  const { t, locale } = useOrchestratorRoomsText();
  const castIcons =
    activeRoom.participants.length > 0
      ? activeRoom.participants.slice(0, 4).map((member) => {
          const driverKind = inferDirectionADriverKind(
            `${member.providerInstanceId} ${member.model} ${member.name}`,
          );
          return {
            key: member.id,
            driverKind,
            name: member.name || shortProviderDisplayName(driverKind),
          };
        })
      : [
          { key: "claude", driverKind: ProviderDriverKind.make("claudeAgent"), name: "Claude" },
          { key: "codex", driverKind: ProviderDriverKind.make("codex"), name: "Codex" },
          { key: "gemini", driverKind: ProviderDriverKind.make("antigravity"), name: "Gemini" },
        ];
  const templates = [
    {
      title: gt("Cross-model architecture review"),
      desc: gt("Critique architecture, edge cases, and risk from different angles"),
      prompt: gt(
        "Please review this plan from architecture complexity, edge cases, and change risk, then synthesize consensus.",
      ),
    },
    {
      title: gt("Parallel root-cause debugging"),
      desc: gt("Inspect code and logs together to converge on the real cause"),
      prompt: gt(
        "Please inspect recent changes and error logs to find the most likely root cause and verification steps.",
      ),
    },
    {
      title: gt("Paper logic & consistency check"),
      desc: gt("Check arguments, numbers, and section transitions together"),
      prompt: gt(
        "Please review this chapter for argument logic, data consistency, and alignment between charts and conclusions.",
      ),
    },
  ];
  return (
    <div
      ref={timelineScrollRef}
      onScroll={handleTimelineScroll}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto px-5.5 py-4 scrollbar-gutter-both"
    >
      {activeRoom.messages.length === 0 ? (
        <section className="a-room-empty" aria-label={gt("Quick start discussion")}>
          <div className="a-room-empty-inner">
            <div className="a-room-cast" aria-hidden="true">
              {castIcons.map((item) => (
                <ProviderInstanceIcon
                  key={item.key}
                  driverKind={item.driverKind}
                  displayName={item.name}
                  showBadge={false}
                  iconClassName="size-6"
                  className="size-6 shrink-0"
                />
              ))}
            </div>

            <h2 className="a-room-empty-title">
              {gt("Pick a template to start, or post your topic directly")}
            </h2>

            <div className="a-room-templates" role="group" aria-label={gt("Discussion templates")}>
              {templates.map((tpl) => (
                <button
                  key={tpl.title}
                  type="button"
                  className="a-room-tpl"
                  onClick={() => onSelectTemplate?.(tpl.prompt)}
                >
                  <span className="a-room-tpl-title">{tpl.title}</span>
                  <span className="a-room-tpl-desc">{tpl.desc}</span>
                </button>
              ))}
            </div>
          </div>
        </section>
      ) : (
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-3.5">
          {activeRoom.messages.map((message, messageIndex) => {
            if (message.role === "system") {
              const completion = discussionMeta.byCompletionId.get(message.id);
              if (completion) {
                if (completion.hasRealSummary) {
                  return (
                    <div
                      key={message.id}
                      role="status"
                      className="flex flex-col items-center gap-1 py-1 text-center"
                    >
                      <span className="rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground">
                        {t("Discussion complete")} · {t("{count} rounds", { count: message.round })}
                      </span>
                      {message.text ? (
                        <span className="text-2xs text-muted-foreground">{message.text}</span>
                      ) : null}
                    </div>
                  );
                }
                const fallbackConclusionText = completion.replies
                  .map((reply) => `${reply.authorName}\n${reply.text}`)
                  .join("\n\n");
                return (
                  <article key={message.id} className="ml-8 grid gap-2">
                    <div className="mx-auto rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground">
                      {t("Discussion complete")}
                    </div>
                    <section className="rounded-lg border border-border bg-background">
                      <footer className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                        <span className="text-xs text-muted-foreground">
                          {t("Participants count", { count: completion.replies.length })} ·{" "}
                          {t("{count} rounds", { count: message.round })}
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {completion.replies.length > 0 ? (
                            <>
                              <Button
                                size="xs"
                                variant="ghost"
                                disabled={
                                  isActiveRoomRunning ||
                                  !activeProject ||
                                  !activeEnvironmentOnline ||
                                  !activeEnvironmentOperable
                                }
                                onClick={() => handleGenerateSummary()}
                              >
                                <FileTextIcon aria-hidden />
                                {t("Generate summary")}
                              </Button>
                              <Button
                                size="xs"
                                variant="ghost"
                                onClick={() =>
                                  void handleCopySummaryMarkdown(fallbackConclusionText)
                                }
                              >
                                <CopyIcon aria-hidden />
                                {t("Copy markdown")}
                              </Button>
                              <Button
                                size="xs"
                                variant="outline"
                                disabled={
                                  !activeProject ||
                                  !activeEnvironmentOnline ||
                                  !activeEnvironmentOperable
                                }
                                onClick={() =>
                                  handleCreateTaskFromConclusion(
                                    completion.topic,
                                    fallbackConclusionText,
                                  )
                                }
                              >
                                <ListTodoIcon aria-hidden />
                                {t("Create task from conclusion")}
                              </Button>
                            </>
                          ) : null}
                        </div>
                      </footer>
                    </section>
                  </article>
                );
              }
              return (
                <div
                  key={message.id}
                  role="status"
                  className="border-y border-border/60 px-3 py-1.5 text-center text-xs text-muted-foreground"
                >
                  <span className="break-words">{message.text}</span>
                </div>
              );
            }

            if (message.role === "user") {
              const displayText = isAttachmentOnlyBootstrapPrompt(message.text) ? "" : message.text;
              return (
                <div key={message.id} className="flex justify-end">
                  <article className="max-w-[90%] min-w-0 rounded-lg bg-muted px-3.5 py-2.5 text-foreground sm:max-w-2xl">
                    <div className="mb-1 flex items-center justify-between gap-3 text-2xs text-muted-foreground">
                      <span className="font-semibold text-foreground">
                        {message.authorName || t("You label")}
                      </span>
                      <span>{formatRoomMessageTime(message.createdAt, locale)}</span>
                    </div>
                    {displayText.trim().length > 0 ? (
                      <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-xs leading-relaxed">
                        {displayText}
                      </p>
                    ) : null}
                    {message.attachments && message.attachments.length > 0 ? (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {message.attachments.map((attachment) => {
                          const previewSrc =
                            attachment.previewDataUrl ?? getRoomAttachmentPreview(attachment.id);
                          return (
                            <figure
                              key={attachment.id}
                              className="flex items-center gap-2 overflow-hidden rounded-md border border-border/70 bg-background/80 p-1.5 text-2xs text-muted-foreground"
                            >
                              {previewSrc ? (
                                <img
                                  src={previewSrc}
                                  alt={attachment.name}
                                  className="size-10 shrink-0 rounded object-cover"
                                />
                              ) : (
                                <span className="grid size-10 shrink-0 place-items-center rounded bg-muted">
                                  <ImageIcon aria-hidden className="size-4" />
                                </span>
                              )}
                              <figcaption className="min-w-0">
                                <span className="block max-w-36 truncate font-medium text-foreground">
                                  {attachment.name}
                                </span>
                                <span>{formatBytesShort(attachment.sizeBytes)}</span>
                              </figcaption>
                            </figure>
                          );
                        })}
                      </div>
                    ) : null}
                  </article>
                </div>
              );
            }

            const badge = statusBadgeMeta(message.status);
            const displayedText = liveReplyByMessageId[message.id] ?? message.text;

            const participantAlive =
              message.participantId !== undefined &&
              activeRoom.participants.some((member) => member.id === message.participantId);
            const canRetryThisMessage =
              (message.status === "error" || message.status === "aborted") &&
              messageIndex > topicResetIndex &&
              participantAlive &&
              !isActiveRoomRunning &&
              activeProject !== null &&
              activeEnvironmentOnline &&
              activeEnvironmentOperable;

            // Real host structured summary card
            if (message.kind === "summary") {
              const summaryTopic =
                discussionMeta.topicBySummaryId.get(message.id) ?? latestDiscussion?.text ?? "";
              return (
                <article key={message.id} className="ml-8 grid gap-2">
                  <section
                    aria-label={t("Discussion summary")}
                    className="rounded-lg border border-primary/30 bg-background"
                  >
                    <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <FileTextIcon aria-hidden className="size-3.5 shrink-0 text-primary" />
                        <h3 className="text-stardust-body font-semibold text-foreground">
                          {t("Discussion summary")}
                        </h3>
                        <Badge size="sm" variant="info">
                          {t("Host summary badge")}
                        </Badge>
                        <span className="truncate text-xs text-muted-foreground">
                          {message.authorName}
                          {message.model ? ` · ${shortModelName(message.model)}` : ""}
                        </span>
                        {message.status !== "done" ? (
                          <Badge size="sm" variant={badge.variant}>
                            {t(badge.labelKey)}
                          </Badge>
                        ) : null}
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <span className="text-xs text-muted-foreground">
                          {t("{count} rounds", { count: message.round })}
                        </span>
                        {message.threadRef ? (
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() =>
                              openThreadPrimary(
                                message.threadRef!.environmentId as EnvironmentId,
                                message.threadRef!.threadId as ThreadId,
                              )
                            }
                          >
                            <span>{t("Open source thread")}</span>
                            <ArrowUpRightIcon aria-hidden />
                          </Button>
                        ) : null}
                      </div>
                    </header>

                    <div className="grid gap-2 px-3 py-2.5 text-stardust-body">
                      {displayedText.length > 0 ? (
                        <ChatMarkdown
                          text={displayedText}
                          isStreaming={message.status === "streaming"}
                          streamingId={message.id}
                          cwd={activeProject?.workspaceRoot}
                          {...(activeProject?.environmentId
                            ? { environmentId: activeProject.environmentId }
                            : {})}
                        />
                      ) : message.status === "streaming" || message.status === "pending" ? (
                        <p className="text-xs text-muted-foreground">{t("Generating summary")}</p>
                      ) : null}
                      {message.error ? (
                        <p className="break-words rounded-md border border-destructive/30 bg-destructive/8 px-2.5 py-1.5 text-2xs text-destructive">
                          {message.error}
                        </p>
                      ) : null}
                    </div>

                    <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/40 px-3 py-1.5">
                      <span className="text-xs text-muted-foreground">
                        {formatRoomMessageTime(message.updatedAt, locale)}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {canRetryThisMessage ? (
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => handleGenerateSummary(message.id)}
                          >
                            <RotateCcwIcon aria-hidden />
                            {t("Retry summary")}
                          </Button>
                        ) : null}
                        {displayedText.length > 0 && message.status === "done" ? (
                          <>
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => void handleCopySummaryMarkdown(displayedText)}
                            >
                              <CopyIcon aria-hidden />
                              {t("Copy markdown")}
                            </Button>
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={
                                !activeProject ||
                                !activeEnvironmentOnline ||
                                !activeEnvironmentOperable
                              }
                              onClick={() =>
                                handleCreateTaskFromConclusion(summaryTopic, displayedText)
                              }
                            >
                              <ListTodoIcon aria-hidden />
                              {t("Create task from conclusion")}
                            </Button>
                          </>
                        ) : null}
                      </div>
                    </footer>
                  </section>
                </article>
              );
            }

            // Quiet collapsed display for pure [PASS] early-stop responses
            const isPassMessage =
              message.isPass === true ||
              (message.status === "done" && isGroupRoomPassReply(displayedText));
            if (isPassMessage) {
              return (
                <article
                  key={message.id}
                  data-group-room-pass-message={message.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/50 bg-muted/35 px-3 py-1.5 text-xs text-muted-foreground"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <BotGroupMemberAvatar
                      member={activeRoom.participants.find(
                        ({ id }) => id === message.participantId,
                      )}
                      environmentId={activeProject?.environmentId}
                      preset={roomMemberAvatar(
                        activeRoom.participants.find(({ id }) => id === message.participantId),
                      )}
                      seed={message.participantId ?? message.authorName}
                      size="sm"
                      className="size-5"
                    />
                    <span className="truncate font-medium text-foreground">
                      {message.authorName}
                    </span>
                    <span>· {t("Pass reply label")}</span>
                    <span className="text-2xs">({t("Round badge", { round: message.round })})</span>
                  </div>
                  {message.threadRef ? (
                    <Button
                      size="xs"
                      variant="ghost-muted"
                      onClick={() =>
                        openThreadPrimary(
                          message.threadRef!.environmentId as EnvironmentId,
                          message.threadRef!.threadId as ThreadId,
                        )
                      }
                    >
                      <span>{t("Open source thread")}</span>
                      <ArrowUpRightIcon aria-hidden />
                    </Button>
                  ) : null}
                </article>
              );
            }

            return (
              <article key={message.id} className="flex min-w-0 flex-col gap-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <BotGroupMemberAvatar
                      member={activeRoom.participants.find(
                        ({ id }) => id === message.participantId,
                      )}
                      environmentId={activeProject?.environmentId}
                      preset={roomMemberAvatar(
                        activeRoom.participants.find(({ id }) => id === message.participantId),
                      )}
                      seed={message.participantId ?? message.authorName}
                      size="sm"
                      mood={
                        message.status === "streaming"
                          ? "working"
                          : message.status === "error"
                            ? "error"
                            : "idle"
                      }
                    />
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className="truncate text-stardust-body font-semibold text-foreground">
                        {message.authorName}
                      </span>
                      <span className="rounded bg-muted px-1.5 py-0.5 text-2xs text-muted-foreground">
                        {t(isRoomHost(message.participantId) ? "Room host" : "Room reply")}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {message.model ? `${shortModelName(message.model)} · ` : ""}
                        {formatRoomMessageTime(message.createdAt, locale)}
                      </span>
                      {message.status !== "done" ? (
                        <Badge size="sm" variant={badge.variant}>
                          {t(badge.labelKey)}
                        </Badge>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {canRetryThisMessage ? (
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => handleRetryMessage(message.id)}
                      >
                        <RotateCcwIcon aria-hidden />
                        {t("Retry member")}
                      </Button>
                    ) : null}
                    {message.threadRef ? (
                      <>
                        <span className="hidden md:inline-flex">
                          <SharedTooltipTrigger
                            label={t("Open in split")}
                            render={
                              <Button
                                size="icon-xs"
                                variant="ghost-muted"
                                aria-label={t("Open in split")}
                                onClick={() =>
                                  openThreadSplit(
                                    message.threadRef!.environmentId as EnvironmentId,
                                    message.threadRef!.threadId as ThreadId,
                                    `[${activeRoom.name}] ${message.authorName}`,
                                  )
                                }
                              >
                                <Columns2Icon aria-hidden />
                              </Button>
                            }
                          />
                        </span>
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() =>
                            openThreadPrimary(
                              message.threadRef!.environmentId as EnvironmentId,
                              message.threadRef!.threadId as ThreadId,
                            )
                          }
                        >
                          <span>{t("Open source thread")}</span>
                          <ArrowUpRightIcon aria-hidden />
                        </Button>
                      </>
                    ) : null}
                  </div>
                </div>

                {displayedText.length > 0 ? (
                  <ChatMarkdown
                    text={displayedText}
                    isStreaming={message.status === "streaming"}
                    streamingId={message.id}
                    cwd={activeProject?.workspaceRoot}
                    {...(activeProject?.environmentId
                      ? { environmentId: activeProject.environmentId }
                      : {})}
                    className="ml-8 max-w-[calc(100%-2rem)] rounded-lg border border-border bg-background px-3 py-2 text-sm leading-relaxed"
                  />
                ) : message.status === "streaming" || message.status === "pending" ? (
                  <p className="ml-8 text-2xs text-muted-foreground">{t(badge.labelKey)}…</p>
                ) : null}

                {message.error ? (
                  <p className="ml-8 break-words rounded-md border border-destructive/30 bg-destructive/8 px-2.5 py-1.5 text-2xs text-destructive">
                    {message.error}
                  </p>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
