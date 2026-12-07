import { useRef, useState } from "react";
import {
  AlertCircleIcon,
  CalendarIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  ListChecksIcon,
  MessageSquareIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { Link } from "@tanstack/react-router";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  BOT_ITEM_STATUSES,
  isBotItemTerminal,
  type BotHomeSnapshot,
  type BotHomeSummary,
  type BotItem,
  type BotItemStatus,
} from "@t3tools/shared/custom/orca-bot-types";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Textarea } from "../components/ui/textarea";
import { displayThreadTitle } from "../i18n";
import { cn } from "../lib/utils";
import { botThreadParams } from "./botConversations";
import { botHomeClient } from "./botHomeClient";
import { useAssistantLocale, useAssistantText } from "./i18n/assistantText";

const labels = {
  needs_you: "Needs you",
  in_progress: "In progress",
  waiting: "Waiting",
  planned: "Planned",
  open: "Open work item",
  closed: "Closed",
  done: "Done work item",
  dismissed: "Dismissed work item",
} as const;

const statusDotClass: Record<BotItemStatus, string> = {
  needs_you: "bg-warning",
  in_progress: "bg-primary",
  waiting: "bg-info",
  planned: "bg-muted-foreground/55",
  open: "bg-info",
  closed: "bg-muted-foreground/40",
  done: "bg-success",
  dismissed: "bg-muted-foreground/35",
};

