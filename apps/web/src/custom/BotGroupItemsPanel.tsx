import type { EnvironmentId } from "@t3tools/contracts";
import { useAtom } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import {
  isBotItemTerminal,
  type BotHomeSnapshot,
  type BotItem,
  type BotItemStatus,
} from "@t3tools/shared/custom/orca-bot-types";
import { ChevronDownIcon, ChevronRightIcon, ListChecksIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Textarea } from "../components/ui/textarea";
import { cn } from "../lib/utils";
import { aggregateGroupBotItems } from "./botGroupItems";
import { readGroupBot, updateGroupBotItem } from "./botGroupClient";
import { consumeCustomEvents } from "./customEventsClient";
import {
  useOrchestratorRoomsText,
  type OrchestratorRoomsCopyKey,
} from "./i18n/orchestratorRoomsText";
import type { GroupRoomParticipant } from "./orchestratorRooms";

const groupLabels = {
  needs_you: "Needs you",
  in_progress: "In progress",
  waiting: "Waiting",
  planned: "Planned",
  closed: "Closed work item",
  open: "Open work item",
  done: "Done work item",
  dismissed: "Dismissed work item",
} as const satisfies Record<BotItemStatus, OrchestratorRoomsCopyKey>;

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

function statusColor(status: BotItemStatus) {
  if (status === "needs_you") return "text-warning-foreground";
  if (status === "open") return "text-info";
  if (status === "done") return "text-success";
  return "text-muted-foreground";
}

