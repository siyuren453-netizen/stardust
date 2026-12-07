import { useRef, useState } from "react";
import { XIcon } from "lucide-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { BotHomeSnapshot } from "@t3tools/shared/custom/orca-bot-types";
import { Button } from "../components/ui/button";
import { cn } from "../lib/utils";
import { AssistantAvatar } from "./AssistantAvatar";
import { useBotAvatarUrl, useBotHomes } from "./botHomeClient";
import { BotAutomations } from "./BotAutomations";
import { BotItems } from "./BotItems";
import { BotMemory, BotSkillsAndSettings } from "./BotHomeDocuments";
import { BotRunHistory } from "./BotRunHistory";
import { useAssistantText } from "./i18n/assistantText";

export function BotHomePanel({
  data,
  error,
  active,
  assistant,
  history,
  workers,
  canOperate,
  onClose,
}: {
  data: BotHomeSnapshot | null | undefined;
  error: string | undefined;
  active: EnvironmentThreadShell;
  assistant: EnvironmentThreadShell;
  history: readonly EnvironmentThreadShell[];
  workers: readonly EnvironmentThreadShell[];
  canOperate: boolean;
  onClose: () => void;
}) {
  const t = useAssistantText();
  const avatarUrl = useBotAvatarUrl(assistant.environmentId, data ?? undefined);
  const subtitle = assistant.assistantProfile?.role?.trim() || data?.description?.trim() || null;
  return (
    <aside
      aria-label={t("Bot Home")}
      className="absolute inset-y-0 right-0 z-30 flex w-full max-w-md flex-col border-l border-border/80 bg-card shadow-xl md:relative md:z-auto md:w-96 md:shrink-0 md:shadow-none"
    >
      <header className="flex shrink-0 items-center justify-between gap-2.5 border-b border-border/70 bg-background/40 px-3.5 py-2.5 wco:pr-(--workspace-native-controls-inset)">
        <div className="flex min-w-0 items-center gap-2.5">
          <AssistantAvatar
            size="md"
            seed={assistant.id}
            preset={assistant.assistantProfile?.avatarPreset ?? assistant.assistantProfile?.preset}
            botAvatar={data?.avatar}
            avatarUrl={avatarUrl}
          />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h2 className="truncate text-sm font-semibold text-foreground">
                {data?.name ?? assistant.title}
              </h2>
              <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-2xs font-medium text-muted-foreground">
                {t("Bot Home")}
              </span>
            </div>
            {subtitle ? (
              <p className="truncate text-xs text-muted-foreground">{subtitle}</p>
            ) : (
              <p className="truncate text-xs text-muted-foreground">{assistant.title}</p>
            )}
          </div>
        </div>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost-muted"
          aria-label={t("Close Bot Home")}
          onClick={onClose}
        >
          <XIcon />
        </Button>
      </header>
      {data ? (
        <BotHomeTabs
          key={data.id}
          data={data}
          active={active}
          assistant={assistant}
          history={history}
          workers={workers}
          canOperate={canOperate}
        />
      ) : (
        <div className="flex flex-1 items-center justify-center p-6">
          <p role="status" className="text-xs text-muted-foreground">
            {t(error || data === null ? "Could not load Bot Home" : "Loading Bot Home…")}
          </p>
        </div>
      )}
    </aside>
  );
}

function BotHomeTabs({
  data,
  active,
  assistant,
  history,
  workers,
  canOperate,
}: {
  data: BotHomeSnapshot;
  active: EnvironmentThreadShell;
  assistant: EnvironmentThreadShell;
  history: readonly EnvironmentThreadShell[];
  workers: readonly EnvironmentThreadShell[];
  canOperate: boolean;
}) {
  const t = useAssistantText();
  const hosts = useBotHomes(assistant.environmentId)?.data ?? [];
  const tabs = [
    "Work items",
    "Automations",
    "Soul & memory",
    "Skills & settings",
    "Run history",
  ] as const;
  const [tab, setTab] = useState<(typeof tabs)[number]>("Work items");
  const [saved, setSaved] = useState<BotHomeSnapshot>();
  const [failed, setFailed] = useState(false);
  const pending = useRef(false);
  const bot = saved && saved.updatedAt >= data.updatedAt ? saved : data;
  const mutate = async (action: () => Promise<BotHomeSnapshot>) => {
    if (!canOperate || pending.current) return false;
    pending.current = true;
    let updated: BotHomeSnapshot | null;
    try {
      updated = await action();
    } catch {
      updated = null;
    }
    pending.current = false;
    setFailed(updated === null);
    if (updated === null) return false;
    setSaved(updated);
    return true;
  };
  const pendingAttention =
    bot.needsYouCount +
    [...history, ...workers].filter(
      (thread) => thread.hasPendingApprovals || thread.hasPendingUserInput,
    ).length;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        role="group"
        aria-label={t("Bot Home sections")}
        className="flex shrink-0 items-center gap-0.5 overflow-x-auto border-b border-border/70 px-2.5 pt-1.5 scrollbar-none"
      >
        {tabs.map((entry) => {
          const selected = tab === entry;
          return (
            <button
              key={entry}
              type="button"
              aria-pressed={selected}
              onClick={() => setTab(entry)}
              className={cn(
                "relative inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-t-md px-2.5 pb-2 pt-1 text-xs font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
                selected
                  ? "text-foreground"
                  : "text-muted-foreground hover:bg-(--glimmer-hover) hover:text-foreground",
              )}
            >
              <span>{t(entry)}</span>
              {entry === "Work items" && pendingAttention > 0 ? (
                <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-warning/20 px-1 text-2xs font-semibold tabular-nums text-warning-foreground">
                  {pendingAttention}
                </span>
              ) : null}
              {selected ? (
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-x-1.5 bottom-0 h-0.5 rounded-full bg-primary"
                />
              ) : null}
            </button>
          );
        })}
      </div>
      {failed && (
        <p
          role="alert"
          className="mx-3.5 mt-3 rounded-lg border border-destructive/30 bg-destructive/8 px-2.5 py-1.5 text-xs text-destructive"
        >
          {t("Could not save Bot Home")}
        </p>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto p-3.5">
        <div hidden={tab !== "Work items"}>
          <BotItems
            bot={bot}
            active={active}
            family={[...history, ...workers]}
            hosts={hosts}
            canOperate={canOperate}
            mutate={mutate}
          />
        </div>
        {tab === "Automations" && (
          <BotAutomations
            bot={bot}
            assistant={assistant}
            history={history}
            canOperate={canOperate}
          />
        )}
        <div hidden={tab !== "Soul & memory"}>
          <BotMemory bot={bot} active={active} canOperate={canOperate} mutate={mutate} />
        </div>
        <div hidden={tab !== "Skills & settings"}>
          <BotSkillsAndSettings bot={bot} active={active} canOperate={canOperate} mutate={mutate} />
        </div>
        {tab === "Run history" && (
          <BotRunHistory environmentId={assistant.environmentId} botId={bot.id} workers={workers} />
        )}
      </div>
    </div>
  );
}
