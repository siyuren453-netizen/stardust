import { useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  BOT_ITEM_STATUSES,
  type BotHomeSnapshot,
  type BotHomeSummary,
  type BotItem,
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
import { botThreadParams } from "./botConversations";
import { botHomeClient } from "./botHomeClient";
import { useAssistantText } from "./i18n/assistantText";

const labels = {
  needs_you: "Needs you",
  in_progress: "In progress",
  waiting: "Waiting",
  planned: "Planned",
  closed: "Closed",
} as const;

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
  const api = botHomeClient(active.environmentId);
  const [reply, setReply] = useState("");
  const [kind, setKind] = useState<"comment" | "decision">("comment");
  const assignable = hosts.filter((entry) => entry.id !== bot.id);
  const assignee =
    item.assignee === "owner"
      ? t("Me")
      : (hosts.find(({ id }) => id === item.assignee)?.name ?? item.assignee);
  return (
    <details className="rounded-md border border-border px-2 py-1.5">
      <summary className="cursor-pointer text-sm font-medium">{item.title}</summary>
      <div className="mt-2 grid gap-2">
        {item.details && <p className="whitespace-pre-wrap break-words text-xs">{item.details}</p>}
        {item.threadId && (
          <Link
            className="text-xs underline"
            to="/$environmentId/$threadId"
            params={{ environmentId: active.environmentId, threadId: item.threadId }}
          >
            {t("Full conversation")}
          </Link>
        )}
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
        {item.comments.length > 0 && (
          <ul className="grid gap-2 border-l border-border pl-2">
            {item.comments.map((comment) => (
              <li key={comment.id} className="text-xs">
                <span className="font-medium">
                  {t(comment.kind === "decision" ? "Decision" : "Reply")}
                </span>
                <p className="whitespace-pre-wrap break-words">{comment.text}</p>
              </li>
            ))}
          </ul>
        )}
        {canOperate && (
          <form
            className="grid gap-2"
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
              value={reply}
              rows={2}
              maxLength={60000}
              onChange={(event) => setReply(event.target.value)}
            />
            <div className="flex flex-wrap items-center gap-2">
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
              <Button
                type="button"
                variant="ghost-muted"
                size="xs"
                onClick={() => {
                  if (window.confirm(t("Delete this work item?")))
                    void mutate(() => api.removeItem(bot.id, item.id));
                }}
              >
                {t("Delete")}
              </Button>
            </div>
          </form>
        )}
      </div>
    </details>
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
    <div className="grid gap-3">
      {waiting.length > 0 && (
        <section className="grid gap-1">
          <h3 className="text-xs font-semibold">{t("Needs you")}</h3>
          {waiting.map((thread) => (
            <Link
              key={JSON.stringify(botThreadParams(thread))}
              to="/$environmentId/$threadId"
              params={botThreadParams(thread)}
              className="grid gap-0.5 rounded-md border border-border p-2 text-sm hover:bg-muted"
            >
              {displayThreadTitle(thread.title)}
              <span className="text-xs text-muted-foreground">
                {t(thread.hasPendingApprovals ? "Waiting for approval" : "Waiting for an answer")}
              </span>
            </Link>
          ))}
        </section>
      )}
      {canOperate && !adding && (
        <div>
          <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
            {t("New work item")}
          </Button>
        </div>
      )}
      {canOperate && adding && (
        <form
          className="grid gap-2"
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
          <div className="flex gap-2">
            <Button size="xs" type="submit">
              {t("Save")}
            </Button>
            <Button size="xs" type="button" variant="ghost" onClick={() => setAdding(false)}>
              {t("Cancel")}
            </Button>
          </div>
        </form>
      )}
      {bot.items.length === 0 && waiting.length === 0 && (
        <p className="text-sm text-muted-foreground">{t("No work items")}</p>
      )}
      {BOT_ITEM_STATUSES.map((status) => {
        const items = bot.items.filter((item) => item.status === status);
        if (!items.length) return null;
        return (
          <section key={status} className="grid gap-1">
            <h3 className="text-xs font-semibold text-muted-foreground">
              {t(labels[status])} · {items.length}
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
