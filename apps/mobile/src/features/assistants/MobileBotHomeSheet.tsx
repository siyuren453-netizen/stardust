import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";
import {
  BOT_ITEM_STATUSES,
  isBotItemTerminal,
  type BotHomeSnapshot,
  type BotHomeSummary,
  type BotItem,
} from "@t3tools/shared/custom/orca-bot-types";
import { parseBotMemoryFacts } from "@t3tools/shared/custom/orca-bot-soul";
import { AppText } from "../../components/ui/AppText";
import { SettingsSection } from "../settings/components/SettingsSection";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Menu } from "../../components/ui/Menu";
import type { BotHomeClient } from "../../custom/botHomeClient";
import { botQueryError } from "../../custom/mobile-bot-query";
import { BotAction, BotError, BotField, BotSection, BotSheet } from "./MobileBotSheetControls";
import { MobileBotSchedules } from "./MobileBotSchedules";
import { MobileBotRunHistory } from "./MobileBotRunHistory";

type Mutation = (operation: () => Promise<BotHomeSnapshot>) => Promise<boolean>;

function createBotHomeStore(botApi: BotHomeClient | null, threadId: string) {
  type Request = { revision: string | undefined; attempt: number };
  type Result = { request: Request; home: BotHomeSnapshot | null; error: string | null };
  let received: Result | null = null;
  let pending: { controller: AbortController; notify: () => void; request: Request } | null = null;

  return {
    getSnapshot: () => received,
    subscribe(request: Request, notify: () => void) {
      if (!botApi) return () => {};
      const controller = new AbortController();
      const subscription = { controller, notify, request };
      pending = subscription;
      const publish = (home: BotHomeSnapshot | null, error: string | null) => {
        if (controller.signal.aborted) return;
        received = { request, home, error };
        notify();
      };
      void botApi.byThread(threadId, controller.signal).then(
        (home) => publish(home, null),
        (cause: unknown) => publish(null, botQueryError(cause)),
      );
      return () => {
        controller.abort();
        if (pending === subscription) pending = null;
      };
    },
    setHome(request: Request, home: BotHomeSnapshot) {
      if (pending?.request === request) pending.controller.abort();
      received = { request, home, error: null };
      pending?.notify();
    },
  };
}

export function useBotHome(botApi: BotHomeClient | null, threadId: string, revision?: string) {
  const [attempt, setAttempt] = useState(0);
  const store = useMemo(() => createBotHomeStore(botApi, threadId), [botApi, threadId]);
  const request = useMemo(() => ({ attempt, revision }), [attempt, revision]);
  const subscribe = useCallback(
    (notify: () => void) => store.subscribe(request, notify),
    [store, request],
  );
  const current = useSyncExternalStore(subscribe, store.getSnapshot);
  const settled = current?.request === request;
  return {
    home: current?.home ?? null,
    missing: settled && !current.home && !current.error,
    error: settled ? current.error : null,
    reload: () => setAttempt((value) => value + 1),
    setHome: (home: BotHomeSnapshot) => store.setHome(request, home),
  };
}

