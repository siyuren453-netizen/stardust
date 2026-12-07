import { useRef, useState } from "react";
import { XIcon } from "lucide-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { BotHomeSnapshot } from "@t3tools/shared/custom/orca-bot-types";
import { Button } from "../components/ui/button";
import { useBotHomes } from "./botHomeClient";
import { BotAutomations } from "./BotAutomations";
import { BotItems } from "./BotItems";
import { BotMemory, BotSkillsAndSettings } from "./BotHomeDocuments";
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
  return (
    <aside
      aria-label={t("Bot Home")}
      className="absolute inset-y-0 right-0 z-30 flex w-full max-w-md flex-col border-l border-border bg-card shadow-lg md:relative md:z-auto md:w-96 md:shrink-0 md:shadow-none"
    >
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-2 wco:pr-(--workspace-native-controls-inset)">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">{t("Bot Home")}</h2>
          <p className="truncate text-xs text-muted-foreground">{assistant.title}</p>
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
        <p role="status" className="p-3 text-sm text-muted-foreground">
          {t(error || data === null ? "Could not load Bot Home" : "Loading Bot Home…")}
        </p>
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
  const tabs = ["Work items", "Automations", "Soul & memory", "Skills & settings"] as const;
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
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        role="group"
        aria-label={t("Bot Home sections")}
        className="flex flex-wrap gap-1 border-b border-border px-2 py-1"
      >
        {tabs.map((entry) => (
          <Button
            key={entry}
            type="button"
            size="xs"
            variant={tab === entry ? "secondary" : "ghost-muted"}
            aria-pressed={tab === entry}
            onClick={() => setTab(entry)}
          >
            {t(entry)}
          </Button>
        ))}
      </div>
      {failed && (
        <p role="alert" className="px-3 pt-2 text-xs text-destructive">
          {t("Could not save Bot Home")}
        </p>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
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
      </div>
    </div>
  );
}
