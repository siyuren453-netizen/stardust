import { REASONING_EFFORT_OPTION_IDS } from "@t3tools/client-runtime/state/thread-execution";
import { selectableProviderOptionChoices } from "@t3tools/client-runtime/model-traits";
import { getProviderOptionCurrentLabel } from "@t3tools/shared/model";
import {
  resolveProviderOptionDescriptors,
  applyProviderOptionSelection,
} from "../../lib/providerOptions";
import { ALL_ASSISTANT_PRESETS, createAssistantPresetDraft } from "../../custom/assistantProfiles";
import {
  localAssistantProfile,
  saveLocalAssistantProfile,
} from "../../custom/localAssistantProfile";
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
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { AssistantAvatarSvg } from "../../custom/AssistantHubPanel";
import { buildModelOptions } from "../../lib/modelOptions";
import { useServerConfigs } from "../../state/entities";
import { threadEnvironment, useEnvironmentThread } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "../settings/components/SettingsSection";
import { SettingsScreen } from "../settings/components/SettingsScreen";

const NO_DELEGATION = "Decline tasks delegated by the butler and invitations to group discussions.";

export function AssistantSettingsScreen({
  route,
}: StaticScreenProps<{ environmentId: string; threadId: string }>) {
  const gt = useGT();
  const environmentId = EnvironmentId.make(route.params.environmentId);
  const threadId = ThreadId.make(route.params.threadId);
  const state = useEnvironmentThread(environmentId, threadId);
  const thread = Option.getOrNull(state.data)?.thread;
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
      initialName={thread.title}
      profile={thread.assistantProfile}
      model={thread.modelSelection}
    />
  );
}