export function MobileBotHomeSheet(props: {
  botApi: BotHomeClient;
  root: React.ComponentProps<typeof MobileBotSchedules>["root"];
  directory: readonly BotHomeSummary[];
  canOperate: boolean;
  onClose: () => void;
  openThread: (id: string) => void;
  onPrompt: (text: string) => void;
  onScheduleSettings: () => void;
}) {
  const gt = useGT();
  const { botApi, root, directory } = props;
  const bot = directory.find((entry) => entry.threadId === root.id);
  const {
    home,
    error: loadError,
    missing,
    setHome,
    reload,
  } = useBotHome(botApi, root.id, bot?.updatedAt);
  const [tab, setTab] = useState<"items" | "schedule" | "files" | "runs">("items");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mutate: Mutation = async (operation) => {
    if (!props.canOperate || busy) return false;
    setBusy(true);
    setError(null);
    return Promise.resolve()
      .then(operation)
      .then((home) => {
        setHome(home);
        return true;
      })
      .catch((cause: unknown) => {
        setError(botQueryError(cause));
        return false;
      })
      .finally(() => setBusy(false));
  };

  const triggerRun = async (trigger: "tidy" | "look_around") => {
    if (!home || !props.canOperate || busy) return;
    setBusy(true);
    setError(null);
    await botApi
      .triggerRun(home.id, trigger)
      .then((run) => {
        if (run.threadId) props.openThread(run.threadId);
      })
      .catch((cause: unknown) => setError(botQueryError(cause)))
      .finally(() => setBusy(false));
  };

  return (
    <BotSheet title={gt("Bot Home")} onClose={props.onClose}>
      <View
        accessibilityRole="tablist"
        className="flex-row flex-wrap gap-1 rounded-xl bg-subtle p-1"
      >
        {(
          [
            ["items", gt("Work items")],
            ["schedule", gt("Scheduled tasks")],
            ["files", gt("Soul, memory and skills")],
            ["runs", gt("Run history")],
          ] as const
        ).map(([id, label]) => (
          <Pressable
            key={id}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === id }}
            onPress={() => setTab(id)}
            className={
              tab === id
                ? "min-h-11 grow basis-[47%] items-center justify-center rounded-lg bg-grouped-card px-2 py-1"
                : "min-h-11 grow basis-[47%] items-center justify-center px-2 py-1 active:opacity-60"
            }
          >
            <AppText
              className={
                tab === id
                  ? "text-center font-t3-medium text-sm text-primary-text"
                  : "text-center text-sm text-foreground-secondary"
              }
            >
              {label}
            </AppText>
          </Pressable>
        ))}
      </View>
      <BotError error={error ?? loadError ?? (missing ? gt("Assistant unavailable") : null)} />
      {!home ? (
        loadError || missing ? (
          <BotAction label={gt("Try again")} onPress={reload} />
        ) : (
          <AppText>{gt("Loading…")}</AppText>
        )
      ) : tab === "items" ? (
        <MobileBotWorkItems
          home={home}
          botApi={botApi}
          directory={directory}
          disabled={!props.canOperate || busy}
          mutate={mutate}
          openThread={props.openThread}
        />
      ) : tab === "schedule" ? (
        <MobileBotSchedules
          root={root}
          drafts={home.schedules}
          onSettings={props.onScheduleSettings}
        />
      ) : tab === "runs" ? (
        <MobileBotRunHistory
          key={home.id}
          botApi={botApi}
          botId={home.id}
          root={root}
          openThread={props.openThread}
        />
      ) : (
        <BotFiles
          home={home}
          botApi={botApi}
          disabled={!props.canOperate || busy}
          mutate={mutate}
          onRun={triggerRun}
        />
      )}
    </BotSheet>
  );
}

export function MobileBotWorkItems(props: {
  home: BotHomeSnapshot;
  botApi: BotHomeClient;
  directory: readonly BotHomeSummary[];
  disabled: boolean;
  mutate: Mutation;
  openThread: (id: string) => void;
}) {
  const gt = useGT();
  const { home, botApi, disabled, mutate } = props;
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [creating, setCreating] = useState(false);
  const labels = {
    needs_you: gt("Needs you"),
    in_progress: gt("In progress"),
    waiting: gt("Waiting"),
    planned: gt("Planned"),
    open: gt("Open work item"),
    closed: gt("Closed"),
    done: gt("Done"),
    dismissed: gt("Dismissed work item"),
  };
  return (
    <View className="gap-4">
      {creating ? (
        <View className="gap-2">
          <BotField
            label={gt("Work item title")}
            value={title}
            change={setTitle}
            disabled={disabled}
          />
          <BotField
            label={gt("Details")}
            value={details}
            change={setDetails}
            multiline
            disabled={disabled}
          />
          <BotAction
            label={gt("Create work item")}
            disabled={disabled || !title.trim()}
            onPress={() =>
              void mutate(() =>
                botApi.createItem(home.id, {
                  title: title.trim(),
                  details,
                  threadId: home.threadId,
                }),
              ).then((saved) => {
                if (saved) {
                  setTitle("");
                  setDetails("");
                  setCreating(false);
                }
              })
            }
          />
          <BotAction label={gt("Cancel")} disabled={disabled} onPress={() => setCreating(false)} />
        </View>
      ) : (
        <BotAction
          label={gt("New work item")}
          disabled={disabled}
          onPress={() => setCreating(true)}
        />
      )}
      {BOT_ITEM_STATUSES.map((status) => {
        const items = home.items.filter((item) => item.status === status);
        if (items.length === 0) return null;
        return (
          <SettingsSection
            key={status}
            title={`${labels[status]} · ${items.length}`}
            showDividers
            dividerInsetLeft={14}
          >
            {items.map((item) => (
              <WorkItem
                key={item.id}
                item={item}
                labels={labels}
                directory={props.directory}
                disabled={disabled}
                update={(patch) => mutate(() => botApi.updateItem(home.id, item.id, patch))}
                openThread={props.openThread}
              />
            ))}
          </SettingsSection>
        );
      })}
    </View>
  );
}

