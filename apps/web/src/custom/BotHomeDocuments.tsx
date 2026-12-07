import { useState } from "react";
import { parseBotMemoryFacts } from "@t3tools/shared/custom/orca-bot-soul";
import type { BotHomeSnapshot } from "@t3tools/shared/custom/orca-bot-types";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Textarea } from "../components/ui/textarea";
import { toastManager } from "../components/ui/toast";
import { newMessageId } from "../lib/utils";
import { threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { BotMascotPicker, validBotAvatarFile } from "./BotMascotPicker";
import { botHomeClient, useBotAvatarUrl } from "./botHomeClient";
import { useAssistantText } from "./i18n/assistantText";

type Mutate = (action: () => Promise<BotHomeSnapshot>) => Promise<boolean>;
type PanelProps = {
  bot: BotHomeSnapshot;
  active: EnvironmentThreadShell;
  canOperate: boolean;
  mutate: Mutate;
};

function BotDocument({
  name,
  content,
  canOperate,
  save,
  remove,
}: {
  name: string;
  content: string;
  canOperate: boolean;
  save: (value: string) => Promise<boolean>;
  remove?: () => Promise<boolean>;
}) {
  const t = useAssistantText();
  const [draft, setDraft] = useState<string>();
  return (
    <details className="rounded-md border border-border px-2 py-1.5">
      <summary className="cursor-pointer break-all text-sm font-medium">{name}</summary>
      <form
        className="mt-2 grid gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (draft === undefined || !canOperate) return;
          void save(draft).then((saved) => {
            if (saved) setDraft((current) => (current === draft ? undefined : current));
          });
        }}
      >
        <Textarea
          aria-label={name}
          value={draft ?? content}
          readOnly={!canOperate}
          rows={7}
          onChange={(event) => setDraft(event.target.value)}
        />
        {canOperate && (
          <div className="flex gap-2">
            <Button type="submit" size="xs" disabled={draft === undefined || draft === content}>
              {t("Save")}
            </Button>
            {remove && (
              <Button
                type="button"
                size="xs"
                variant="ghost-muted"
                onClick={() => {
                  if (window.confirm(t("Delete this file?"))) void remove();
                }}
              >
                {t("Delete")}
              </Button>
            )}
          </div>
        )}
      </form>
    </details>
  );
}

