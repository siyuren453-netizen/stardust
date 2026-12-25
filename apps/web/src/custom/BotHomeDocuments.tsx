import { useState } from "react";
import {
  ChevronRightIcon,
  CompassIcon,
  FileTextIcon,
  FolderOpenIcon,
  ListChecksIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { parseBotMemoryFacts } from "@t3tools/shared/custom/orca-bot-soul";
import { useNavigate } from "@tanstack/react-router";
import type { BotHomeSnapshot } from "@t3tools/shared/custom/orca-bot-types";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Textarea } from "../components/ui/textarea";
import { toastManager } from "../components/ui/toast";
import { cn } from "../lib/utils";
import { BotAvatarPicker, validBotAvatarFile } from "./BotAvatarPicker";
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
  const [open, setOpen] = useState(false);
  const dirty = draft !== undefined && draft !== content;
  return (
    <div className="overflow-hidden rounded-xl border border-border/65 bg-background/55">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-start transition-colors hover:bg-(--glimmer-hover)"
      >
        <ChevronRightIcon
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground transition-transform duration-150",
            open && "rotate-90",
          )}
          aria-hidden
        />
        <FileTextIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1 truncate font-mono text-xs font-medium text-foreground">
          {name}
        </span>
        {dirty && <span className="h-2.5 w-[2.5px] shrink-0 rounded-full bg-primary" />}
      </button>
      {open && (
        <form
          className="grid gap-2 border-t border-border/55 p-3"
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
            <div className="flex items-center justify-between gap-2">
              <Button type="submit" size="xs" disabled={!dirty}>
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
                  <Trash2Icon />
                  {t("Delete")}
                </Button>
              )}
            </div>
          )}
        </form>
      )}
    </div>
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
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold text-muted-foreground">
          {t(skill ? "Bot skills" : "Memory topics")}
        </h3>
        {canOperate && !adding && (
          <Button type="button" size="xs" variant="ghost-muted" onClick={() => setAdding(true)}>
            <PlusIcon />
            {t(skill ? "New skill" : "New memory topic")}
          </Button>
        )}
      </div>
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
      {canOperate && adding && (
        <form
          className="grid gap-2 rounded-xl border border-border/65 bg-background/60 p-3"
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
            <Button type="button" size="xs" variant="ghost-muted" onClick={() => setAdding(false)}>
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
  const navigate = useNavigate();
  const send = async (trigger: "tidy" | "look_around") => {
    if (!canOperate || sending) return;
    setSending(true);
    await api
      .triggerRun(bot.id, trigger)
      .then((run) =>
        run.threadId
          ? navigate({
              to: "/$environmentId/$threadId",
              params: { environmentId: active.environmentId, threadId: run.threadId },
            })
          : undefined,
      )
      .catch(() => toastManager.add({ type: "error", title: t("Could not send instruction") }))
      .finally(() => setSending(false));
  };
  const facts = parseBotMemoryFacts(bot.memory);
  return (
    <div className="grid gap-4">
      {canOperate && (
        <div className="grid grid-cols-2 gap-2">
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={sending}
            onClick={() => void send("tidy")}
          >
            <ListChecksIcon />
            {t("Tidy up memory")}
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={sending}
            onClick={() => void send("look_around")}
          >
            <CompassIcon />
            {t("Look around the project")}
          </Button>
        </div>
      )}

      <section className="grid gap-2">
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
      </section>

      {canOperate && (
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (fact.trim())
              void mutate(() => api.memory(bot.id, { fact: fact.trim() })).then((saved) => {
                if (saved) setFact("");
              });
          }}
        >
          <div className="min-w-0 flex-1">
            <Input
              aria-label={t("New memory fact")}
              placeholder={t("New memory fact")}
              value={fact}
              onChange={(event) => setFact(event.target.value)}
            />
          </div>
          <Button type="submit" size="sm" variant="outline" disabled={!fact.trim()}>
            {t("Add fact")}
          </Button>
        </form>
      )}

      {facts.length > 0 && (
        <ul className="grid gap-1.5">
          {facts.map((entry) => (
            <li
              key={entry.line}
              className="group flex items-start gap-2 rounded-xl border border-border/50 bg-muted/20 px-3 py-2 text-xs leading-relaxed"
            >
              <span className="min-w-0 flex-1 break-words text-foreground/90">{entry.text}</span>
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
      )}

      <BotFiles
        prefix="memory"
        entries={bot.memoryTopics.map(({ topic, content }) => ({ name: topic, content }))}
        canOperate={canOperate}
        save={(topic, content) => mutate(() => api.topic(bot.id, topic, content))}
      />
    </div>
  );
}

export function BotSkillsAndSettings({ bot, active, canOperate, mutate }: PanelProps) {
  const t = useAssistantText();
  const api = botHomeClient(active.environmentId);
  const avatarUrl = useBotAvatarUrl(active.environmentId, bot);
  return (
    <div className="grid gap-5">
      <BotFiles
        prefix="skills"
        entries={bot.skills}
        canOperate={canOperate}
        save={(name, content) => mutate(() => api.skill(bot.id, name, content))}
      />
      <div className="rounded-xl border border-border/60 bg-background/55 p-3">
        <BotAvatarPicker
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
      </div>
      <div className="grid gap-1.5 rounded-xl border border-border/55 bg-muted/20 p-3 text-xs">
        <h3 className="flex items-center gap-1.5 font-semibold text-muted-foreground">
          <FolderOpenIcon className="size-3.5" aria-hidden />
          <span>{t("Bot home folder")}</span>
        </h3>
        <p className="break-all font-mono text-2xs text-muted-foreground">{bot.homeDir}</p>
      </div>
    </div>
  );
}
