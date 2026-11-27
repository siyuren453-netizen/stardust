import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  type ModelSelection,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { ArrowLeftIcon, BotIcon, PlusIcon, SearchIcon, HeadsetIcon } from "lucide-react";
import { useState, type FormEvent } from "react";

import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { ThreadRouteView } from "../components/ThreadRouteView";
import { Button } from "../components/ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { SidebarInset } from "../components/ui/sidebar";
import { Textarea } from "../components/ui/textarea";
import { toastManager } from "../components/ui/toast";
import { isElectron } from "../env";
import { useScratchProject } from "../hooks/useScratchProject";
import { cn, newThreadId } from "../lib/utils";
import { isProviderInstancePickerReady, providerInstanceEntriesFor } from "../providerInstances";
import { useQuietThreadShells } from "../state/entities";
import {
  useConnectedEnvironmentIds,
  useEnvironment,
  useEnvironmentProviders,
  usePrimaryEnvironmentId,
} from "../state/environments";
import { environmentServerConfigsAtom } from "../state/server";
import { useEnvironmentScope } from "../state/session";
import { threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { useUiStateStore } from "../uiStateStore";
import { classifyPersonalActiveThread } from "./activeThreadStatus";
import { isAvailableAssistant, matchesAssistant } from "./assistantHub.logic";
import { useAssistantText } from "./i18n/assistantText";
import { useCustomText } from "./i18n/customText";

function AssistantRow({
  thread,
  selected,
  onOpen,
}: {
  thread: EnvironmentThreadShell;
  selected: boolean;
  onOpen: () => void;
}) {
  const t = useAssistantText();
  const custom = useCustomText();
  const status = classifyPersonalActiveThread(thread);
  const updatedAt = thread.assistantReply?.updatedAt ?? thread.updatedAt;
  const threadKey = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
  const localVisit = useUiStateStore((state) => state.threadLastVisitedAtById[threadKey]);
  const unread =
    thread.assistantReply !== undefined &&
    updatedAt > (thread.lastVisitedAt ?? "") &&
    updatedAt > (localVisit ?? "");
  const Icon = thread.assistantProfile?.kind === "butler" ? HeadsetIcon : BotIcon;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-current={selected ? "true" : undefined}
      className={cn(
        "flex w-full items-start gap-3 rounded-lg border border-transparent px-3 py-3 text-start outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        selected && "border-primary/30 bg-primary/8",
      )}
    >
      <span
        className={cn(
          "grid size-9 shrink-0 place-items-center rounded-xl bg-secondary text-secondary-foreground",
          thread.assistantProfile?.kind === "butler" && "bg-primary/15 text-primary",
        )}
      >
        <Icon className="size-4" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{thread.title}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {thread.assistantProfile?.role} · {thread.modelSelection.model}
        </span>
        <span className="mt-1 block truncate text-xs text-muted-foreground">
          {thread.assistantReply?.text ?? t("No messages yet")}
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1 text-2xs text-muted-foreground">
        <time dateTime={updatedAt}>
          {new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(
            new Date(updatedAt),
          )}
        </time>
        {status && <span>{custom(status.labelKey)}</span>}
        {unread && (
          <span
            className="size-2 rounded-full bg-primary"
            role="img"
            aria-label={t("Unread reply")}
          />
        )}
      </span>
    </button>
  );
}

