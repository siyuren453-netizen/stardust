import type { BotAvatar, BotHomeSnapshot } from "@t3tools/shared/custom/orca-bot-types";
import { BotMascotPicker, validBotAvatarFile } from "./BotMascotPicker";
import { botHomeClient, useBotAvatarUrl, useBotHomeByThread } from "./botHomeClient";
import { useNavigate } from "@tanstack/react-router";
import { BookOpenIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { PageTopBar } from "../components/shell/PageTopBar";
import { cn } from "../lib/utils";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  type AssistantProfile,
  type EnvironmentId,
  type ModelSelection,
  RuntimeMode,
} from "@t3tools/contracts";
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
import { Switch } from "../components/ui/switch";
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
import { useDeleteBot } from "./botConversations";
import { useAssistantLocale, useAssistantText } from "./i18n/assistantText";

export type AssistantDraft = {
  name: string;
  profile: AssistantProfile;
  model: ModelSelection;
  avatar?: BotAvatar;
  soul?: string;
  photo?: File;
};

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
  botHome,
  pickMascot = false,
  page,
  canSave,
  deleting = false,
  onDelete,
  onClose,
  onSave,
}: {
  environmentId: EnvironmentId;
  initial?: AssistantDraft | undefined;
  canCreateButler?: boolean;
  botHome?: BotHomeSnapshot | null;
  pickMascot?: boolean;
  page?: { assistant: EnvironmentThreadShell; runtimeMode: RuntimeMode } | undefined;
  canSave: boolean;
  deleting?: boolean | undefined;
  onDelete?: (() => void) | undefined;
  onClose: () => void;
  onSave: (draft: AssistantDraft & { runtimeMode?: RuntimeMode }) => Promise<void>;
}) {
  const t = useAssistantText();
  const locale = useAssistantLocale();
  const { entries, providers, settings, defaultModel } = useAssistantModels(
    environmentId,
    initial?.model,
  );
  const [avatar, setAvatar] = useState(initial?.avatar);
  const [soul, setSoul] = useState<string>();
  const [photo, setPhoto] = useState<File>();
  const uploadedUrl = useBotAvatarUrl(environmentId, botHome);
  const [kind, setKind] = useState<AssistantProfile["kind"]>(initial?.profile.kind ?? "assistant");
  const [name, setName] = useState(initial?.name ?? "");
  const [role, setRole] = useState(initial?.profile.role ?? "");
  const [instructions, setInstructions] = useState(initial?.profile.instructions ?? "");
  const [selectedModel, setSelectedModel] = useState<ModelSelection | null>(null);
  const [saving, setSaving] = useState(false);
  const [avatarPreset, setAvatarPreset] = useState(
    initial?.profile.avatarPreset ?? initial?.profile.preset,
  );
  const [workMode, setWorkMode] = useState(page?.runtimeMode ?? settings.defaultRuntimeMode);
  const [references, setReferences] = useState(initial?.profile.references ?? "");
  const [editingReferences, setEditingReferences] = useState(false);
  const [allowDelegation, setAllowDelegation] = useState(
    initial?.profile.allowDelegation !== false,
  );
  const defaults = createAssistantPreset(initial?.profile.preset ?? "development", locale);
  const reset = () => {
    setAvatarPreset(initial?.profile.preset);
    setAvatar(undefined);
    setPhoto(undefined);
    setSoul(undefined);
    setName(initial?.profile.preset ? defaults.name : (initial?.name ?? ""));
    setRole(initial?.profile.preset ? defaults.profile.role : (initial?.profile.role ?? ""));
    setInstructions(initial?.profile.preset ? defaults.profile.instructions : "");
    setSelectedModel(settings.defaultModelSelection ?? defaultModel?.selection ?? null);
    setWorkMode(settings.defaultRuntimeMode);
    setAllowDelegation(true);
  };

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
      ...(avatar === undefined ? {} : { avatar }),
      ...(avatar === "custom" && photo ? { photo } : {}),
      ...(soul === undefined ? {} : { soul }),
      name: name.trim(),
      profile: {
        kind,
        role: role.trim(),
        instructions: instructions.trim(),
        ...(page
          ? {
              avatarPreset: avatarPreset ?? "development",
              allowDelegation,
              references: references.trim(),
            }
          : {}),
      },
      ...(page ? { runtimeMode: workMode } : {}),
      model: activeSelection,
    });
    setSaving(false);
  };
  const avatarPicker =
    pickMascot || botHome ? (
      <BotMascotPicker
        value={avatar ?? botHome?.avatar}
        disabled={!canSave || saving}
        onSelect={(next) => {
          setAvatar(next);
          if (next !== "custom") setPhoto(undefined);
        }}
        customUrl={uploadedUrl}
        selectedFile={photo}
        {...(botHome
          ? {
              onUpload: (image: File) => {
                if (!validBotAvatarFile(image)) {
                  toastManager.add({ type: "error", title: t("Choose an image up to 5 MB") });
                  return;
                }
                setPhoto(image);
                setAvatar("custom");
              },
            }
          : {})}
      />
    ) : null;
  if (page) {
    const materials = [
      ...new Set(
        references
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean),
      ),
    ];
    const selectedPreset = avatarPreset ?? "development";
    const modelEntry = activeEntry ?? entries.find(isProviderInstancePickerReady);
    return (
      <form
        className="flex min-h-0 min-w-0 flex-1 flex-col bg-card"
        onSubmit={(event) => void submit(event)}
      >
        <PageTopBar
          title={
            <span className="flex items-center gap-2">
              <AssistantAvatar
                preset={selectedPreset}
                botAvatar={avatar ?? botHome?.avatar}
                avatarUrl={uploadedUrl}
                size="sm"
              />
              <span className="truncate">
                {page.assistant.title} · {t("Bot settings")}
              </span>
            </span>
          }
          tags={
            <span className="whitespace-nowrap rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
              {t(kind === "butler" ? "Coordinator" : "Specialist")}
            </span>
          }
          actions={
            <>
              {onDelete ? (
                <Button
                  size="xs"
                  variant="destructive-outline"
                  type="button"
                  disabled={!canSave || saving || deleting}
                  onClick={onDelete}
                >
                  <Trash2Icon />
                  {t("Delete assistant")}
                </Button>
              ) : null}
              <Button
                size="xs"
                variant="ghost-muted"
                type="button"
                disabled={!canSave || saving || deleting}
                onClick={reset}
              >
                {t("Reset defaults")}
              </Button>
              <Button size="xs" type="submit" disabled={!valid || saving || deleting}>
                {t("Save changes")}
              </Button>
            </>
          }
        />
        <div className="min-h-0 flex-1 overflow-auto px-4.5 py-4">
          <div className="grid gap-3.5">
            <section className="grid gap-2">
              <h2 className="text-stardust-body font-semibold">{t("Identity and appearance")}</h2>
              <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,max(14rem,48%)),1fr))] items-end gap-3 rounded-lg border border-border px-3.5 py-3">
                <label className="grid min-w-0 gap-1.5 text-xs text-muted-foreground">
                  {t("Assistant name")}
                  <Input
                    size="sm"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    maxLength={80}
                    required
                    readOnly={!canSave}
                  />
                </label>
                {avatarPicker ?? (
                  <fieldset className="min-w-0">
                    <legend className="mb-1.5 text-xs text-muted-foreground">
                      {t("Character appearance")}
                    </legend>
                    <div className="flex flex-wrap gap-1.5">
                      {(
                        [
                          "butler",
                          "development",
                          "intelligence",
                          "design",
                          "writing",
                          "slides",
                        ] as const
                      ).map((shape) => (
                        <button
                          key={shape}
                          type="button"
                          disabled={!canSave}
                          aria-label={createAssistantPreset(shape, locale).name}
                          aria-pressed={selectedPreset === shape}
                          onClick={() => setAvatarPreset(shape)}
                          className={cn(
                            "grid size-8 place-items-center rounded-lg border border-border hover:bg-muted focus-visible:outline-ring",
                            selectedPreset === shape && "border-primary bg-primary/10",
                          )}
                        >
                          <AssistantAvatar preset={shape} size="sm" />
                        </button>
                      ))}
                    </div>
                  </fieldset>
                )}
              </div>
            </section>
            <section className="grid gap-2">
              <div className="flex flex-wrap justify-between gap-x-2">
                <h2 className="text-stardust-body font-semibold">{t("Agent and model")}</h2>
                <p className="text-xs text-muted-foreground">
                  {t("Choose the agent first, then the model and reasoning effort")}
                </p>
              </div>
              <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,max(14rem,48%)),1fr))] gap-2.5 rounded-lg border border-border px-3.5 py-3">
                <div className="grid min-w-0 gap-1.5 text-xs text-muted-foreground">
                  {t("1. Agent and account")}
                  <Select
                    value={activeSelection?.instanceId ?? null}
                    disabled={!canSave}
                    onValueChange={(id) => {
                      const entry = entries.find((item) => item.instanceId === id);
                      const model = entry?.models[0];
                      if (entry && model)
                        setSelectedModel(
                          pickModelSelection(activeSelection, entry.instanceId, model.slug),
                        );
                    }}
                  >
                    <SelectTrigger
                      size="compact"
                      aria-label={t("1. Agent and account")}
                      className="w-full"
                    >
                      <SelectValue>
                        {activeEntry?.displayName ??
                          activeSelection?.instanceId ??
                          t("No available model")}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {entries.filter(isProviderInstancePickerReady).map((entry) => (
                        <SelectItem value={entry.instanceId} key={entry.instanceId}>
                          {entry.displayName}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
                <div className="grid min-w-0 gap-1.5 text-xs text-muted-foreground">
                  {t("2. Model and reasoning effort")}
                  <div className="flex min-w-0 flex-wrap items-center gap-1">
                    <div className="min-w-0 flex-1">
                      <Select
                        value={activeSelection?.model ?? null}
                        disabled={!canSave || !activeEntry}
                        onValueChange={(model) => {
                          if (model && activeSelection)
                            setSelectedModel(
                              pickModelSelection(
                                activeSelection,
                                activeSelection.instanceId,
                                model,
                              ),
                            );
                        }}
                      >
                        <SelectTrigger size="compact" aria-label={t("Model")} className="w-full">
                          <SelectValue>
                            {activeSelection
                              ? (activeEntry?.models.find(
                                  ({ slug }) => slug === activeSelection.model,
                                )?.name ?? formatModelSlugName(activeSelection.model))
                              : t("No available model")}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectPopup>
                          {modelEntry?.models.map((model) => (
                            <SelectItem key={model.slug} value={model.slug}>
                              {model.name}
                            </SelectItem>
                          ))}
                        </SelectPopup>
                      </Select>
                    </div>
                    {activeEntry && activeSelection ? (
                      <TraitsPicker
                        provider={activeEntry.driverKind}
                        instanceId={activeSelection.instanceId}
                        models={activeEntry.models}
                        model={activeSelection.model}
                        modelOptions={activeSelection.options ?? []}
                        disabled={!canSave}
                        allowPromptInjectedEffort={false}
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
                </div>
                <div className="grid min-w-0 gap-1.5 text-xs text-muted-foreground">
                  {t("Default work permissions")}
                  <Select
                    value={workMode}
                    disabled={!canSave}
                    onValueChange={(value) => {
                      if (value) setWorkMode(value);
                    }}
                  >
                    <SelectTrigger
                      size="compact"
                      aria-label={t("Default work permissions")}
                      className="w-full"
                    >
                      <SelectValue>{t(runtimeModeLabels[workMode])}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {RuntimeMode.literals.map((mode) => (
                        <SelectItem key={mode} value={mode}>
                          {t(runtimeModeLabels[mode])}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
                <div className="grid min-w-0 gap-1.5 text-xs text-muted-foreground">
                  <label htmlFor="allow-assistant-delegation">
                    {t("Allow delegation and group discussions")}
                  </label>
                  <div className="flex h-8 items-center justify-between gap-2 rounded-md border border-border px-2.5 text-foreground">
                    {t(allowDelegation ? "Enabled" : "Disabled")}
                    <Switch
                      id="allow-assistant-delegation"
                      size="sm"
                      checked={allowDelegation}
                      disabled={!canSave || saving}
                      onCheckedChange={setAllowDelegation}
                    />
                  </div>
                </div>
              </div>
            </section>
            {botHome && (
              <label className="grid gap-1.5 text-xs">
                {t("SOUL.md")}
                <Textarea
                  value={soul ?? botHome.soul}
                  onChange={(event) => setSoul(event.target.value)}
                  readOnly={!canSave}
                  rows={6}
                />
              </label>
            )}
            <section className="grid gap-2">
              <h2 className="text-stardust-body font-semibold">
                {t("Role and standing instructions")}
              </h2>
              <Input
                aria-label={t("Role")}
                value={role}
                maxLength={100}
                onChange={(event) => setRole(event.target.value)}
                readOnly={!canSave}
                required
                size="sm"
              />
              <Textarea
                aria-label={t("Instructions")}
                value={instructions}
                maxLength={4000}
                onChange={(event) => setInstructions(event.target.value)}
                readOnly={!canSave}
                rows={3}
              />
            </section>
            <section className="grid gap-2">
              <h2 className="text-stardust-body font-semibold">
                {t("Materials and skills")}{" "}
                <span className="font-normal text-muted-foreground">{materials.length}</span>
              </h2>
              <div className="flex flex-wrap items-center gap-1.5">
                {materials.map((entry) => (
                  <span
                    key={entry}
                    className="inline-flex max-w-full items-center gap-1 rounded-md border border-border px-2 py-1 text-xs text-muted-foreground"
                  >
                    <BookOpenIcon className="size-3 shrink-0" />
                    <span className="truncate">{entry}</span>
                  </span>
                ))}
                {canSave ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => setEditingReferences(!editingReferences)}
                  >
                    <PlusIcon />
                    {t("Attach materials or skills")}
                  </Button>
                ) : null}
              </div>
              {editingReferences ? (
                <Textarea
                  autoFocus
                  aria-label={t("Reference materials")}
                  value={references}
                  onChange={(event) => setReferences(event.target.value)}
                  maxLength={4000}
                  rows={3}
                  placeholder={t("Add background, links, or paths the assistant should refer to.")}
                />
              ) : null}
            </section>
          </div>
        </div>
      </form>
    );
  }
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
            {avatarPicker}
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
          {t(page ? "Save" : "Create assistant")}
        </Button>
      </DialogFooter>
    </form>
  );
}

const runtimeModeLabels = {
  "approval-required": "Ask for approval",
  "auto-accept-edits": "Accept edits",
  auto: "Supervised",
  "full-access": "Full access",
} as const;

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

export function AssistantSettingsPage({
  assistant,
  canSave,
}: {
  assistant: EnvironmentThreadShell;
  canSave: boolean;
}) {
  return <AssistantSettingsContent assistant={assistant} mode="settings" canSave={canSave} />;
}

export function AssistantMaterialsDialog({
  assistant,
  canSave,
  onClose,
}: {
  assistant: EnvironmentThreadShell;
  canSave: boolean;
  onClose?: (() => void) | undefined;
}) {
  return (
    <AssistantSettingsContent
      assistant={assistant}
      mode="materials"
      canSave={canSave}
      onClose={onClose}
    />
  );
}

function AssistantSettingsContent({
  assistant,
  mode,
  canSave,
  onClose,
}: {
  assistant: EnvironmentThreadShell;
  mode: "settings" | "materials";
  canSave: boolean;
  onClose?: (() => void) | undefined;
}) {
  const t = useAssistantText();
  const state = useEnvironmentThread(assistant.environmentId, assistant.id);
  const bot = useBotHomeByThread(
    assistant.environmentId,
    mode === "settings" ? assistant.id : null,
  )?.data;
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
  const navigate = useNavigate();
  const { deletingId, deleteBot } = useDeleteBot();
  const setRuntimeMode = useOrchestrationCommand(threadEnvironment.setRuntimeMode, {
    reportFailure: false,
  });
  const close = () => onClose?.();
  const saveProfile = async ({
    name,
    profile: draft,
    model,
    runtimeMode,
    avatar,
    photo,
    soul,
  }: AssistantDraft & { runtimeMode?: RuntimeMode }) => {
    if (!thread) return;
    if (runtimeMode !== undefined && runtimeMode !== thread.runtimeMode) {
      const result = await setRuntimeMode({
        environmentId: assistant.environmentId,
        input: { threadId: assistant.id, runtimeMode },
      });
      if (result._tag !== "Success") {
        toastManager.add({
          type: "error",
          title: t("Could not save assistant settings"),
          description: String(squashAtomCommandFailure(result)),
        });
        return;
      }
    }
    const saved = await save(
      {
        role: draft.role,
        instructions: draft.instructions,
        ...(draft.allowDelegation === undefined ? {} : { allowDelegation: draft.allowDelegation }),
        ...(draft.avatarPreset === undefined ? {} : { avatarPreset: draft.avatarPreset }),
        ...(draft.references === undefined ? {} : { references: draft.references }),
        ...(modelSelectionsEqual(model, thread.modelSelection) ? {} : { modelSelection: model }),
      },
      name,
    );
    if (saved && bot) {
      const client = botHomeClient(assistant.environmentId);
      try {
        if (name !== bot.name || (avatar !== undefined && !photo)) {
          await client.save(bot.id, { name, ...(avatar === undefined || photo ? {} : { avatar }) });
        }
        if (photo) await client.upload(bot.id, photo);
        if (soul !== undefined) await client.soul(bot.id, soul);
      } catch {
        toastManager.add({ type: "error", title: t("Could not save Bot Home") });
        return;
      }
    }
    if (saved)
      void navigate({
        to: "/bots",
        search: { host: assistant.environmentId, assistant: assistant.id },
      });
  };
  if (mode === "settings")
    return thread && profile ? (
      <AssistantProfileForm
        key={assistant.id}
        botHome={bot ?? null}
        environmentId={assistant.environmentId}
        initial={{ name: thread.title, profile, model: thread.modelSelection }}
        page={{ assistant, runtimeMode: thread.runtimeMode }}
        canSave={canSave}
        deleting={deletingId === assistant.id}
        onDelete={() =>
          void deleteBot(assistant, {
            botHomeId: bot?.id,
            onDeleted: () =>
              void navigate({
                to: "/bots",
                search: { host: assistant.environmentId },
              }),
          })
        }
        onClose={close}
        onSave={saveProfile}
      />
    ) : (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-card">
        <PageTopBar title={t("Bot settings")} />
        <p className="m-auto p-4 text-sm text-muted-foreground" role="status">
          {t(failed ? "Could not load assistant settings" : "Loading conversations…")}
        </p>
      </div>
    );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{t("Materials and rules")}</DialogTitle>
        </DialogHeader>
        {profile ? (
          <AssistantMaterialsForm
            profile={profile}
            canSave={canSave}
            onClose={close}
            onSave={save}
          />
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
