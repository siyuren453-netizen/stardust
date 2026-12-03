import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { type AssistantProfile, type EnvironmentId, type ModelSelection } from "@t3tools/contracts";
import {
  createModelSelection,
  formatModelSlugName,
  pickModelSelection,
} from "@t3tools/shared/model";
import * as Option from "effect/Option";
import { useState, type FormEvent } from "react";

import { ProviderModelPicker } from "../components/chat/ProviderModelPicker";
import { TraitsPicker } from "../components/chat/TraitsPicker";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "../components/settings/settingsLayout";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Textarea } from "../components/ui/textarea";
import { toastManager } from "../components/ui/toast";
import { useEnvironmentSettings } from "../hooks/useSettings";
import { getCustomModelOptionsByInstance } from "../modelSelection";
import { isProviderInstancePickerReady, providerInstanceEntriesFor } from "../providerInstances";
import { useEnvironmentProviders } from "../state/environments";
import { threadEnvironment, useEnvironmentThread } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { AssistantAvatar } from "./AssistantAvatar";
import { createAssistantPreset } from "./assistantHub.logic";
import { useAssistantLocale, useAssistantText } from "./i18n/assistantText";

type AssistantDraft = { name: string; profile: AssistantProfile; model: ModelSelection };

const modelKey = ({ instanceId, model }: ModelSelection) => JSON.stringify([instanceId, model]);

function modelSelectionsEqual(
  left: ModelSelection | undefined,
  right: ModelSelection | undefined,
): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  if (left.instanceId !== right.instanceId || left.model !== right.model) return false;
  const leftOptions = left.options ?? [];
  const rightOptions = right.options ?? [];
  if (leftOptions.length !== rightOptions.length) return false;
  return leftOptions.every(
    (option, index) =>
      option.id === rightOptions[index]?.id && option.value === rightOptions[index]?.value,
  );
}

export function useAssistantModels(environmentId: EnvironmentId | null, current?: ModelSelection) {
  const settings = useEnvironmentSettings(environmentId);
  const allProviders = useEnvironmentProviders();
  const providers = environmentId === null ? [] : (allProviders.get(environmentId) ?? []);
  const entries = providerInstanceEntriesFor(providers, settings, null);
  const models = entries.filter(isProviderInstancePickerReady).flatMap((entry) =>
    entry.models.map((model) => {
      const selection: ModelSelection = { instanceId: entry.instanceId, model: model.slug };
      return {
        key: modelKey(selection),
        label: `${entry.displayName} · ${model.name}`,
        selection,
      };
    }),
  );
  const preferred = current ?? settings.defaultModelSelection;
  const preferredKey = preferred ? modelKey(preferred) : undefined;
  if (current && models.every((item) => item.key !== preferredKey)) {
    models.push({
      key: modelKey(current),
      label: formatModelSlugName(current.model),
      selection: current,
    });
  }
  const matching = models.find((item) => item.key === preferredKey);
  return {
    entries,
    providers,
    settings,
    models,
    defaultModel: matching && preferred ? { ...matching, selection: preferred } : models[0],
    runtimeMode: settings.defaultRuntimeMode,
  };
}

