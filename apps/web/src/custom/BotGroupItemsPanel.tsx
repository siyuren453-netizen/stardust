import type { EnvironmentId } from "@t3tools/contracts";
import { useAtom } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import type {
  BotHomeSnapshot,
  BotItem,
  BotItemStatus,
} from "@t3tools/shared/custom/orca-bot-types";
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
  closed: "Completed",
} as const satisfies Record<BotItemStatus, OrchestratorRoomsCopyKey>;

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

  return (
    <details className="rounded-md border border-border">
      <summary className="cursor-pointer px-2 py-1.5 text-xs font-medium">
        {item.title}
        <span className="ml-1.5 text-muted-foreground">{member.name}</span>
      </summary>
      <div className="grid gap-2 border-t border-border px-2 py-2 text-xs">
        {item.details ? <p className="whitespace-pre-wrap break-words">{item.details}</p> : null}
        {item.comments.map((comment) => (
          <p key={comment.id} className="whitespace-pre-wrap break-words">
            <span className="font-medium">{comment.author} </span>
            {comment.text}
          </p>
        ))}
        <Select
          value={item.status}
          disabled={saving || !canOperate}
          onValueChange={(value) => {
            if (value) void update({ status: value });
          }}
        >
          <SelectTrigger size="compact" aria-label={t("Change item status")}>
            <SelectValue>{t(groupLabels[item.status])}</SelectValue>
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
            <SelectValue>{item.assignee === "owner" ? t("You label") : member.name}</SelectValue>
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
    </details>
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
      className="absolute inset-y-0 right-0 z-20 flex w-full max-w-xs flex-col gap-3 overflow-y-auto border-l border-border bg-card p-3 shadow-lg sm:static sm:z-auto sm:w-72 sm:shrink-0 sm:shadow-none"
    >
      <h2 className="text-sm font-semibold">{t("Group work items")}</h2>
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
          <label className="flex items-center gap-2 text-xs">
            <Checkbox checked={needsYouOnly} onCheckedChange={setNeedsYouOnly} />
            {t("Only items needing you")}
          </label>
        </div>
      ) : null}
      {current?.failed ? (
        <p role="alert" className="text-xs text-destructive">
          {t("Could not load work items")}
        </p>
      ) : null}
      {members.length > 0 && !current ? (
        <p className="text-xs text-muted-foreground">{t("Loading work items")}</p>
      ) : null}
      {members.length === 0 || (current && !groups.some(({ rows }) => rows.length > 0)) ? (
        <p className="text-xs text-muted-foreground">{t("No group work items")}</p>
      ) : null}
      {groups.map(({ status, rows }) =>
        rows.length > 0 ? (
          <section key={status} className="grid gap-1.5">
            <h3 className="text-xs font-medium text-muted-foreground">
              {t(groupLabels[status])} <span className="tabular-nums">{rows.length}</span>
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