function BotWorkItem({
  bot,
  item,
  hosts,
  active,
  canOperate,
  mutate,
}: {
  bot: BotHomeSnapshot;
  item: BotItem;
  hosts: readonly BotHomeSummary[];
  active: EnvironmentThreadShell;
  canOperate: boolean;
  mutate: (action: () => Promise<BotHomeSnapshot>) => Promise<boolean>;
}) {
  const t = useAssistantText();
  const locale = useAssistantLocale();
  const api = botHomeClient(active.environmentId);
  const [expanded, setExpanded] = useState(item.status === "needs_you");
  const [reply, setReply] = useState("");
  const [kind, setKind] = useState<"comment" | "decision">("comment");
  const assignable = hosts.filter((entry) => entry.id !== bot.id);
  const assignee =
    item.assignee === "owner"
      ? t("Me")
      : (hosts.find(({ id }) => id === item.assignee)?.name ?? item.assignee);
  const showOptions = !isBotItemTerminal(item.status) && Boolean(item.options?.length);
  const dueText = item.dueAt
    ? (() => {
        const parsed = Date.parse(item.dueAt);
        return Number.isFinite(parsed) ? new Date(parsed).toLocaleDateString(locale) : item.dueAt;
      })()
    : null;

  return (
    <article
      className={cn(
        "rounded-xl border bg-background/60 transition-colors",
        item.status === "needs_you"
          ? "border-warning/35 bg-warning/5"
          : "border-border/65 hover:border-border",
      )}
    >
      <div className="p-2.5">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((open) => !open)}
          className="flex w-full cursor-pointer items-start gap-2 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
        >
          <span
            aria-hidden
            className={cn("mt-1.5 size-2 shrink-0 rounded-full", statusDotClass[item.status])}
          />
          <span className="min-w-0 flex-1">
            <span
              className={cn(
                "block text-xs font-medium leading-snug text-foreground",
                isBotItemTerminal(item.status) && "text-muted-foreground line-through",
              )}
            >
              {item.title}
            </span>
            {!expanded && (item.details || dueText || item.comments.length > 0) ? (
              <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-2xs text-muted-foreground">
                {dueText ? (
                  <span className="inline-flex items-center gap-1">
                    <CalendarIcon className="size-3" aria-hidden />
                    {dueText}
                  </span>
                ) : null}
                {item.comments.length > 0 ? (
                  <span className="inline-flex items-center gap-1">
                    <MessageSquareIcon className="size-3" aria-hidden />
                    {item.comments.length}
                  </span>
                ) : null}
                {item.details ? <span className="truncate">{item.details}</span> : null}
              </span>
            ) : null}
          </span>
          <span className="mt-0.5 shrink-0 text-muted-foreground">
            {expanded ? (
              <ChevronDownIcon className="size-3.5" aria-hidden />
            ) : (
              <ChevronRightIcon className="size-3.5" aria-hidden />
            )}
          </span>
        </button>

        {showOptions && item.options ? (
          <div className="mt-2.5 flex flex-wrap gap-1.5 pl-4">
            {item.options.map((option) => (
              <Button
                key={option}
                type="button"
                size="xs"
                variant="outline"
                disabled={!canOperate}
                onClick={() =>
                  void mutate(() =>
                    api.updateItem(bot.id, item.id, {
                      status: "done",
                      comment: { text: option, kind: "decision" },
                    }),
                  )
                }
              >
                {option}
              </Button>
            ))}
          </div>
        ) : null}
      </div>

      {expanded ? (
        <div className="grid gap-2.5 border-t border-border/60 px-3 py-2.5">
          {item.details ? (
            <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-muted-foreground">
              {item.details}
            </p>
          ) : null}

          {dueText || item.sourceUrl || item.threadId ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-muted-foreground">
              {dueText ? (
                <span className="inline-flex items-center gap-1">
                  <CalendarIcon className="size-3" aria-hidden />
                  {dueText}
                </span>
              ) : null}
              {item.sourceUrl ? (
                <a
                  href={item.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-primary hover:underline"
                >
                  <ExternalLinkIcon className="size-3" aria-hidden />
                  <span className="max-w-44 truncate">{item.sourceUrl}</span>
                </a>
              ) : null}
              {item.threadId ? (
                <Link
                  className="inline-flex items-center gap-1 text-primary hover:underline"
                  to="/$environmentId/$threadId"
                  params={{ environmentId: active.environmentId, threadId: item.threadId }}
                >
                  {t("Full conversation")}
                </Link>
              ) : null}
            </div>
          ) : null}

          <div className="flex flex-wrap gap-2">
            <Select
              value={item.status}
              disabled={!canOperate}
              onValueChange={(status) => {
                if (status && status !== item.status)
                  void mutate(() => api.updateItem(bot.id, item.id, { status }));
              }}
            >
              <SelectTrigger size="compact" aria-label={t("Status")}>
                <SelectValue>{t(labels[item.status])}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {BOT_ITEM_STATUSES.map((status) => (
                  <SelectItem key={status} value={status}>
                    {t(labels[status])}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
            <Select
              value={item.assignee}
              disabled={!canOperate}
              onValueChange={(assignee) => {
                if (assignee && assignee !== item.assignee)
                  void mutate(() => api.updateItem(bot.id, item.id, { assignee }));
              }}
            >
              <SelectTrigger size="compact" aria-label={t("Assignee")}>
                <SelectValue>{assignee}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value="owner">{t("Me")}</SelectItem>
                <SelectItem value={bot.id}>{bot.name}</SelectItem>
                {assignable.map((entry) => (
                  <SelectItem key={entry.id} value={entry.id}>
                    {entry.name}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>

          {item.comments.length > 0 ? (
            <ul className="grid gap-1.5 border-l-2 border-border/70 pl-2.5">
              {item.comments.map((comment) => (
                <li key={comment.id} className="grid gap-0.5 text-xs">
                  <div className="flex items-center gap-1.5">
                    <span className="font-medium text-foreground">
                      {comment.author === "owner" ? t("Me") : comment.author}
                    </span>
                    <span
                      className={cn(
                        "rounded px-1 py-0.5 text-2xs font-medium",
                        comment.kind === "decision"
                          ? "bg-primary/12 text-primary"
                          : "bg-muted text-muted-foreground",
                      )}
                    >
                      {t(comment.kind === "decision" ? "Decision" : "Reply")}
                    </span>
                  </div>
                  <p className="whitespace-pre-wrap break-words text-muted-foreground">
                    {comment.text}
                  </p>
                </li>
              ))}
            </ul>
          ) : null}

          {canOperate ? (
            <form
              className="grid gap-2 pt-0.5"
              onSubmit={(event) => {
                event.preventDefault();
                if (!reply.trim()) return;
                void mutate(() =>
                  api.updateItem(bot.id, item.id, { comment: { text: reply.trim(), kind } }),
                ).then((saved) => {
                  if (saved) setReply("");
                });
              }}
            >
              <Textarea
                aria-label={t("Write a reply or decision")}
                placeholder={t("Write a reply or decision")}
                value={reply}
                rows={2}
                maxLength={60000}
                onChange={(event) => setReply(event.target.value)}
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Select
                    value={kind}
                    onValueChange={(value) => {
                      if (value) setKind(value);
                    }}
                  >
                    <SelectTrigger size="compact" aria-label={t("Comment type")}>
                      <SelectValue>{t(kind === "decision" ? "Decision" : "Reply")}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      <SelectItem value="comment">{t("Reply")}</SelectItem>
                      <SelectItem value="decision">{t("Decision")}</SelectItem>
                    </SelectPopup>
                  </Select>
                  <Button type="submit" size="xs" disabled={!reply.trim()}>
                    {t("Post comment")}
                  </Button>
                </div>
                <Button
                  type="button"
                  variant="ghost-muted"
                  size="icon-xs"
                  aria-label={t("Delete")}
                  onClick={() => {
                    if (window.confirm(t("Delete this work item?")))
                      void mutate(() => api.removeItem(bot.id, item.id));
                  }}
                >
                  <Trash2Icon />
                </Button>
              </div>
            </form>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

export function BotItems({
  bot,
  active,
  family,
  hosts,
  canOperate,
  mutate,
}: {
  bot: BotHomeSnapshot;
  active: EnvironmentThreadShell;
  family: readonly EnvironmentThreadShell[];
  hosts: readonly BotHomeSummary[];
  canOperate: boolean;
  mutate: (action: () => Promise<BotHomeSnapshot>) => Promise<boolean>;
}) {
  const t = useAssistantText();
  const api = botHomeClient(active.environmentId);
  const [adding, setAdding] = useState(false);
  const title = useRef<HTMLInputElement>(null);
  const details = useRef<HTMLTextAreaElement>(null);
  const waiting = family.filter(
    (thread) => thread.hasPendingApprovals || thread.hasPendingUserInput,
  );
  return (
    <div className="grid gap-3.5">
      {waiting.length > 0 && (
        <section className="grid gap-1.5">
          <h3 className="flex items-center gap-1.5 text-2xs font-semibold tracking-wider text-warning-foreground">
            <AlertCircleIcon className="size-3.5" aria-hidden />
            <span>
              {t("Needs you")} · {waiting.length}
            </span>
          </h3>
          {waiting.map((thread) => (
            <Link
              key={JSON.stringify(botThreadParams(thread))}
              to="/$environmentId/$threadId"
              params={botThreadParams(thread)}
              className="flex items-center justify-between gap-2 rounded-xl border border-warning/35 bg-warning/8 px-3 py-2 text-xs transition-colors hover:bg-warning/14"
            >
              <span className="min-w-0">
                <span className="block truncate font-medium text-foreground">
                  {displayThreadTitle(thread.title)}
                </span>
                <span className="block text-2xs text-muted-foreground">
                  {t(thread.hasPendingApprovals ? "Waiting for approval" : "Waiting for an answer")}
                </span>
              </span>
              <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            </Link>
          ))}
        </section>
      )}

      {canOperate && !adding && (
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-muted-foreground">{t("Work items")}</span>
          <Button size="xs" variant="outline" onClick={() => setAdding(true)}>
            <PlusIcon />
            {t("New work item")}
          </Button>
        </div>
      )}

      {canOperate && adding && (
        <form
          className="grid gap-2.5 rounded-xl border border-border/80 bg-background/80 p-3 shadow-xs"
          onSubmit={(event) => {
            event.preventDefault();
            const name = title.current?.value.trim() ?? "";
            if (name)
              void mutate(() =>
                api.createItem(bot.id, {
                  title: name,
                  details: details.current?.value.trim() ?? "",
                  threadId: active.id,
                }),
              ).then((saved) => {
                if (saved) setAdding(false);
              });
          }}
        >
          <Input
            ref={title}
            aria-label={t("Work item title")}
            placeholder={t("Work item title")}
            required
            maxLength={300}
          />
          <Textarea
            ref={details}
            aria-label={t("Details")}
            placeholder={t("Details")}
            maxLength={60000}
            rows={2}
          />
          <div className="flex justify-end gap-1.5">
            <Button size="xs" type="button" variant="ghost-muted" onClick={() => setAdding(false)}>
              {t("Cancel")}
            </Button>
            <Button size="xs" type="submit">
              {t("Save")}
            </Button>
          </div>
        </form>
      )}

      {bot.items.length === 0 && waiting.length === 0 && (
        <div className="grid justify-items-center gap-2 rounded-xl border border-dashed border-border/70 px-4 py-8 text-center">
          <ListChecksIcon className="size-5 text-muted-foreground/60" aria-hidden />
          <p className="text-xs text-muted-foreground">{t("No work items")}</p>
        </div>
      )}

      {BOT_ITEM_STATUSES.map((status) => {
        const items = bot.items.filter((item) => item.status === status);
        if (!items.length) return null;
        return (
          <section key={status} className="grid gap-1.5">
            <h3 className="flex items-center gap-1.5 px-0.5 text-2xs font-semibold text-muted-foreground">
              <span aria-hidden className={cn("size-1.5 rounded-full", statusDotClass[status])} />
              <span>
                {t(labels[status])} · {items.length}
              </span>
            </h3>
            {items.map((item) => (
              <BotWorkItem
                key={item.id}
                bot={bot}
                item={item}
                hosts={hosts}
                active={active}
                canOperate={canOperate}
                mutate={mutate}
              />
            ))}
          </section>
        );
      })}
    </div>
  );
}
