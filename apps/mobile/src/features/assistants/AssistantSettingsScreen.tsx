import { BOT_MASCOT_IDS, mascotAvatar } from "@t3tools/shared/custom/orca-bot-mascots";
import type { BotMascotAvatar } from "@t3tools/shared/custom/orca-bot-mascots";
import { useMobileBotClient } from "../../custom/use-mobile-bots";
import { useBotHome } from "./MobileBotHomeSheet";
import { BotError } from "./MobileBotSheetControls";
import { SymbolView } from "../../components/ui/AppSymbol";
import { ProviderIcon } from "../../components/ProviderIcon";
import type { ReactNode } from "react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  isReasoningEffortDescriptor,
  localizeReasoningDescriptorLabel,
  localizeReasoningEffortLabel,
} from "@t3tools/client-runtime/state/thread-execution";
import { selectableProviderOptionChoices } from "@t3tools/client-runtime/model-traits";
import { getProviderOptionCurrentLabel } from "@t3tools/shared/model";
import {
  resolveProviderOptionDescriptors,
  applyProviderOptionSelection,
} from "../../lib/providerOptions";
import {
  ALL_ASSISTANT_PRESETS,
  assistantAvatarPreset,
  assistantAllowsDelegation,
  createAssistantPresetDraft,
} from "../../custom/assistantProfiles";
import {
  resolveProviderSkillsForCwd,
  isProviderSkillUserInvocable,
} from "@t3tools/client-runtime/providerSkills";
import { useComposerPathSearch } from "../../state/queries";
import { useEnvironmentScope } from "../../state/session";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  EnvironmentId,
  ThreadId,
  type AssistantProfile,
  type ModelSelection,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Alert, Pressable, View } from "react-native";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { AssistantAvatarSvg } from "../../custom/AssistantHubPanel";
import { buildModelOptions, formatMobileModelDisplayName } from "../../lib/modelOptions";
import { useProjects, useServerConfigs } from "../../state/entities";
import { threadEnvironment, useEnvironmentThread } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "../settings/components/SettingsSection";
import { SettingsScreen } from "../settings/components/SettingsScreen";

export function AssistantSettingsScreen({
  route,
}: StaticScreenProps<{ environmentId: string; threadId: string }>) {
  const gt = useGT();
  const m = useMessages();
  const environmentId = EnvironmentId.make(route.params.environmentId);
  const threadId = ThreadId.make(route.params.threadId);
  const state = useEnvironmentThread(environmentId, threadId);
  const thread = Option.getOrNull(state.data)?.thread;
  const projects = useProjects();
  if (!thread?.assistantProfile)
    return (
      <SettingsScreen title={gt("Bot settings")}>
        <Text className="p-4 text-foreground-muted">
          {Option.isSome(state.error)
            ? String(state.error.value)
            : state.status === "deleted"
              ? gt("Assistant unavailable")
              : gt("Loading…")}
        </Text>
      </SettingsScreen>
    );
  return (
    <AssistantSettingsForm
      key={JSON.stringify([environmentId, threadId])}
      environmentId={environmentId}
      threadId={threadId}
      cwd={
        thread.worktreePath ??
        projects.find((p) => p.id === thread.projectId && p.environmentId === environmentId)
          ?.workspaceRoot ??
        null
      }
      initialName={displayThreadTitle(thread.title, m)}
      profile={thread.assistantProfile}
      model={thread.modelSelection}
    />
  );
}