function CreateAssistantDialog({
  environmentId,
  canCreateButler,
  onClose,
  onCreated,
}: {
  environmentId: EnvironmentId;
  canCreateButler: boolean;
  onClose: () => void;
  onCreated: (ref: ScopedThreadRef) => void;
}) {
  const t = useAssistantText();
  const config = useAtomValue(environmentServerConfigsAtom).get(environmentId);
  const providers = useEnvironmentProviders().get(environmentId) ?? [];
  const { openScratchProject } = useScratchProject();
  const createThread = useOrchestrationCommand(threadEnvironment.create, { reportFailure: false });
  const permitted = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const [kind, setKind] = useState<"assistant" | "butler">("assistant");
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [instructions, setInstructions] = useState("");
  const [modelKey, setModelKey] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const models = providerInstanceEntriesFor(
    providers,
    config?.settings ?? DEFAULT_SERVER_SETTINGS,
    null,
  )
    .filter(isProviderInstancePickerReady)
    .flatMap((entry) =>
      entry.models.map((model) => ({
        key: JSON.stringify([entry.instanceId, model.slug]),
        label: `${entry.displayName} · ${model.name}`,
        selection: { instanceId: entry.instanceId, model: model.slug } satisfies ModelSelection,
      })),
    );
  const model = models.find(({ key }) => key === modelKey) ?? models[0];
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!permitted || saving || !model || !name.trim() || !role.trim()) return;
    setSaving(true);
    const project = await openScratchProject(environmentId, t("Could not create assistant"));
    if (project === null) {
      setSaving(false);
      return;
    }
    const threadId = newThreadId();
    const result = await createThread({
      environmentId,
      input: {
        threadId,
        projectId: project.id,
        title: name.trim(),
        assistantProfile: { kind, role: role.trim(), instructions: instructions.trim() },
        modelSelection: model.selection,
        runtimeMode: config?.settings.defaultRuntimeMode ?? "approval-required",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        createdAt: new Date().toISOString(),
      },
    });
    setSaving(false);
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: t("Could not create assistant"),
        description: String(error),
      });
      return;
    }
    onCreated(scopeThreadRef(environmentId, threadId));
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogPopup>
        <DialogTitle>{t("New assistant")}</DialogTitle>
        <form onSubmit={(event) => void submit(event)} className="mt-4 grid gap-3">
          {canCreateButler && (
            <div>
              <Select
                value={kind}
                onValueChange={(value) => {
                  if (value === null) return;
                  setKind(value);
                  if (value === "butler") {
                    setName(t("Butler"));
                    setRole(t("Coordinate tasks and summarize results"));
                  }
                }}
              >
                <SelectTrigger aria-label={t("Assistant type")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value="assistant">{t("Specialist")}</SelectItem>
                  <SelectItem value="butler">{t("Butler")}</SelectItem>
                </SelectPopup>
              </Select>
            </div>
          )}
          <label className="grid gap-1.5 text-sm">
            {t("Name")}
            <Input
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={80}
              required
            />
          </label>
          <label className="grid gap-1.5 text-sm">
            {t("Role")}
            <Input
              value={role}
              onChange={(event) => setRole(event.target.value)}
              maxLength={100}
              required
            />
          </label>
          <label className="grid gap-1.5 text-sm">
            {t("Instructions")}
            <Textarea
              value={instructions}
              onChange={(event) => setInstructions(event.target.value)}
              maxLength={4000}
              rows={3}
            />
          </label>
          <Select value={model?.key ?? null} onValueChange={setModelKey}>
            <SelectTrigger aria-label={t("Model")}>
              <SelectValue>{model?.label ?? t("No available model")}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {models.map((item) => (
                <SelectItem key={item.key} value={item.key}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          <div className="mt-2 flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              {t("Cancel")}
            </Button>
            <Button
              type="submit"
              disabled={saving || !permitted || !model || !name.trim() || !role.trim()}
            >
              {t("Create assistant")}
            </Button>
          </div>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

export function AssistantHubPage() {
  const t = useAssistantText();
  const navigate = useNavigate();
  const search = useSearch({ from: "/_chat/bots" });
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const connected = useConnectedEnvironmentIds();
  const environments = useEnvironmentProviders();
  const environmentId = search.host
    ? EnvironmentId.make(search.host)
    : (primaryEnvironmentId ?? connected[0] ?? null);
  const environment = useEnvironment(environmentId);
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canCreate =
    canOperate && environment?.serverConfig?.environment.capabilities.assistants === true;
  const [query, setQuery] = useState("");
  const assistants = useQuietThreadShells().filter(
    (thread) => canRead && isAvailableAssistant(thread, environmentId),
  );
  const results = assistants
    .filter((thread) => matchesAssistant(thread, query))
    .toSorted((left, right) =>
      (right.assistantReply?.updatedAt ?? right.updatedAt).localeCompare(
        left.assistantReply?.updatedAt ?? left.updatedAt,
      ),
    );
  const selected = assistants.find((thread) => thread.id === search.assistant);
  const threadRef = selected ? scopeThreadRef(selected.environmentId, selected.id) : null;

  return (
    <SidebarInset className="h-dvh min-w-0 overflow-hidden">
      <WorkspacePageHeader electron={isElectron}>
        {threadRef && (
          <div className="md:hidden">
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={t("Back to assistants")}
              onClick={() =>
                void navigate({ to: "/bots", search: { host: environmentId ?? undefined } })
              }
            >
              <ArrowLeftIcon />
            </Button>
          </div>
        )}
        <h1 className="truncate text-sm font-semibold">{t("Assistant messages")}</h1>
        {environments.size > 1 && (
          <div className="max-w-40">
            <Select
              value={environmentId}
              onValueChange={(host) =>
                void navigate({ to: "/bots", search: { host: host ?? undefined } })
              }
            >
              <SelectTrigger size="compact" aria-label={t("Environment")}>
                <SelectValue>{environment?.label}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {[...environments.keys()].map((id) => (
                  <EnvironmentOption key={id} environmentId={id} />
                ))}
              </SelectPopup>
            </Select>
          </div>
        )}
        <div className="ml-auto">
          <Button
            size="sm"
            disabled={!canCreate || environment?.connection.phase !== "connected"}
            onClick={() => void navigate({ to: "/bots", search: { ...search, create: true } })}
          >
            <PlusIcon />
            {t("New assistant")}
          </Button>
        </div>
      </WorkspacePageHeader>
      <div className="flex min-h-0 flex-1 border-t">
        <div
          className={cn(
            "min-h-0 w-full shrink-0 overflow-auto p-3 md:block md:w-80 md:border-r",
            threadRef !== null && "hidden",
          )}
        >
          <div className="relative mb-2">
            <Input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("Search assistants")}
              aria-label={t("Search assistants")}
            />
          </div>
          {results.map((item) => (
            <AssistantRow
              key={scopedThreadKey(scopeThreadRef(item.environmentId, item.id))}
              thread={item}
              selected={item.id === selected?.id}
              onOpen={() =>
                void navigate({
                  to: "/bots",
                  search: { host: item.environmentId, assistant: item.id },
                })
              }
            />
          ))}
          {results.length === 0 && (
            <p className="px-3 py-8 text-center text-sm text-muted-foreground">
              {query.trim() ? t("No matching assistants") : t("No assistants yet")}
            </p>
          )}
        </div>
        <div
          className={cn(
            "relative min-h-0 min-w-0 flex-1",
            threadRef === null ? "hidden md:grid md:place-items-center" : "flex",
          )}
        >
          {threadRef ? (
            <ThreadRouteView
              key={scopedThreadKey(threadRef)}
              target={{ kind: "server", threadRef }}
              embeddedInPage
            />
          ) : (
            <div className="grid justify-items-center gap-2 px-6 text-center text-muted-foreground">
              <SearchIcon className="size-5" aria-hidden />
              <p className="text-sm">{t("Choose an assistant to open its conversation")}</p>
            </div>
          )}
        </div>
      </div>
      {search.create && environmentId && canCreate && (
        <CreateAssistantDialog
          key={environmentId}
          environmentId={environmentId}
          canCreateButler={!assistants.some((item) => item.assistantProfile?.kind === "butler")}
          onClose={() =>
            void navigate({ to: "/bots", search: { ...search, create: undefined }, replace: true })
          }
          onCreated={(ref) =>
            void navigate({
              to: "/bots",
              search: { host: ref.environmentId, assistant: ref.threadId },
              replace: true,
            })
          }
        />
      )}
    </SidebarInset>
  );
}

function EnvironmentOption({ environmentId }: { environmentId: EnvironmentId }) {
  const environment = useEnvironment(environmentId);
  return <SelectItem value={environmentId}>{environment?.label ?? environmentId}</SelectItem>;
}