function AssistantSettingsForm(props: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  initialName: string;
  profile: AssistantProfile;
  model: ModelSelection;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const config = useServerConfigs().get(props.environmentId);
  const options = buildModelOptions(config, props.model, undefined, null).filter(
    (option) => !option.isUnavailable,
  );
  const [local] = useState(() => localAssistantProfile(props.environmentId, props.threadId));
  const [avatar, setAvatar] = useState(
    local?.avatar ??
      props.profile.preset ??
      (props.profile.kind === "butler" ? "butler" : "development"),
  );
  const [name, setName] = useState(props.initialName);
  const [role, setRole] = useState(props.profile.role);
  const [instructions, setInstructions] = useState(
    props.profile.instructions
      .split("\n")
      .filter((line) => line !== NO_DELEGATION)
      .join("\n"),
  );
  const [references, setReferences] = useState(props.profile.references ?? "");
  const [rules, setRules] = useState(props.profile.rules ?? "");
  const [delegate, setDelegate] = useState(
    local?.acceptsTasks ?? !props.profile.instructions.split("\n").includes(NO_DELEGATION),
  );
  const [model, setModel] = useState(props.model);
  const [busy, setBusy] = useState(false);
  const update = useAtomCommand(threadEnvironment.updateMetadata);
  const permitted = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const providerChoices = [
    ...new Map(options.map((option) => [option.providerKey, option])).values(),
  ];
  const models = options.filter((option) => option.selection.instanceId === model.instanceId);
  const descriptors = resolveProviderOptionDescriptors({
    capabilities: models.find((o) => o.selection.model === model.model)?.capabilities,
    selections: model.options,
  });
  const effort = descriptors.find(
    (d) =>
      d.type === "select" && (d.role === "reasoning" || REASONING_EFFORT_OPTION_IDS.includes(d.id)),
  );
  const nextInstructions = [instructions.trim(), ...(delegate ? [] : [NO_DELEGATION])]
    .filter(Boolean)
    .join("\n");
  const valid = permitted && !!name.trim() && !!role.trim() && nextInstructions.length <= 4000;
  async function save() {
    if (!valid || busy) return;
    setBusy(true);
    const result = await update({
      environmentId: props.environmentId,
      input: {
        threadId: props.threadId,
        title: name.trim(),
        assistantSettings: {
          role: role.trim(),
          instructions: nextInstructions,
          references: references.trim(),
          rules: rules.trim(),
          modelSelection: model,
        },
      },
    });
    setBusy(false);
    if (result._tag === "Success") {
      saveLocalAssistantProfile(props.environmentId, props.threadId, {
        avatar,
        acceptsTasks: delegate,
      });
      navigation.goBack();
    }
  }
  const field = (
    label: string,
    value: string,
    change: (value: string) => void,
    multiline = false,
    maxLength = 4000,
  ) => (
    <View className="gap-1 px-3.5 py-2.5">
      <Text className="text-xs text-foreground-muted">{label}</Text>
      <AppTextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={change}
        multiline={multiline}
        editable={permitted && !busy}
        maxLength={maxLength}
        className="text-base text-foreground"
      />
    </View>
  );
  const picker = (
    label: string,
    value: string,
    items: readonly { id: string; title: string }[],
    select: (id: string) => void,
  ) => (
    <Menu actions={[...items]} onPressAction={({ nativeEvent }) => select(nativeEvent.event)}>
      <Pressable
        accessibilityRole="button"
        disabled={!permitted || busy}
        className="min-h-12 flex-row items-center gap-4 px-3.5"
      >
        <Text className="flex-1 text-foreground">{label}</Text>
        <Text className="shrink text-sm text-primary-text" numberOfLines={1}>
          {value} ›
        </Text>
      </Pressable>
    </Menu>
  );
  return (
    <SettingsScreen title={gt("Bot settings")}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-4 px-4 py-4"
      >
        <SettingsSection title={gt("Identity and appearance")}>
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
              className="flex-row items-center gap-3 px-3.5 py-3"
            >
              <AssistantAvatarSvg preset={avatar} size={38} hideStatusDot />
              <View className="flex-1">
                <Text className="font-t3-semibold text-base text-foreground">{name}</Text>
                <Text className="text-sm text-foreground-muted">{gt("Change appearance")}</Text>
              </View>
              <Text className="text-foreground-muted">›</Text>
            </Pressable>
          </Menu>
          {field(gt("Name"), name, setName, false, 100)}
        </SettingsSection>
        <SettingsSection title={gt("Agent and model")}>
          {picker(
            gt("Agent"),
            models[0]?.providerLabel ?? model.instanceId,
            providerChoices.map((o) => ({ id: o.providerKey, title: o.providerLabel })),
            (id) => {
              const next = options.find((o) => o.providerKey === id);
              if (next) setModel(next.selection);
            },
          )}
          {picker(
            gt("Model"),
            models.find((o) => o.selection.model === model.model)?.label ?? model.model,
            models.map((o) => ({ id: o.key, title: o.label })),
            (id) => {
              const next = models.find((o) => o.key === id);
              if (next) setModel(next.selection);
            },
          )}
          {effort?.type === "select"
            ? picker(
                effort.label,
                getProviderOptionCurrentLabel(effort, model) ?? gt("Default"),
                selectableProviderOptionChoices(effort).map((o) => ({ id: o.id, title: o.label })),
                (id) => {
                  const next = applyProviderOptionSelection(descriptors, {
                    id: effort.id,
                    value: id,
                  });
                  if (next) setModel({ ...model, options: next });
                },
              )
            : null}
          <View className="min-h-12 flex-row items-center px-3.5">
            <Text className="flex-1 text-foreground">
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
          {field(gt("Role"), role, setRole, false, 100)}
          {field(gt("Instructions"), instructions, setInstructions, true)}
        </SettingsSection>
        <SettingsSection title={gt("Knowledge and skills")}>
          {field(gt("Reference materials"), references, setReferences, true)}
          {field(gt("Rules"), rules, setRules, true)}
        </SettingsSection>
        <Pressable
          accessibilityRole="button"
          disabled={!valid || busy}
          onPress={() => void save()}
          className={`items-center rounded-2xl bg-primary py-3 ${!valid || busy ? "opacity-50" : ""}`}
        >
          <Text className="font-t3-semibold text-primary-foreground">{gt("Save")}</Text>
        </Pressable>
      </ScreenScrollView>
    </SettingsScreen>
  );
}
