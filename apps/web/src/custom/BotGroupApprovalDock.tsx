import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { derivePendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { AlertCircleIcon } from "lucide-react";
import { useState } from "react";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { environmentThreadStateAtom } from "../state/threads";
import { GroupRoomInlinePendingRequests } from "./GroupRoomInlinePendingRequests";
import type { GroupRoomMessagePendingRequests } from "./groupRoomRunTypes";
import { useOrchestratorRoomsText } from "./i18n/orchestratorRoomsText";
import { parseRoomProjectKey, type GroupChatRoom } from "./orchestratorRooms";

const pendingForThreads = Atom.family((key: string) =>
  Atom.make((get) => {
    const refs: readonly (readonly [EnvironmentId, ThreadId])[] = JSON.parse(key);
    return refs.flatMap(([environmentId, threadId]) => {
      const state = get(environmentThreadStateAtom(environmentId, threadId));
      const projection = AsyncResult.isSuccess(state) ? Option.getOrNull(state.value.data) : null;
      if (!projection) return [];
      return [
        {
          threadRef: scopeThreadRef(environmentId, threadId),
          ...derivePendingThreadRequests(projection),
        },
      ];
    });
  }),
);

export function groupPendingRequests(pending: readonly GroupRoomMessagePendingRequests[]) {
  const byThread = new Map<string, GroupRoomMessagePendingRequests>();
  for (const request of pending) {
    const key = scopedThreadKey(request.threadRef);
    if (request.approvals.length || request.userInputs.length) byThread.set(key, request);
    else byThread.delete(key);
  }
  return byThread;
}

export function BotGroupApprovalDock({
  room,
  live,
  threadShellByKey,
}: {
  readonly room: GroupChatRoom;
  readonly threadShellByKey: ReadonlyMap<string, EnvironmentThreadShell>;
  readonly live: Readonly<Record<string, GroupRoomMessagePendingRequests>>;
}) {
  const { t } = useOrchestratorRoomsText();
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const names = new Map<string, string>();
  const refs = new Map<string, readonly [EnvironmentId, ThreadId]>();
  const roomEnvironment = parseRoomProjectKey(room.projectKey)?.environmentId;
  for (const member of room.participants) {
    const assistant =
      member.assistantRef ??
      (roomEnvironment && member.assistantThreadId
        ? { environmentId: roomEnvironment, threadId: member.assistantThreadId }
        : undefined);
    for (const ref of [member.threadRef, assistant]) {
      if (!ref) continue;
      const key = scopedThreadKey(
        scopeThreadRef(ref.environmentId as EnvironmentId, ref.threadId as ThreadId),
      );
      names.set(key, member.name);
      const shell = threadShellByKey.get(`${ref.environmentId}:${ref.threadId}`);
      if (!shell || shell.hasPendingApprovals || shell.hasPendingUserInput) {
        refs.set(key, [ref.environmentId as EnvironmentId, ref.threadId as ThreadId]);
      }
    }
  }
  for (const [messageId, request] of Object.entries(live)) {
    const key = scopedThreadKey(request.threadRef);
    const message = room.messages.find(({ id }) => id === messageId);
    if (message) names.set(key, message.authorName);
  }
  const watched = useAtomValue(pendingForThreads(JSON.stringify([...refs.values()])));
  const waiting = groupPendingRequests([...watched, ...Object.values(live)]);
  const key = selectedKey && waiting.has(selectedKey) ? selectedKey : waiting.keys().next().value;
  const current = key === undefined ? undefined : waiting.get(key);
  if (!current || key === undefined) return null;
  return (
    <section
      aria-label={t("Group requests")}
      className="flex max-h-[35dvh] shrink-0 flex-col gap-2 overflow-y-auto border-b border-warning/25 bg-warning/5 px-3.5 py-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-warning-foreground">
          <AlertCircleIcon className="size-3.5 shrink-0" aria-hidden />
          <span>{t("Group requests")}</span>
        </span>
        {waiting.size === 1 ? (
          <span className="text-xs text-muted-foreground">{names.get(key) ?? t("Room reply")}</span>
        ) : (
          <Select value={key} onValueChange={setSelectedKey}>
            <SelectTrigger size="compact" aria-label={t("Select member")}>
              <SelectValue>{names.get(key) ?? t("Room reply")}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {[...waiting.keys()].map((id) => (
                <SelectItem key={id} value={id}>
                  {names.get(id) ?? t("Room reply")}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        )}
      </div>
      <GroupRoomInlinePendingRequests key={key} pending={current} t={t} />
    </section>
  );
}