function WorkItem(props: {
  item: BotItem;
  labels: Record<BotItem["status"], string>;
  directory: readonly BotHomeSummary[];
  disabled: boolean;
  update: (patch: Parameters<BotHomeClient["updateItem"]>[2]) => Promise<boolean>;
  openThread: (id: string) => void;
}) {
  const gt = useGT();
  const { item, disabled, update } = props;
  const [expanded, setExpanded] = useState(false);
  const [comment, setComment] = useState("");
  const people = [
    { id: "owner", title: gt("Me") },
    ...props.directory.map((bot) => ({ id: bot.id, title: bot.name })),
  ];
  const submit = (kind: "comment" | "decision") => {
    void update({ comment: { text: comment.trim(), kind } }).then((saved) => {
      if (saved) setComment("");
    });
  };
  return (
    <View className="gap-2 px-3.5 py-2">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded(!expanded)}
        className="min-h-11 flex-row items-center gap-2"
      >
        <View className="min-w-0 flex-1">
          <AppText className="font-t3-medium text-base text-foreground">{item.title}</AppText>
          <AppText className="text-sm text-foreground-muted">
            {people.find((person) => person.id === item.assignee)?.title ?? item.assignee}
          </AppText>
        </View>
        <SymbolView
          name={expanded ? "chevron.down" : "chevron.right"}
          size={12}
          tintColorClassName="accent-icon-muted"
        />
      </Pressable>
      {!isBotItemTerminal(item.status) && item.options?.length ? (
        <View className="flex-row flex-wrap gap-2">
          {item.options.map((option) => (
            <BotAction
              key={option}
              label={option}
              disabled={disabled}
              onPress={() => {
                void update({ status: "done", comment: { text: option, kind: "decision" } });
              }}
            />
          ))}
        </View>
      ) : null}
      {expanded ? (
        <>
          {item.details ? <AppText selectable>{item.details}</AppText> : null}
          <View className="flex-row flex-wrap gap-2">
            <Menu
              actions={BOT_ITEM_STATUSES.map((status) => ({
                id: status,
                title: props.labels[status],
              }))}
              onPressAction={({ nativeEvent }) => {
                const status = BOT_ITEM_STATUSES.find((value) => value === nativeEvent.event);
                if (status) void update({ status });
              }}
            >
              <BotAction label={props.labels[item.status]} onPress={() => {}} disabled={disabled} />
            </Menu>
            <Menu
              actions={people}
              onPressAction={({ nativeEvent }) => {
                if (people.some((person) => person.id === nativeEvent.event))
                  void update({ assignee: nativeEvent.event });
              }}
            >
              <BotAction label={gt("Assign")} onPress={() => {}} disabled={disabled} />
            </Menu>
            {item.threadId ? (
              <BotAction
                label={gt("Open full conversation")}
                onPress={() => {
                  if (item.threadId) props.openThread(item.threadId);
                }}
              />
            ) : null}
          </View>
          {item.comments.map((entry) => (
            <View key={entry.id} className="gap-1 rounded-lg bg-subtle p-2">
              <AppText className="text-xs text-foreground-muted">
                {entry.kind === "decision" ? gt("Decision") : gt("Comment")} · {entry.author}
              </AppText>
              <AppText selectable>{entry.text}</AppText>
            </View>
          ))}
          <BotField
            label={gt("Add a comment or decision")}
            value={comment}
            change={setComment}
            multiline
            disabled={disabled}
          />
          <View className="flex-row flex-wrap gap-2">
            <BotAction
              label={gt("Post comment")}
              disabled={disabled || !comment.trim()}
              onPress={() => submit("comment")}
            />
            <BotAction
              label={gt("Post decision")}
              disabled={disabled || !comment.trim()}
              onPress={() => submit("decision")}
            />
          </View>
        </>
      ) : null}
    </View>
  );
}

