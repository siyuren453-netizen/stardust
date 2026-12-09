import { useGT } from "gt-react";
import { ArrowUpIcon, AtSignIcon, PlusIcon, XIcon } from "lucide-react";
import type { ComponentProps, Dispatch, RefObject, SetStateAction } from "react";
import { Button } from "../components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import { Textarea } from "../components/ui/textarea";
import { cn } from "../lib/utils";
import { markActiveComposerTarget } from "./activeComposerRegistry";
import type { AssistantAvatar } from "./AssistantAvatar";
import { BotGroupMemberAvatar } from "./BotGroupFaceCluster";
import type { EnvironmentId } from "@t3tools/contracts";
import type { RoomComposerDraft, RoomDraftImageFile } from "./groupRoomAttachments";
import { useAssistantText } from "./i18n/assistantText";
import {
  GROUP_ROOM_ALL_MENTION_TOKENS,
  useOrchestratorRoomsText,
} from "./i18n/orchestratorRoomsText";
import {
  applyMentionSuggestion,
  findActiveMentionQuery,
  type GroupChatRoom,
  type GroupRoomParticipant,
} from "./orchestratorRooms";

interface MentionOptionItem {
  readonly key: string;
  readonly token: string;
  readonly label: string;
  readonly secondary?: string | undefined;
  readonly member?: GroupRoomParticipant | undefined;
}

interface GroupChatRoomsComposerProps {
  readonly activeRoom: GroupChatRoom;
  readonly activeRoomId: string | null;
  readonly activeEnvironmentId: EnvironmentId | null;
  readonly isActiveRoomRunning: boolean;
  readonly activeEnvironmentOnline: boolean;
  readonly activeEnvironmentOperable: boolean;
  readonly summarized: boolean;
  readonly effectiveMaxRounds: number;
  readonly composerText: string;
  readonly setComposerText: Dispatch<SetStateAction<string>>;
  readonly files: readonly RoomDraftImageFile[];
  readonly fileInput: RefObject<HTMLInputElement | null>;
  readonly composerContainerRef: RefObject<HTMLDivElement | null>;
  readonly preparingFiles: boolean;
  readonly updateRoomDraft: (
    roomId: string | null,
    updater: (draft: RoomComposerDraft) => RoomComposerDraft,
  ) => void;
  readonly mentionCaretPos: number | null;
  readonly setMentionCaretPos: Dispatch<SetStateAction<number | null>>;
  readonly mentionSelectedIndex: number;
  readonly setMentionSelectedIndex: Dispatch<SetStateAction<number>>;
  readonly mentionDismissedStart: number | null;
  readonly setMentionDismissedStart: Dispatch<SetStateAction<number | null>>;
  readonly roomMemberAvatar: (
    member: GroupRoomParticipant | undefined,
  ) => ComponentProps<typeof AssistantAvatar>["preset"];
  readonly handleAttachFiles: (files: readonly File[]) => Promise<void>;
  readonly handleInsertMention: (token: string) => void;
  readonly handleSendRoomMessage: () => Promise<void>;
}

