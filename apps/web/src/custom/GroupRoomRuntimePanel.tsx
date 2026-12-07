import { derivePendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import type { GroupChatRoom } from "@t3tools/shared/custom/group-rooms";
import { AlertTriangleIcon, ArrowRightIcon, MessageCircleQuestionIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { toastManager } from "../components/ui/toast";
import { useThreadProjection } from "../state/entities";
import { groupRuntimeRequest } from "./botGroupClient";
import { GroupRoomInlinePendingRequests } from "./GroupRoomInlinePendingRequests";
import { useOrchestratorRoomsText } from "./i18n/orchestratorRoomsText";

function ActiveGroupTurn({ threadRef, runId }: { threadRef: ScopedThreadRef; runId: string }) {
  const projection = useThreadProjection(threadRef)?.projection;
  const { t } = useOrchestratorRoomsText();
  if (!projection) return null;
  const pending = derivePendingThreadRequests(projection);
  const reply = projection.messages.findLast((m) => m.runId === runId && m.role === "assistant");
  return (
    <>
      <GroupRoomInlinePendingRequests pending={{ ...pending, threadRef }} t={t} />
      {reply?.text && (
        <p className="rounded-lg border border-border/60 bg-background/70 px-3 py-2 whitespace-pre-wrap text-foreground">
          {reply.text}
        </p>
      )}
    </>
  );
}

export function GroupRoomRuntimePanel({
  room,
  environmentId,
  canAnswer,
}: {
  room: GroupChatRoom;
  environmentId: EnvironmentId;
  canAnswer: boolean;
}) {
  const { t } = useOrchestratorRoomsText();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const state = room.runtime;
  if (!state) return null;
  const name = (id: string) => room.participants.find((m) => m.id === id)?.name ?? id;
  const requests = state.peerRequests.filter((r) => r.status === "pending");
  const answered = state.peerRequests.filter((r) => r.status === "answered");
  if (
    !answered.length &&
    !requests.length &&
    !state.queue.length &&
    !state.active.length &&
    state.status !== "interrupted"
  )
    return null;
  return (
    <div className="max-h-52 shrink-0 space-y-2 overflow-y-auto border-b border-border/70 bg-muted/20 px-4 py-2.5 text-xs">
      {state.status === "interrupted" && (
        <p className="inline-flex items-center gap-1.5 rounded-lg border border-warning/30 bg-warning/10 px-2.5 py-1 text-warning-foreground">
          <AlertTriangleIcon className="size-3.5 shrink-0" aria-hidden />
          <span>{t("Message status aborted")}</span>
        </p>
      )}
      {state.active.map(
        (job) =>
          job.threadRef &&
          job.sourceRunId && (
            <ActiveGroupTurn key={job.id} threadRef={job.threadRef} runId={job.sourceRunId} />
          ),
      )}
      {state.queue.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
          <span aria-hidden className="glimmer-lamp-sm" />
          <span className="font-medium text-foreground">{t("Message status pending")}</span>
          <span className="inline-flex flex-wrap items-center gap-1">
            {state.queue.map((job, index) => (
              <span key={job.id} className="inline-flex items-center gap-1">
                {index > 0 ? <ArrowRightIcon className="size-3 opacity-60" aria-hidden /> : null}
                <span className="rounded-md border border-border/60 bg-background/70 px-1.5 py-0.5 text-foreground">
                  {name(job.memberId)}
                </span>
              </span>
            ))}
          </span>
        </div>
      )}
      {answered.map((req) => (
        <details
          key={req.id}
          className="rounded-xl border border-border/65 bg-background/60 px-3 py-2"
        >
          <summary className="cursor-pointer font-medium text-muted-foreground hover:text-foreground">
            {t("Question for member", { from: name(req.from), to: name(req.to) })}
          </summary>
          <div className="mt-1.5 grid gap-1 border-t border-border/60 pt-1.5">
            <p className="whitespace-pre-wrap text-muted-foreground">{req.question}</p>
            <p className="whitespace-pre-wrap text-foreground">{req.answer}</p>
          </div>
        </details>
      ))}
      {requests.map((req) => (
        <form
          key={req.id}
          className="grid gap-2 rounded-xl border border-warning/35 bg-warning/8 p-2.5"
          onSubmit={async (event) => {
            event.preventDefault();
            const answer = drafts[req.id]?.trim();
            if (!canAnswer || !answer) return;
            try {
              await groupRuntimeRequest(
                environmentId,
                room.id,
                "peer-requests/" + encodeURIComponent(req.id) + "/answer",
                { answer },
              );
            } catch (error) {
              toastManager.add({ type: "error", title: String(error) });
            }
          }}
        >
          <label
            htmlFor={req.id}
            className="flex items-start gap-1.5 font-medium leading-snug text-foreground"
          >
            <MessageCircleQuestionIcon
              className="mt-0.5 size-3.5 shrink-0 text-warning-foreground"
              aria-hidden
            />
            <span>
              {t("Question for member", { from: name(req.from), to: name(req.to) })} ·{" "}
              {req.question}
            </span>
          </label>
          {canAnswer && (
            <div className="flex gap-2">
              <Input
                id={req.id}
                value={drafts[req.id] ?? ""}
                onChange={(e) => setDrafts({ ...drafts, [req.id]: e.target.value })}
              />
              <Button size="sm" type="submit" disabled={!drafts[req.id]?.trim()}>
                {t("Room reply")}
              </Button>
            </div>
          )}
        </form>
      ))}
    </div>
  );
}