function BotFiles(props: {
  home: BotHomeSnapshot;
  botApi: BotHomeClient;
  disabled: boolean;
  mutate: Mutation;
  onRun: (trigger: "tidy" | "look_around") => Promise<void>;
}) {
  const gt = useGT();
  const { home, botApi, disabled, mutate } = props;
  const [soulDraft, setSoulDraft] = useState<string | null>(null);
  const [memoryDraft, setMemoryDraft] = useState<string | null>(null);
  const [fact, setFact] = useState("");
  const [skill, setSkill] = useState<{ name: string; content: string } | null>(null);
  return (
    <View className="gap-4">
      <BotSection title={gt("SOUL.md")}>
        <BotField
          label={gt("SOUL.md")}
          value={soulDraft ?? home.soul}
          change={setSoulDraft}
          multiline
          disabled={disabled}
        />
        <BotAction
          label={gt("Save soul")}
          disabled={disabled || soulDraft === null}
          onPress={() => {
            if (soulDraft !== null)
              void mutate(() => botApi.soul(home.id, soulDraft)).then((saved) => {
                if (saved) setSoulDraft(null);
              });
          }}
        />
      </BotSection>
      <BotSection title={gt("MEMORY.md")}>
        <BotField
          label={gt("MEMORY.md")}
          value={memoryDraft ?? home.memory}
          change={setMemoryDraft}
          multiline
          disabled={disabled}
        />
        <BotAction
          label={gt("Save memory")}
          disabled={disabled || memoryDraft === null}
          onPress={() => {
            if (memoryDraft !== null)
              void mutate(() => botApi.memory(home.id, { content: memoryDraft })).then((saved) => {
                if (saved) setMemoryDraft(null);
              });
          }}
        />
        <BotField label={gt("New memory fact")} value={fact} change={setFact} disabled={disabled} />
        <BotAction
          label={gt("Remember fact")}
          disabled={disabled || !fact.trim() || memoryDraft !== null}
          onPress={() =>
            void mutate(() => botApi.memory(home.id, { fact: fact.trim() })).then((saved) => {
              if (saved) setFact("");
            })
          }
        />
        {parseBotMemoryFacts(home.memory).map((entry) => (
          <View key={`fact-${entry.line}-${entry.text}`} className="gap-1 rounded-xl bg-card p-3">
            <AppText selectable>{entry.text}</AppText>
            <BotAction
              label={gt("Forget fact")}
              disabled={disabled || memoryDraft !== null}
              onPress={() => void mutate(() => botApi.forget(home.id, { fact: entry.text }))}
            />
          </View>
        ))}
        <BotAction
          label={gt("Tidy up memory")}
          disabled={disabled}
          onPress={() => void props.onRun("tidy")}
        />
      </BotSection>
      <BotSection title={gt("Skills")}>
        {home.skills.map((entry) => (
          <BotAction key={entry.name} label={entry.name} onPress={() => setSkill(entry)} />
        ))}
        {skill ? (
          <>
            <BotField
              label={gt("Skill name")}
              value={skill.name}
              change={(name) => setSkill({ ...skill, name })}
              disabled={disabled}
            />
            <BotField
              label={gt("SKILL.md")}
              value={skill.content}
              multiline
              change={(content) => setSkill({ ...skill, content })}
              disabled={disabled}
            />
            <BotAction
              label={gt("Save skill")}
              disabled={disabled || !skill.name.trim() || !skill.content.trim()}
              onPress={() =>
                void mutate(() => botApi.skill(home.id, skill.name.trim(), skill.content)).then(
                  (saved) => {
                    if (saved) setSkill(null);
                  },
                )
              }
            />
            {home.skills.some((entry) => entry.name === skill.name) ? (
              <BotAction
                label={gt("Remove skill")}
                disabled={disabled}
                onPress={() =>
                  void mutate(() => botApi.skill(home.id, skill.name, null)).then((saved) => {
                    if (saved) setSkill(null);
                  })
                }
              />
            ) : null}
            <BotAction label={gt("Cancel")} onPress={() => setSkill(null)} disabled={disabled} />
          </>
        ) : (
          <BotAction
            label={gt("Add skill")}
            disabled={disabled}
            onPress={() => setSkill({ name: "", content: "" })}
          />
        )}
      </BotSection>
      <BotAction
        label={gt("Look around the project")}
        disabled={disabled}
        onPress={() => void props.onRun("look_around")}
      />
    </View>
  );
}
