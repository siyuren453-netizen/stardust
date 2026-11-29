import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { threadFamilyRead } from "@t3tools/client-runtime/state/threads";
import type { ThreadId } from "@t3tools/contracts";
import { formatModelSlugName } from "@t3tools/shared/model";
import { BookOpenIcon, HistoryIcon, PencilIcon, PlusIcon } from "lucide-react";
import { useRef, useState } from "react";

import { ThreadRouteView } from "../components/ThreadRouteView";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { toastManager } from "../components/ui/toast";
import { useEnvironmentSettings } from "../hooks/useSettings";
import { newThreadId } from "../lib/utils";
import { threadEnvironment, threadFamilies } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { formatDateTimeTimestamp } from "../timestampFormat";
import { AssistantAvatar, type AssistantAvatarMood } from "./AssistantAvatar";
import { AssistantSettingsDialog } from "./AssistantSettingsDialog";
import { ThreadSwarmBoardDrawer } from "./ThreadSwarmBoardDrawer";
import { useAssistantText } from "./i18n/assistantText";
import { classifyPanoramicThreadStatus } from "./panoramicDashboard.logic";

export function AssistantConversation({
  assistant,
  history,
  selectedId,
  isDefault,
  supported,
  canOperate,
  onSelect,
}: {
  assistant: EnvironmentThreadShell;
  history: ReadonlyArray<EnvironmentThreadShell>;
  selectedId?: string | undefined;
  isDefault: boolean;
  supported: boolean;
  canOperate: boolean;
  onSelect: (id: ThreadId) => void;
}) {
  const t = useAssistantText();
  const timestampFormat = useEnvironmentSettings(
    assistant.environmentId,
    (settings) => settings.timestampFormat,
  );
  const family = useAtomValue(threadFamilies.familyAtom(assistant.environmentId, assistant.id));
  const familyStatus = threadFamilyRead(family);
  const create = useOrchestrationCommand(threadEnvironment.create, { reportFailure: false });
  const [dialog, setDialog] = useState<"materials" | "settings" | null>(null);
  const [creating, setCreating] = useState(false);
  const creatingRef = useRef(false);
  const profile = assistant.assistantProfile;
  const preset = profile?.kind === "butler" ? "butler" : profile?.preset;
  const requested = history.find((item) => item.id === selectedId);
  const active = requested ?? history[0] ?? assistant;
  const threadRef = scopeThreadRef(active.environmentId, active.id);
  const openNew = async () => {
    if (!canOperate || !supported || creatingRef.current) return;
    creatingRef.current = true;
    setCreating(true);
    const threadId = newThreadId();
    const result = await create({
      environmentId: assistant.environmentId,
      input: {
        threadId,
        projectId: assistant.projectId,
        title: assistant.title,
        assistantConversationOf: assistant.id,
        modelSelection: assistant.modelSelection,
        runtimeMode: assistant.runtimeMode,
        interactionMode: "default",
        branch: null,
        worktreePath: null,
      },
    });
    creatingRef.current = false;
    setCreating(false);
    if (result._tag === "Success") {
      onSelect(threadId);
    } else {
      toastManager.add({
        type: "error",
        title: t("Could not start a conversation"),
        description: String(squashAtomCommandFailure(result)),
      });
    }
  };

  if (!profile) return null;
  const historyItems = history.map((item) => ({
    value: item.id,
    label: `${item.id === assistant.id ? t("First conversation") : item.title} · ${formatDateTimeTimestamp(item.createdAt, timestampFormat)}`,
  }));
  const activeStatus = classifyPanoramicThreadStatus(active);
  const activeMood: AssistantAvatarMood =
    activeStatus?.column === "running"
      ? "working"
      : activeStatus?.column === "needs_you"
        ? "waiting"
        : activeStatus?.column === "error"
          ? "error"
          : "idle";
  const header = (
    <header className="flex min-w-0 shrink-0 flex-col gap-2 border-b border-border/60 bg-background/80 px-3 py-2 backdrop-blur-sm dark:bg-background/65 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-4 sm:gap-y-1.5 sm:px-4">
      <div className="flex min-w-0 items-center gap-2 sm:flex-wrap sm:gap-2.5">
        <AssistantAvatar preset={preset} seed={assistant.id} mood={activeMood} pokeable />
        <h2 className="min-w-0 truncate text-sm font-semibold tracking-tight">{assistant.title}</h2>
        <SharedTooltipTrigger
          label={active.modelSelection.model}
          render={
            <span className="max-w-32 shrink-0 truncate rounded-full border border-border/60 bg-muted/45 px-2 py-0.5 text-2xs font-medium text-muted-foreground sm:max-w-44 sm:px-2.5" />
          }
        >
          {formatModelSlugName(active.modelSelection.model)}
        </SharedTooltipTrigger>
        {isDefault && (
          <Badge variant="secondary" size="sm">
            {t("Default")}
          </Badge>
        )}
      </div>
      <div className="flex min-w-0 items-center gap-1 overflow-x-auto pb-0.5 [-webkit-overflow-scrolling:touch] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:ml-auto sm:flex-wrap sm:overflow-visible sm:pb-0">
        <ThreadSwarmBoardDrawer
          environmentId={active.environmentId}
          candidateIds={[
            active.id,
            active.lineage?.rootThreadId,
            active.lineage?.parentThreadId,
            active.activeProviderThreadId,
          ]}
        />
        <Button size="xs" variant="ghost-muted" onClick={() => setDialog("materials")}>
          <BookOpenIcon />
          {t("Materials and rules")}
        </Button>
        <Button
          size="xs"
          variant="ghost-muted"
          disabled={!canOperate || !supported}
          onClick={() => setDialog("settings")}
        >
          <PencilIcon />
          {t("Edit settings")}
        </Button>
        <Button
          size="xs"
          variant="ghost-muted"
          disabled={creating || !canOperate || !supported}
          onClick={() => void openNew()}
        >
          <PlusIcon />
          {t("New conversation")}
        </Button>
        {history.length > 1 && (
          <Select
            value={active.id}
            items={historyItems}
            onValueChange={(id) => {
              if (id !== null) onSelect(id);
            }}
          >
            <SelectTrigger
              size="compact"
              className="w-auto min-w-0 shrink-0"
              aria-label={t("Conversation history")}
            >
              <HistoryIcon className="size-3.5" />
              <SelectValue>{t("Conversation history")}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {historyItems.map(({ value, label }) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        )}
      </div>
      {(!supported || familyStatus === "failed") && (
        <p className="basis-full text-xs text-muted-foreground" role="status">
          {t(
            !supported
              ? "Update the environment to enable assistant settings and new conversations."
              : "Could not load conversation history",
          )}
        </p>
      )}
    </header>
  );
  const greeting = (
    <div className="assistant-hub-enter mx-auto mt-3 flex w-[calc(100%-1.5rem)] max-w-4xl shrink-0 items-start gap-3 rounded-2xl border border-border/55 bg-card/75 px-3.5 py-3 text-sm shadow-2xs sm:w-[calc(100%-2.5rem)] sm:items-center sm:gap-3.5 sm:px-4 sm:py-3.5 motion-reduce:animate-none">
      <AssistantAvatar preset={preset} seed={assistant.id} size="lg" mood={activeMood} pokeable />
      <div className="min-w-0 space-y-1">
        <div className="font-semibold tracking-tight">{assistant.title}</div>
        <p className="wrap-anywhere leading-relaxed text-card-foreground/85">
          {t("Hi, I'm {name}. Here's what I can help with: {role}", {
            name: assistant.title,
            role: profile.role,
          })}
        </p>
      </div>
    </div>
  );
  return (
    <>
      {selectedId !== undefined && !requested && familyStatus === "pending" ? (
        <>
          {header}
          <p className="p-4 text-sm text-muted-foreground" role="status">
            {t("Loading conversations…")}
          </p>
        </>
      ) : (
        <ThreadRouteView
          key={scopedThreadKey(threadRef)}
          target={{ kind: "server", threadRef }}
          assistantConversation={{ name: assistant.title, header, greeting }}
        />
      )}
      {dialog && (
        <AssistantSettingsDialog
          assistant={assistant}
          mode={dialog}
          canSave={canOperate && supported}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );
}