function AssistantSettingsForm(props: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  initialName: string;
  cwd: string | null;
  profile: AssistantProfile;
  model: ModelSelection;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const config = useServerConfigs().get(props.environmentId);
  const options = buildModelOptions(config, props.model, undefined, null).filter(
    (option) => !option.isUnavailable,
  );
  const [avatar, setAvatar] = useState(assistantAvatarPreset(props.profile) ?? "development");
  const client = useMobileBotClient(props.environmentId);
  const { home, error: botError } = useBotHome(client, props.threadId);
  const [choosingMascot, setChoosingMascot] = useState(false);
  const [mascot, setMascot] = useState<BotMascotAvatar | null>(null);
  const [soul, setSoul] = useState<string | null>(null);
  const [name, setName] = useState(props.initialName);
  const [role, setRole] = useState(props.profile.role);
  const [instructions, setInstructions] = useState(props.profile.instructions);
  const [references, setReferences] = useState(props.profile.references ?? "");
  const [rules, setRules] = useState(props.profile.rules ?? "");
  const [materialEditor, setMaterialEditor] = useState<"files" | "skills" | null>(null);
  const [delegate, setDelegate] = useState(assistantAllowsDelegation(props.profile));
  const [model, setModel] = useState(props.model);
  const [busy, setBusy] = useState(false);
  const update = useAtomCommand(threadEnvironment.updateMetadata, { reportFailure: false });
  const permitted = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const providerChoices = [
    ...new Map(options.map((option) => [option.providerKey, option])).values(),
  ];
  const models = options.filter((option) => option.selection.instanceId === model.instanceId);
  const provider = config?.providers.find((p) => p.instanceId === model.instanceId);
  const skills = provider
    ? resolveProviderSkillsForCwd(provider, props.cwd).filter(isProviderSkillUserInvocable)
    : [];
  const entries = references
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const skillPaths = new Set(skills.map((skill) => skill.path));
  const files = entries.filter((path) => !skillPaths.has(path));
  const selectedSkills = skills.filter((skill) => entries.includes(skill.path));
  const toggleReference = (path: string) =>
    setReferences((previous) => {
      const values = previous.split(/\r?\n/).filter(Boolean);
      const next = (
        values.includes(path) ? values.filter((item) => item !== path) : [...values, path]
      ).join("\n");
      return next.length <= 4000 ? next : previous;
    });
  const descriptors = resolveProviderOptionDescriptors({
    capabilities: models.find((o) => o.selection.model === model.model)?.capabilities,
    selections: model.options,
  });
  const effort = descriptors.find((d) => isReasoningEffortDescriptor(d));
  const valid = permitted && !!name.trim() && !!role.trim();
  async function save() {
    if (!valid || busy) return;
    setBusy(true);
    const assistantSettings = {
      role: role.trim(),
      instructions: instructions.trim(),
      references: references.trim(),
      rules: rules.trim(),
      avatarPreset: avatar,
      allowDelegation: delegate,
      modelSelection: model,
    };
    const result = await update({
      environmentId: props.environmentId,
      input: { threadId: props.threadId, title: name.trim(), assistantSettings },
    });
    if (result._tag === "Success") {
      const saveBotSettings = async () => {
        if (client && home && (mascot !== null || name.trim() !== home.name)) {
          await client.save(home.id, { name: name.trim(), ...(mascot ? { avatar: mascot } : {}) });
        }
        if (client && home && soul !== null) await client.soul(home.id, soul);
        navigation.goBack();
      };
      await saveBotSettings()
        .catch((error: unknown) =>
          Alert.alert(
            gt("Could not save settings"),
            error instanceof Error ? error.message : String(error),
          ),
        )
        .finally(() => setBusy(false));
      return;
    }
    setBusy(false);
    if (!isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      Alert.alert(
        gt("Could not save settings"),
        (failure instanceof Error ? errorDisplayMessage(failure, m) : null) ??
          gt("Try again in a moment."),
      );
    }
  }
  const field = (
    label: string,
    value: string,
    change: (value: string) => void,
    maxLength = 4000,
  ) => (
    <View className="gap-1 px-3.5 py-2.5">
      <AppTextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={change}
        multiline
        textAlignVertical="top"
        editable={permitted && !busy}
        maxLength={maxLength}
        className="min-h-20 max-h-48 rounded-lg border-0 bg-subtle px-2 py-2 text-sm text-foreground"
      />
    </View>
  );
  const picker = (
    icon: ReactNode,
    label: string,
    value: string,
    items: readonly { id: string; title: string }[],
    select: (id: string) => void,
  ) => (
    <Menu actions={[...items]} onPressAction={({ nativeEvent }) => select(nativeEvent.event)}>
      <Pressable
        accessibilityRole="button"
        disabled={!permitted || busy}
        className="min-h-12 flex-row items-center gap-3 px-4 py-2"
      >
        <View className="size-5 items-center justify-center">{icon}</View>
        <View className="min-w-0 flex-1 flex-row flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
          <Text className="shrink text-base text-foreground">{label}</Text>
          <Text className="shrink text-sm text-foreground-secondary" numberOfLines={2}>
            {value}
          </Text>
        </View>
        <SymbolView name="chevron.right" size={12} tintColorClassName="accent-icon-muted" />
      </Pressable>
    </Menu>
  );
  return (
    <SettingsScreen
      title={gt("Bot settings")}
      confirm={{
        label: gt("Save"),
        disabled: !valid || busy,
        loading: busy,
        onPress: () => void save(),
      }}
    >
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-4 px-4 py-4"
      >
        <SettingsSection>
          <View className="flex-row items-center gap-3 px-3.5 py-2">
            {home ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("Change appearance")}
                accessibilityState={{ expanded: choosingMascot }}
                onPress={() => setChoosingMascot(!choosingMascot)}
                className="size-11 items-center justify-center active:opacity-70"
              >
                <AssistantAvatarSvg
                  preset={avatar}
                  avatar={mascot ?? undefined}
                  bot={home}
                  botClient={client}
                  size={38}
                  hideStatusDot
                />
              </Pressable>
            ) : (
              <Menu
                actions={ALL_ASSISTANT_PRESETS.map((id) => ({
                  id,
                  title: createAssistantPresetDraft(id).name,
                }))}
                onPressAction={({ nativeEvent }) => {
                  const preset = ALL_ASSISTANT_PRESETS.find((p) => p === nativeEvent.event);
                  if (preset && permitted && !busy) setAvatar(preset);
                }}
              >
                <Pressable
                  accessibilityRole="button"
                  disabled={!permitted || busy}
                  accessibilityLabel={gt("Change appearance")}
                  className="h-11 w-11 items-center justify-center"
                >
                  <AssistantAvatarSvg
                    preset={avatar}
                    avatar={mascot ?? undefined}
                    bot={home ?? undefined}
                    botClient={client}
                    size={38}
                    hideStatusDot
                  />
                </Pressable>
              </Menu>
            )}
            <View className="min-w-0 flex-1">
              <AppTextInput
                accessibilityLabel={gt("Name")}
                placeholder={gt("Assistant name")}
                value={name}
                onChangeText={setName}
                maxLength={100}
                editable={permitted && !busy}
                className="min-h-11 rounded-none border-0 bg-transparent px-0 py-2 font-t3-semibold text-base text-foreground"
              />
              <View className="h-px bg-border-subtle" />
              <AppTextInput
                accessibilityLabel={gt("Role")}
                placeholder={gt("Role or specialty")}
                value={role}
                onChangeText={setRole}
                maxLength={100}
                editable={permitted && !busy}
                className="min-h-11 rounded-none border-0 bg-transparent px-0 py-2 text-sm text-foreground-secondary"
              />
            </View>
          </View>
          {home ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: choosingMascot }}
              onPress={() => setChoosingMascot(!choosingMascot)}
              className="min-h-11 flex-row items-center gap-2 border-t border-border-subtle px-4 active:opacity-70"
            >
              <Text className="min-w-0 flex-1 text-sm text-foreground-secondary">
                {gt("Bot mascot")}
              </Text>
              <SymbolView
                name={choosingMascot ? "chevron.down" : "chevron.right"}
                size={12}
                tintColorClassName="accent-icon-muted"
              />
            </Pressable>
          ) : null}
          <BotError error={botError} />
          {home && choosingMascot ? (
            <View className="flex-row flex-wrap gap-2 px-3 pb-3">
              {BOT_MASCOT_IDS.map((id) => {
                const value = mascotAvatar(id);
                const selected = (mascot ?? home?.avatar) === value;
                return (
                  <Pressable
                    key={id}
                    accessibilityRole="button"
                    accessibilityLabel={gt("Mascot {id}", { id })}
                    accessibilityState={{ selected }}
                    disabled={!home || !permitted || busy}
                    className={
                      selected
                        ? "rounded-xl border-2 border-primary p-1"
                        : "rounded-xl border-2 border-transparent p-1"
                    }
                    onPress={() => setMascot(value)}
                  >
                    <AssistantAvatarSvg avatar={value} size={38} hideStatusDot />
                  </Pressable>
                );
              })}
            </View>
          ) : null}
        </SettingsSection>
        <SettingsSection title={gt("Agent and model")} showDividers dividerInsetLeft={48}>
          {picker(
            <ProviderIcon
              provider={provider?.driver ?? model.instanceId}
              iconUrl={provider?.iconUrl}
              size={16}
            />,
            gt("Agent"),
            models[0]?.providerLabel ?? model.instanceId,
            providerChoices.map((o) => ({ id: o.providerKey, title: o.providerLabel })),
            (id) => {
              const next = options.find((o) => o.providerKey === id);
              if (next) setModel(next.selection);
            },
          )}
          {picker(
            <SymbolView
              name="slider.horizontal.3"
              size={16}
              tintColorClassName="accent-icon-muted"
            />,
            gt("Model"),
            models.find((o) => o.selection.model === model.model)?.label ??
              formatMobileModelDisplayName(
                model.model,
                provider?.models.find((candidate) => candidate.slug === model.model),
              ) ??
              model.model,
            models.map((o) => ({ id: o.key, title: o.label })),
            (id) => {
              const next = models.find((o) => o.key === id);
              if (next) setModel(next.selection);
            },
          )}
          {effort?.type === "select"
            ? picker(
                <SymbolView
                  name="slider.horizontal.3"
                  size={16}
                  tintColorClassName="accent-icon-muted"
                />,
                localizeReasoningDescriptorLabel(effort.label, m),
                localizeReasoningEffortLabel(getProviderOptionCurrentLabel(effort, model), m) ??
                  gt("Default"),
                selectableProviderOptionChoices(effort).map((o) => ({
                  id: o.id,
                  title: localizeReasoningEffortLabel(o.label, m) ?? o.label,
                })),
                (id) => {
                  const next = applyProviderOptionSelection(descriptors, {
                    id: effort.id,
                    value: id,
                  });
                  if (next) setModel({ ...model, options: next });
                },
              )
            : null}
          <View className="min-h-12 flex-row items-center gap-3 px-4 py-2">
            <SymbolView name="person.2" size={20} tintColorClassName="accent-icon-muted" />
            <Text className="flex-1 text-base text-foreground">
              {gt("Accept delegated work and group chats")}
            </Text>
            <ThemedSwitch
              accessibilityLabel={gt("Accept delegated work and group chats")}
              value={delegate}
              disabled={!permitted || busy}
              onValueChange={setDelegate}
            />
          </View>
        </SettingsSection>
        <SettingsSection title={gt("Responsibilities")}>
          <AppTextInput
            accessibilityLabel={gt("Instructions")}
            placeholder={gt("Describe what this assistant should focus on")}
            value={instructions}
            onChangeText={setInstructions}
            multiline
            textAlignVertical="top"
            maxLength={4000}
            editable={permitted && !busy}
            className="min-h-24 max-h-48 rounded-none border-0 bg-transparent px-3.5 py-3 text-sm text-foreground"
          />
        </SettingsSection>
        {home ? (
          <SettingsSection title={gt("SOUL.md")}>
            {field(gt("SOUL.md"), soul ?? home.soul, setSoul, 1024 * 1024)}
          </SettingsSection>
        ) : null}
        <SettingsSection title={gt("Knowledge and skills")} showDividers dividerInsetLeft={42}>
          {(["files", "skills"] as const).map((kind) => {
            const title = kind === "files" ? gt("Reference materials") : gt("Skills");
            const values = kind === "files" ? files : selectedSkills.map((skill) => skill.name);
            return (
              <Pressable
                key={kind}
                accessibilityRole="button"
                accessibilityState={{ expanded: materialEditor === kind }}
                onPress={() => setMaterialEditor(materialEditor === kind ? null : kind)}
                className="min-h-12 flex-row items-center gap-3 px-3.5 py-2"
              >
                <SymbolView
                  name={kind === "files" ? "doc" : "bolt.circle"}
                  size={16}
                  tintColorClassName="accent-icon-muted"
                />
                <View className="flex-1">
                  <Text className="text-base text-foreground">{title}</Text>
                  {values.length ? (
                    <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                      {values.join(" · ")}
                    </Text>
                  ) : null}
                </View>
                <Text className="text-sm text-foreground-muted">{values.length}</Text>
                <SymbolView
                  name={materialEditor === kind ? "chevron.down" : "chevron.right"}
                  size={12}
                  tintColorClassName="accent-icon-muted"
                  type="monochrome"
                />
              </Pressable>
            );
          })}
          {materialEditor === "files" ? (
            <>
              {field(gt("Reference materials"), references, setReferences)}
              {props.cwd && permitted && !busy ? (
                <ReferenceFileSearch
                  environmentId={props.environmentId}
                  cwd={props.cwd}
                  selected={entries}
                  onSelect={toggleReference}
                />
              ) : null}
              <Text className="px-3.5 pt-1 text-sm text-foreground-muted">{gt("Rules")}</Text>
              {field(gt("Rules"), rules, setRules)}
            </>
          ) : null}
          {materialEditor === "skills" ? (
            skills.length ? (
              skills.map((skill) => (
                <View key={skill.path} className="min-h-12 flex-row items-center gap-3 px-3.5">
                  <Text className="flex-1 text-foreground">{skill.name}</Text>
                  <ThemedSwitch
                    accessibilityLabel={skill.name}
                    value={entries.includes(skill.path)}
                    disabled={
                      !permitted ||
                      busy ||
                      (!entries.includes(skill.path) &&
                        references.length + 1 + skill.path.length > 4000)
                    }
                    onValueChange={() => toggleReference(skill.path)}
                  />
                </View>
              ))
            ) : (
              <Text className="p-3.5 text-foreground-muted">{gt("No skills available")}</Text>
            )
          ) : null}
        </SettingsSection>
      </ScreenScrollView>
    </SettingsScreen>
  );
}

function ReferenceFileSearch(props: {
  environmentId: EnvironmentId;
  cwd: string;
  selected: readonly string[];
  onSelect: (path: string) => void;
}) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const result = useComposerPathSearch({
    environmentId: props.environmentId,
    cwd: props.cwd,
    query: query.trim() || null,
  });
  return (
    <View className="gap-2 px-3.5 py-2">
      <AppTextInput
        accessibilityLabel={gt("Search files")}
        placeholder={gt("Search files")}
        value={query}
        onChangeText={setQuery}
        className="text-foreground"
      />
      {query.trim() && result.error ? (
        <Text className="text-danger-foreground">{result.error}</Text>
      ) : null}
      {query.trim()
        ? result.entries
            .filter((entry) => entry.kind === "file")
            .slice(0, 8)
            .map((entry) => (
              <Pressable
                key={entry.path}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: props.selected.includes(entry.path) }}
                onPress={() => props.onSelect(entry.path)}
                className="min-h-11 flex-row items-center gap-3"
              >
                <Text className="flex-1 text-foreground">{entry.path}</Text>
                <Text className="text-primary-text">
                  {props.selected.includes(entry.path) ? "✓" : "+"}
                </Text>
              </Pressable>
            ))
        : null}
    </View>
  );
}