function GroupItem({
  item,
  member,
  botId,
  environmentId,
  members,
  canOperate,
  onSaved,
}: {
  readonly item: BotItem;
  readonly member: GroupRoomParticipant;
  readonly botId: string;
  readonly environmentId: EnvironmentId;
  readonly members: readonly GroupRoomParticipant[];
  readonly canOperate: boolean;
  readonly onSaved: (home: BotHomeSnapshot) => void;
}) {
  const { t } = useOrchestratorRoomsText();
  const [expanded, setExpanded] = useState(item.status === "needs_you");
  const [reply, setReply] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const update = async (patch: Parameters<typeof updateGroupBotItem>[0]["patch"]) => {
    if (saving || !canOperate) return;
    setSaving(true);
    setError(false);
    const result = await updateGroupBotItem({ environmentId, botId, itemId: item.id, patch }).catch(
      () => null,
    );
    if (result) {
      onSaved(result);
      if (patch.comment) setReply("");
    } else {
      setError(true);
    }
    setSaving(false);
  };
  const showOptions = !isBotItemTerminal(item.status) && Boolean(item.options?.length);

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
            <span className="mt-0.5 block truncate text-2xs text-muted-foreground">
              {member.name}
            </span>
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
          <div className="mt-2 flex flex-wrap gap-1.5 pl-4">
            {item.options.map((option) => (
              <Button
                key={option}
                type="button"
                size="xs"
                variant="outline"
                disabled={saving || !canOperate}
                onClick={() =>
                  void update({
                    status: "done",
                    comment: { text: option, kind: "decision" },
                  })
                }
              >
                {option}
              </Button>
            ))}
          </div>
        ) : null}
      </div>

      {expanded ? (
        <div className="grid gap-2 border-t border-border/60 px-2.5 py-2.5 text-xs">
          {item.details ? (
            <p className="whitespace-pre-wrap break-words leading-relaxed text-muted-foreground">
              {item.details}
            </p>
          ) : null}
          {item.comments.length > 0 ? (
            <ul className="grid gap-1.5 border-l-2 border-border/70 pl-2">
              {item.comments.map((comment) => (
                <li key={comment.id} className="whitespace-pre-wrap break-words">
                  <span className="font-medium text-foreground">
                    {comment.author === "owner" ? t("You label") : comment.author}{" "}
                  </span>
                  <span className="text-muted-foreground">{comment.text}</span>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="flex flex-wrap gap-1.5">
            <Select
              value={item.status}
              disabled={saving || !canOperate}
              onValueChange={(value) => {
                if (value) void update({ status: value });
              }}
            >
              <SelectTrigger size="compact" aria-label={t("Change item status")}>
                <SelectValue>
                  <span className={statusColor(item.status)}>{t(groupLabels[item.status])}</span>
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {Object.entries(groupLabels).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {t(label)}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
            <Select
              value={item.assignee}
              disabled={saving || !canOperate}
              onValueChange={(assignee) => {
                if (assignee) void update({ assignee });
              }}
            >
              <SelectTrigger size="compact" aria-label={t("Assign item to member")}>
                <SelectValue>
                  {item.assignee === "owner" ? t("You label") : member.name}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value="owner">{t("You label")}</SelectItem>
                {members.map((candidate) => (
                  <SelectItem key={candidate.id} value={candidate.botId}>
                    {candidate.name}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
          <Textarea
            rows={2}
            size="sm"
            value={reply}
            onChange={(event) => setReply(event.currentTarget.value)}
            placeholder={t("Reply to work item")}
            aria-label={t("Reply to work item")}
            disabled={saving || !canOperate}
          />
          <div className="flex justify-end">
            <Button
              size="xs"
              disabled={saving || !canOperate || !reply.trim()}
              onClick={() => void update({ comment: { text: reply.trim() } })}
            >
              {t("Post item reply")}
            </Button>
          </div>
          {error ? (
            <p role="alert" className="text-destructive">
              {t("Could not save work item")}
            </p>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

type GroupBotItems = { homes: readonly BotHomeSnapshot[]; failed: boolean };

const groupBotItems = Atom.family((key: string) => {
  const [environmentId, ids]: [EnvironmentId, readonly string[]] = JSON.parse(key);
  return Atom.writable(
    (get): GroupBotItems | undefined => {
      if (ids.length === 0) return undefined;
      const controller = new AbortController();
      let latestRequest: symbol | undefined;
      const refresh = () => {
        const request = Symbol();
        latestRequest = request;
        void Promise.allSettled(
          ids.map((id) => readGroupBot(environmentId, id, controller.signal)),
        ).then((results) => {
          if (controller.signal.aborted || request !== latestRequest) return;
          const homes = results.flatMap((result) =>
            result.status === "fulfilled" ? [result.value] : [],
          );
          get.setSelf({ homes, failed: homes.length < ids.length });
        });
      };
      refresh();
      void consumeCustomEvents({
        environmentId,
        topic: "bots",
        signal: controller.signal,
        onReconnect: refresh,
        onMessage: (payload, kind) => {
          if (
            kind === "snapshot" ||
            (payload &&
              typeof payload === "object" &&
              "botId" in payload &&
              ids.includes(String(payload.botId)))
          )
            refresh();
        },
      }).catch(() => undefined);
      get.addFinalizer(() => controller.abort());
      return undefined;
    },
    (context, value: GroupBotItems | undefined) => context.setSelf(value),
  ).pipe(Atom.setIdleTTL(0));
});

export function BotGroupItemsPanel({
  participants,
  environmentId,
  canOperate,
}: {
  readonly participants: readonly GroupRoomParticipant[];
  readonly environmentId: EnvironmentId;
  readonly canOperate: boolean;
}) {
  const { t } = useOrchestratorRoomsText();
  const members = participants.filter((member) => member.botId);
  const botIds = [...new Set(members.map(({ botId }) => botId))];
  const [current, setData] = useAtom(groupBotItems(JSON.stringify([environmentId, botIds])));
  const [memberFilter, setMemberFilter] = useState<string | null>(null);
  const [needsYouOnly, setNeedsYouOnly] = useState(false);
  const activeFilter = members.some(({ id }) => id === memberFilter) ? memberFilter : null;
  const groups = aggregateGroupBotItems(current?.homes ?? [], members, activeFilter, needsYouOnly);

  const onSaved = (home: BotHomeSnapshot) => {
    setData((previous) =>
      previous
        ? {
            ...previous,
            homes: previous.homes.map((candidate) =>
              candidate.id === home.id && candidate.updatedAt <= home.updatedAt ? home : candidate,
            ),
          }
        : previous,
    );
  };
  return (
    <aside
      aria-label={t("Group work items")}
      className="absolute inset-y-0 right-0 z-20 flex w-full max-w-xs flex-col gap-3 overflow-y-auto border-l border-border/80 bg-card p-3.5 shadow-xl sm:static sm:z-auto sm:w-80 sm:shrink-0 sm:shadow-none"
    >
      <header className="flex items-center justify-between gap-2 border-b border-border/60 pb-2.5">
        <h2 className="text-sm font-semibold text-foreground">{t("Group work items")}</h2>
      </header>
      {members.length > 0 ? (
        <div className="grid gap-2">
          <Select value={activeFilter ?? ""} onValueChange={setMemberFilter}>
            <SelectTrigger size="compact" aria-label={t("Filter by member")}>
              <SelectValue>
                {members.find(({ id }) => id === activeFilter)?.name ?? t("All members")}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup>
              <SelectItem value="">{t("All members")}</SelectItem>
              {members.map(({ id, name }) => (
                <SelectItem key={id} value={id}>
                  {name}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
            <Checkbox checked={needsYouOnly} onCheckedChange={setNeedsYouOnly} />
            <span>{t("Only items needing you")}</span>
          </label>
        </div>
      ) : null}
      {current?.failed ? (
        <p
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/8 px-2.5 py-1.5 text-xs text-destructive"
        >
          {t("Could not load work items")}
        </p>
      ) : null}
      {members.length > 0 && !current ? (
        <p className="py-4 text-center text-xs text-muted-foreground">{t("Loading work items")}</p>
      ) : null}
      {members.length === 0 || (current && !groups.some(({ rows }) => rows.length > 0)) ? (
        <div className="grid justify-items-center gap-2 rounded-xl border border-dashed border-border/70 px-4 py-8 text-center">
          <ListChecksIcon className="size-5 text-muted-foreground/60" aria-hidden />
          <p className="text-xs text-muted-foreground">{t("No group work items")}</p>
        </div>
      ) : null}
      {groups.map(({ status, rows }) =>
        rows.length > 0 ? (
          <section key={status} className="grid gap-1.5">
            <h3
              className={cn(
                "flex items-center gap-1.5 text-2xs font-semibold",
                statusColor(status),
              )}
            >
              <span aria-hidden className={cn("size-1.5 rounded-full", statusDotClass[status])} />
              <span>
                {t(groupLabels[status])} · <span className="tabular-nums">{rows.length}</span>
              </span>
            </h3>
            {rows.map(({ item, member, botId }) => (
              <GroupItem
                key={JSON.stringify([botId, item.id])}
                item={item}
                member={member}
                botId={botId}
                members={members}
                environmentId={environmentId}
                canOperate={canOperate}
                onSaved={onSaved}
              />
            ))}
          </section>
        ) : null,
      )}
    </aside>
  );
}