function BotFiles({
  entries,
  prefix,
  canOperate,
  save,
}: {
  entries: readonly { name: string; content: string }[];
  prefix: "skills" | "memory";
  canOperate: boolean;
  save: (name: string, content: string | null) => Promise<boolean>;
}) {
  const t = useAssistantText();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [content, setContent] = useState("");
  const skill = prefix === "skills";
  return (
    <section className="grid gap-2">
      <h3 className="text-xs font-semibold">{t(skill ? "Bot skills" : "Memory topics")}</h3>
      {entries.map((entry) => (
        <BotDocument
          key={entry.name}
          name={skill ? `skills/${entry.name}/SKILL.md` : `memory/${entry.name}.md`}
          content={entry.content}
          canOperate={canOperate}
          save={(value) => save(entry.name, value)}
          remove={() => save(entry.name, null)}
        />
      ))}
      {canOperate && !adding && (
        <div>
          <Button type="button" size="xs" variant="outline" onClick={() => setAdding(true)}>
            {t(skill ? "New skill" : "New memory topic")}
          </Button>
        </div>
      )}
      {canOperate && adding && (
        <form
          className="grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const next = name.trim();
            if (!next || entries.some((entry) => entry.name.toLowerCase() === next.toLowerCase()))
              return;
            void save(next, content).then((saved) => {
              if (saved) {
                setAdding(false);
                setName("");
                setContent("");
              }
            });
          }}
        >
          <Input
            aria-label={t("File name")}
            placeholder={t("File name")}
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <Textarea
            aria-label={t("File content")}
            value={content}
            rows={5}
            onChange={(event) => setContent(event.target.value)}
          />
          <div className="flex gap-2">
            <Button
              size="xs"
              type="submit"
              disabled={
                !name.trim() ||
                entries.some((entry) => entry.name.toLowerCase() === name.trim().toLowerCase())
              }
            >
              {t("Save")}
            </Button>
            <Button type="button" size="xs" variant="ghost" onClick={() => setAdding(false)}>
              {t("Cancel")}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}

export function BotMemory({ bot, active, canOperate, mutate }: PanelProps) {
  const t = useAssistantText();
  const api = botHomeClient(active.environmentId);
  const [fact, setFact] = useState("");
  const [sending, setSending] = useState(false);
  const start = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const send = async (text: string) => {
    if (!canOperate || sending) return;
    setSending(true);
    const result = await start({
      environmentId: active.environmentId,
      input: {
        threadId: active.id,
        message: { messageId: newMessageId(), role: "user", text, attachments: [] },
        modelSelection: active.modelSelection,
        runtimeMode: active.runtimeMode,
        interactionMode: active.interactionMode,
        createdAt: new Date().toISOString(),
      },
    });
    setSending(false);
    if (result._tag === "Failure")
      toastManager.add({ type: "error", title: t("Could not send instruction") });
  };
  return (
    <div className="grid gap-3">
      <BotDocument
        name={t("SOUL.md")}
        content={bot.soul}
        canOperate={canOperate}
        save={(content) => mutate(() => api.soul(bot.id, content))}
      />
      <BotDocument
        name={t("MEMORY.md")}
        content={bot.memory}
        canOperate={canOperate}
        save={(content) => mutate(() => api.memory(bot.id, { content }))}
      />
      {canOperate && (
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (fact.trim())
              void mutate(() => api.memory(bot.id, { fact: fact.trim() })).then((saved) => {
                if (saved) setFact("");
              });
          }}
        >
          <div className="min-w-36 flex-1">
            <Input
              aria-label={t("New memory fact")}
              placeholder={t("New memory fact")}
              value={fact}
              onChange={(event) => setFact(event.target.value)}
            />
          </div>
          <Button type="submit" size="sm" disabled={!fact.trim()}>
            {t("Add fact")}
          </Button>
        </form>
      )}
      <ul className="grid gap-1">
        {parseBotMemoryFacts(bot.memory).map((entry) => (
          <li key={entry.line} className="flex items-start gap-2 text-xs">
            <span className="min-w-0 flex-1 break-words">{entry.text}</span>
            {canOperate && (
              <Button
                type="button"
                size="xs"
                variant="ghost-muted"
                onClick={() => {
                  if (window.confirm(t("Forget this fact?")))
                    void mutate(() => api.forget(bot.id, { fact: entry.text }));
                }}
              >
                {t("Forget")}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <BotFiles
        prefix="memory"
        entries={bot.memoryTopics.map(({ topic, content }) => ({ name: topic, content }))}
        canOperate={canOperate}
        save={(topic, content) => mutate(() => api.topic(bot.id, topic, content))}
      />
      {canOperate && (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={sending}
            onClick={() =>
              void send(
                t(
                  "Review your MEMORY.md and topic notes. Merge duplicates, keep useful facts, and summarize what changed.",
                ),
              )
            }
          >
            {t("Tidy up memory")}
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={sending}
            onClick={() =>
              void send(
                t(
                  "Look around this project. Summarize how it is organized and save durable, useful facts to your memory.",
                ),
              )
            }
          >
            {t("Look around the project")}
          </Button>
        </div>
      )}
    </div>
  );
}

export function BotSkillsAndSettings({ bot, active, canOperate, mutate }: PanelProps) {
  const t = useAssistantText();
  const api = botHomeClient(active.environmentId);
  const avatarUrl = useBotAvatarUrl(active.environmentId, bot);
  return (
    <div className="grid gap-4">
      <BotFiles
        prefix="skills"
        entries={bot.skills}
        canOperate={canOperate}
        save={(name, content) => mutate(() => api.skill(bot.id, name, content))}
      />
      <BotMascotPicker
        value={bot.avatar}
        customUrl={avatarUrl}
        disabled={!canOperate}
        onSelect={(avatar) => {
          if (avatar !== bot.avatar) void mutate(() => api.save(bot.id, { avatar }));
        }}
        onUpload={(file) => {
          if (validBotAvatarFile(file)) void mutate(() => api.upload(bot.id, file));
          else toastManager.add({ type: "error", title: t("Choose an image up to 5 MB") });
        }}
      />
      <div className="grid gap-1 text-xs">
        <h3 className="font-semibold">{t("Bot home folder")}</h3>
        <p className="break-all font-mono text-muted-foreground">{bot.homeDir}</p>
      </div>
    </div>
  );
}