export function AssistantProfileForm({
  environmentId,
  initial,
  canCreateButler = false,
  canSave,
  onClose,
  onSave,
}: {
  environmentId: EnvironmentId;
  initial?: AssistantDraft | undefined;
  canCreateButler?: boolean;
  canSave: boolean;
  onClose: () => void;
  onSave: (draft: AssistantDraft) => Promise<void>;
}) {
  const t = useAssistantText();
  const locale = useAssistantLocale();
  const { entries, providers, settings, defaultModel } = useAssistantModels(
    environmentId,
    initial?.model,
  );
  const [kind, setKind] = useState<AssistantProfile["kind"]>(initial?.profile.kind ?? "assistant");
  const [name, setName] = useState(initial?.name ?? "");
  const [role, setRole] = useState(initial?.profile.role ?? "");
  const [instructions, setInstructions] = useState(initial?.profile.instructions ?? "");
  const [selectedModel, setSelectedModel] = useState<ModelSelection | null>(null);
  const [saving, setSaving] = useState(false);

  const activeSelection = selectedModel ?? defaultModel?.selection ?? initial?.model;
  const activeEntry = activeSelection
    ? (entries.find((entry) => entry.instanceId === activeSelection.instanceId) ?? null)
    : null;
  const modelOptionsByInstance = getCustomModelOptionsByInstance(
    settings,
    providers,
    activeSelection?.instanceId,
    activeSelection?.model,
  );
  const valid = canSave && activeSelection !== undefined && !!name.trim() && !!role.trim();
  const modelFieldLabel = t(initial ? "Default model" : "Model");

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!valid || saving || !activeSelection) return;
    setSaving(true);
    await onSave({
      name: name.trim(),
      profile: { kind, role: role.trim(), instructions: instructions.trim() },
      model: activeSelection,
    });
    setSaving(false);
  };
  return (
    <form
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
      onSubmit={(event) => void submit(event)}
    >
      <DialogPanel>
        <div className="grid gap-4">
          <section className="grid gap-2.5">
            <div className="flex items-center gap-2">
              <AssistantAvatar
                preset={kind === "butler" ? "butler" : initial?.profile.preset}
                seed={initial?.name}
                size="sm"
              />
              <h3 className="text-sm font-semibold">{t("Identity and appearance")}</h3>
            </div>
            {canCreateButler && (
              <Select
                value={kind}
                onValueChange={(value) => {
                  if (value === null || value === kind) return;
                  setKind(value);
                  const preset = createAssistantPreset("butler", locale);
                  setName(value === "butler" ? preset.name : "");
                  setRole(value === "butler" ? preset.profile.role : "");
                  setInstructions(value === "butler" ? preset.profile.instructions : "");
                }}
              >
                <SelectTrigger aria-label={t("Assistant type")}>
                  <SelectValue>{kind === "butler" ? t("Butler") : t("Specialist")}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value="assistant">{t("Specialist")}</SelectItem>
                  <SelectItem value="butler">{t("Butler")}</SelectItem>
                </SelectPopup>
              </Select>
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
          </section>
          <section className="grid gap-2.5 border-t border-border pt-4">
            <h3 className="text-sm font-semibold">{t("Agent and model")}</h3>
            <div className="grid gap-1.5 text-sm">
              <span>{modelFieldLabel}</span>
              {activeSelection ? (
                <div
                  data-slot="assistant-model-picker-row"
                  className="flex min-w-0 flex-wrap items-center gap-1.5"
                >
                  <ProviderModelPicker
                    environmentId={environmentId}
                    activeInstanceId={activeSelection.instanceId}
                    groupCodexAccounts
                    model={activeSelection.model}
                    lockedProvider={null}
                    instanceEntries={entries}
                    modelOptionsByInstance={modelOptionsByInstance}
                    disabled={!canSave || saving}
                    popupAlign="start"
                    triggerAriaLabel={modelFieldLabel}
                    triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
                    onInstanceModelChange={(instanceId, model) =>
                      setSelectedModel(pickModelSelection(activeSelection, instanceId, model))
                    }
                  />
                  {activeEntry ? (
                    <TraitsPicker
                      provider={activeEntry.driverKind}
                      instanceId={activeSelection.instanceId}
                      models={activeEntry.models}
                      model={activeSelection.model}
                      modelOptions={activeSelection.options ?? []}
                      allowPromptInjectedEffort={false}
                      disabled={!canSave || saving}
                      triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
                      onModelOptionsChange={(options) =>
                        setSelectedModel(
                          createModelSelection(
                            activeSelection.instanceId,
                            activeSelection.model,
                            options,
                          ),
                        )
                      }
                    />
                  ) : null}
                </div>
              ) : (
                <p className="rounded-lg border border-border/70 bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                  {t("No available model")}
                </p>
              )}
              {initial && (
                <p className="text-xs text-muted-foreground">
                  {t(
                    "This model applies to new conversations and mentions. Other conversations keep their selected model.",
                  )}
                </p>
              )}
            </div>
          </section>
          <section className="grid gap-2.5 border-t border-border pt-4">
            <h3 className="text-sm font-semibold">{t("Role and standing instructions")}</h3>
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
                rows={4}
              />
            </label>
          </section>
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
          {t("Cancel")}
        </Button>
        <Button type="submit" disabled={saving || !valid}>
          {t(initial ? "Save" : "Create assistant")}
        </Button>
      </DialogFooter>
    </form>
  );
}

function AssistantMaterialsForm({
  profile,
  canSave,
  onClose,
  onSave,
}: {
  profile: AssistantProfile;
  canSave: boolean;
  onClose: () => void;
  onSave: (changes: { references: string; rules: string }) => Promise<boolean>;
}) {
  const t = useAssistantText();
  const [references, setReferences] = useState(profile.references ?? "");
  const [rules, setRules] = useState(profile.rules ?? "");
  const [saving, setSaving] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSave || saving) return;
    setSaving(true);
    if (await onSave({ references: references.trim(), rules: rules.trim() })) onClose();
    else setSaving(false);
  };
  return (
    <form
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
      onSubmit={(event) => void submit(event)}
    >
      <DialogPanel>
        <div className="grid gap-3">
          <label className="grid gap-1.5 text-sm">
            {t("Reference materials")}
            <Textarea
              value={references}
              onChange={(event) => setReferences(event.target.value)}
              maxLength={4000}
              rows={5}
              readOnly={!canSave}
              placeholder={t("Add background, links, or paths the assistant should refer to.")}
            />
          </label>
          <label className="grid gap-1.5 text-sm">
            {t("Required rules")}
            <Textarea
              value={rules}
              onChange={(event) => setRules(event.target.value)}
              maxLength={4000}
              rows={5}
              readOnly={!canSave}
              placeholder={t("Add boundaries, approval requirements, or delivery standards.")}
            />
          </label>
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
          {t("Cancel")}
        </Button>
        {canSave && (
          <Button type="submit" disabled={saving}>
            {t("Save")}
          </Button>
        )}
      </DialogFooter>
    </form>
  );
}