export function GroupChatRoomsComposer({
  activeRoom,
  activeRoomId,
  activeEnvironmentId,
  isActiveRoomRunning,
  activeEnvironmentOnline,
  activeEnvironmentOperable,
  summarized,
  effectiveMaxRounds: _effectiveMaxRounds,
  composerText,
  setComposerText,
  files,
  fileInput,
  composerContainerRef,
  preparingFiles,
  updateRoomDraft,
  mentionCaretPos,
  setMentionCaretPos,
  mentionSelectedIndex,
  setMentionSelectedIndex,
  mentionDismissedStart,
  setMentionDismissedStart,
  roomMemberAvatar,
  handleAttachFiles,
  handleInsertMention,
  handleSendRoomMessage,
}: GroupChatRoomsComposerProps) {
  const { t } = useOrchestratorRoomsText();
  const assistantText = useAssistantText();
  const activeMentionQuery =
    !isActiveRoomRunning && mentionCaretPos !== null
      ? findActiveMentionQuery(composerText, mentionCaretPos)
      : null;
  const isMentionDismissed =
    activeMentionQuery !== null && mentionDismissedStart === activeMentionQuery.start;
  const mentionOptions: readonly MentionOptionItem[] = (() => {
    if (!activeRoom || activeMentionQuery === null || isMentionDismissed) return [];
    const q = activeMentionQuery.query.toLowerCase();
    const candidates: MentionOptionItem[] = [];
    if (q.length === 0 || GROUP_ROOM_ALL_MENTION_TOKENS.some((token) => token.includes(q))) {
      candidates.push({
        key: "__all__",
        token: "all",
        label: t("Mention all"),
      });
    }
    for (const member of activeRoom.participants) {
      if (
        q.length === 0 ||
        member.handle.toLowerCase().includes(q) ||
        member.name.toLowerCase().includes(q)
      ) {
        candidates.push({
          key: member.id,
          token: member.handle,
          label: member.name,
          secondary: `@${member.handle}`,
          member,
        });
      }
    }
    return candidates;
  })();
  const clampedMentionIndex =
    mentionOptions.length > 0
      ? ((mentionSelectedIndex % mentionOptions.length) + mentionOptions.length) %
        mentionOptions.length
      : 0;

  const gt = useGT();
  const applyMentionOption = (option: MentionOptionItem) => {
    if (!activeMentionQuery) return;
    const applied = applyMentionSuggestion(composerText, activeMentionQuery, option.token);
    setComposerText(applied.text);
    setMentionCaretPos(null);
    setMentionDismissedStart(null);
    setMentionSelectedIndex(0);
    const textarea = composerContainerRef.current?.querySelector<HTMLTextAreaElement>("textarea");
    if (textarea) {
      textarea.focus();
      requestAnimationFrame(() => {
        textarea.setSelectionRange(applied.caretPosition, applied.caretPosition);
      });
    }
  };

  return (
    <footer className="a-room-composer-wrap">
      <div className="a-room-composer relative">
        {/* Inline @mention autocomplete listbox */}
        {mentionOptions.length > 0 ? (
          <div
            role="listbox"
            aria-label={t("Mention menu label")}
            className="absolute right-0 bottom-full left-0 z-20 mb-1.5 max-h-56 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-md"
          >
            {mentionOptions.map((option, index) => {
              const active = index === clampedMentionIndex;
              return (
                <button
                  key={option.key}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    applyMentionOption(option);
                  }}
                  onMouseEnter={() => setMentionSelectedIndex(index)}
                  className={cn(
                    "flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors",
                    active
                      ? "bg-accent text-accent-foreground"
                      : "text-popover-foreground hover:bg-accent/60",
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    {option.member ? (
                      <BotGroupMemberAvatar
                        member={option.member}
                        environmentId={activeEnvironmentId ?? undefined}
                        preset={roomMemberAvatar(option.member)}
                        seed={option.member.id}
                        size="sm"
                        className="size-5"
                      />
                    ) : (
                      <AtSignIcon aria-hidden className="size-3.5 text-muted-foreground" />
                    )}
                    <span className="truncate font-medium">{option.label}</span>
                  </span>
                  {option.secondary ? (
                    <span className="shrink-0 font-mono text-2xs text-muted-foreground">
                      {option.secondary}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        ) : null}

        <div
          ref={composerContainerRef}
          className="text-stardust-body [&_textarea]:resize-none"
          onFocusCapture={() => {
            if (activeRoomId !== null) markActiveComposerTarget(`rooms:${activeRoomId}`);
          }}
        >
          <Textarea
            unstyled
            size="sm"
            rows={1}
            value={composerText}
            disabled={isActiveRoomRunning}
            onChange={(event) => {
              const nextValue = event.currentTarget.value;
              const nextCaret = event.currentTarget.selectionStart ?? nextValue.length;
              setComposerText(nextValue);
              setMentionCaretPos(nextCaret);
              setMentionSelectedIndex(0);
              setMentionDismissedStart(null);
            }}
            onClick={(event) => {
              setMentionCaretPos(event.currentTarget.selectionStart ?? composerText.length);
            }}
            onKeyUp={(event) => {
              if (
                event.key === "ArrowDown" ||
                event.key === "ArrowUp" ||
                event.key === "Enter" ||
                event.key === "Tab" ||
                event.key === "Escape"
              ) {
                return;
              }
              setMentionCaretPos(event.currentTarget.selectionStart ?? composerText.length);
            }}
            onPaste={(event) => {
              const pastedImages: File[] = [];
              for (const item of Array.from(event.clipboardData?.items ?? [])) {
                if (item.kind === "file" && item.type.startsWith("image/")) {
                  const file = item.getAsFile();
                  if (file) pastedImages.push(file);
                }
              }
              if (pastedImages.length > 0) {
                event.preventDefault();
                void handleAttachFiles(pastedImages);
              }
            }}
            onKeyDown={(event) => {
              if (mentionOptions.length > 0) {
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  setMentionSelectedIndex((prev) => prev + 1);
                  return;
                }
                if (event.key === "ArrowUp") {
                  event.preventDefault();
                  setMentionSelectedIndex((prev) => prev - 1);
                  return;
                }
                if (
                  (event.key === "Enter" && !event.ctrlKey && !event.metaKey) ||
                  event.key === "Tab"
                ) {
                  event.preventDefault();
                  const chosen = mentionOptions[clampedMentionIndex];
                  if (chosen) applyMentionOption(chosen);
                  return;
                }
                if (event.key === "Escape") {
                  event.preventDefault();
                  if (activeMentionQuery) {
                    setMentionDismissedStart(activeMentionQuery.start);
                  }
                  return;
                }
              }
              if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
                event.preventDefault();
                void handleSendRoomMessage();
              }
            }}
            placeholder={
              summarized
                ? t("Room follow-up placeholder")
                : gt("Type a topic for everyone, or click a member above…")
            }
            aria-label={t("Room input placeholder")}
          />
        </div>
        {files.length > 0 ? (
          <div className="flex flex-wrap gap-1.5 px-2">
            {files.map((item) => (
              <div
                key={item.id}
                className="inline-flex items-center gap-1.5 rounded-md border border-border bg-secondary/50 py-0.5 pr-1 pl-1.5 text-2xs"
              >
                {item.previewUrl ? (
                  <img
                    src={item.previewUrl}
                    alt={item.name}
                    className="size-5 shrink-0 rounded object-cover"
                  />
                ) : null}
                <span className="max-w-32 truncate">{item.name}</span>
                <Button
                  size="icon-micro"
                  variant="ghost-muted"
                  aria-label={t("Remove image", { name: item.name })}
                  disabled={preparingFiles}
                  onClick={() =>
                    updateRoomDraft(activeRoomId, (draft) => ({
                      ...draft,
                      files: draft.files.filter((candidate) => candidate.id !== item.id),
                    }))
                  }
                >
                  <XIcon aria-hidden />
                </Button>
              </div>
            ))}
          </div>
        ) : null}
        <div className="a-room-composer-foot">
          <div className="flex items-center gap-1">
            <input
              ref={fileInput}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              multiple
              hidden
              onChange={(event) => {
                const picked = Array.from(event.currentTarget.files ?? []);
                event.currentTarget.value = "";
                void handleAttachFiles(picked);
              }}
            />
            <button
              type="button"
              className="a-btn-ghost"
              aria-label={assistantText("Attach file")}
              disabled={isActiveRoomRunning || preparingFiles}
              onClick={() => fileInput.current?.click()}
            >
              <PlusIcon className="size-3.5" aria-hidden="true" />
              <span>{gt("Add file")}</span>
            </button>
            <Popover>
              <PopoverTrigger
                render={
                  <button type="button" className="a-btn-ghost" disabled={isActiveRoomRunning} />
                }
              >
                <span>@ {t("Mention participants")}</span>
              </PopoverTrigger>
              <PopoverPopup align="start" width="sm" padding="compact">
                <div className="grid gap-1">
                  <Button
                    size="xs"
                    variant="ghost-muted"
                    onClick={() => handleInsertMention("all")}
                  >
                    {t("Mention all")}
                  </Button>
                  {activeRoom.participants.map((member) => (
                    <Button
                      key={member.id}
                      size="xs"
                      variant="ghost-muted"
                      onClick={() => handleInsertMention(member.handle)}
                    >
                      {member.name}
                    </Button>
                  ))}
                </div>
              </PopoverPopup>
            </Popover>
          </div>

          <div className="a-composer-right">
            <span className="whitespace-nowrap">
              <span className="a-kbd">Enter</span> {gt("Send")}
            </span>
            <button
              type="button"
              aria-label={t("Send message")}
              disabled={
                preparingFiles ||
                isActiveRoomRunning ||
                !composerText.trim() ||
                !activeRoom.participants.length ||
                !activeEnvironmentOnline ||
                !activeEnvironmentOperable
              }
              onClick={() => void handleSendRoomMessage()}
              className="inline-flex size-7.5 cursor-pointer items-center justify-center rounded-lg bg-(--a-accent) text-white transition-colors hover:bg-(--a-accent-hover) disabled:cursor-default"
            >
              <ArrowUpIcon className="size-3.75" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </footer>
  );
}