export function AssistantSettingsDialog({
  assistant,
  mode,
  canSave,
  onClose,
}: {
  assistant: EnvironmentThreadShell;
  mode: "settings" | "materials";
  canSave: boolean;
  onClose: () => void;
}) {
  const t = useAssistantText();
  const state = useEnvironmentThread(assistant.environmentId, assistant.id);
  const update = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const thread = Option.getOrNull(state.data)?.thread;
  const profile = thread?.assistantProfile;
  const failed =
    Option.isSome(state.error) || state.status === "deleted" || (thread !== undefined && !profile);
  const save: (
    changes: NonNullable<Parameters<typeof update>[0]["input"]["assistantSettings"]>,
    title?: string,
  ) => Promise<boolean> = async (assistantSettings, title) => {
    const result = await update({
      environmentId: assistant.environmentId,
      input: {
        threadId: assistant.id,
        assistantSettings,
        ...(title === undefined ? {} : { title }),
      },
    });
    if (result._tag === "Success") return true;
    toastManager.add({
      type: "error",
      title: t("Could not save assistant settings"),
      description: String(squashAtomCommandFailure(result)),
    });
    return false;
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            {t(mode === "settings" ? "Edit settings" : "Materials and rules")}
          </DialogTitle>
        </DialogHeader>
        {thread && profile ? (
          mode === "settings" ? (
            <AssistantProfileForm
              environmentId={assistant.environmentId}
              initial={{ name: thread.title, profile, model: thread.modelSelection }}
              canSave={canSave}
              onClose={onClose}
              onSave={async ({ name, profile: draft, model }) => {
                const saved = await save(
                  {
                    role: draft.role,
                    instructions: draft.instructions,
                    ...(modelSelectionsEqual(model, thread.modelSelection)
                      ? {}
                      : { modelSelection: model }),
                  },
                  name,
                );
                if (saved) onClose();
              }}
            />
          ) : (
            <AssistantMaterialsForm
              profile={profile}
              canSave={canSave}
              onClose={onClose}
              onSave={save}
            />
          )
        ) : (
          <DialogPanel>
            <p className="text-sm text-muted-foreground" role="status">
              {t(failed ? "Could not load assistant settings" : "Loading conversations…")}
            </p>
          </DialogPanel>
        )}
      </DialogPopup>
    </Dialog>
  );
}
