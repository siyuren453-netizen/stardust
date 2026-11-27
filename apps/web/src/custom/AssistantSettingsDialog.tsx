import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  DEFAULT_SERVER_SETTINGS,
  type AssistantProfile,
  type EnvironmentId,
  type ModelSelection,
} from "@t3tools/contracts";
import { formatModelSlugName } from "@t3tools/shared/model";
import * as Option from "effect/Option";
import { useState, type FormEvent } from "react";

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
import { Textarea } from "../components/ui/textarea";
import { toastManager } from "../components/ui/toast";
import { isProviderInstancePickerReady, providerInstanceEntriesFor } from "../providerInstances";
import { useEnvironmentProviders } from "../state/environments";
import { environmentServerConfigsAtom } from "../state/server";
import { threadEnvironment, useEnvironmentThread } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { createAssistantPreset } from "./assistantHub.logic";
import { useAssistantLocale, useAssistantText } from "./i18n/assistantText";

type AssistantDraft = { name: string; profile: AssistantProfile; model: ModelSelection };

const modelKey = ({ instanceId, model }: ModelSelection) => JSON.stringify([instanceId, model]);

export function useAssistantModels(environmentId: EnvironmentId | null, current?: ModelSelection) {
  const configs = useAtomValue(environmentServerConfigsAtom);
  const allProviders = useEnvironmentProviders();
  const settings =
    (environmentId === null ? undefined : configs.get(environmentId)?.settings) ??
    DEFAULT_SERVER_SETTINGS;
  const providers = environmentId === null ? [] : (allProviders.get(environmentId) ?? []);
  const models = providerInstanceEntriesFor(providers, settings, null)
    .filter(isProviderInstancePickerReady)
    .flatMap((entry) =>
      entry.models.map((model) => {
        const selection = { instanceId: entry.instanceId, model: model.slug };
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
  const { models, defaultModel } = useAssistantModels(environmentId, initial?.model);
  const [kind, setKind] = useState<AssistantProfile["kind"]>(initial?.profile.kind ?? "assistant");
  const [name, setName] = useState(initial?.name ?? "");
  const [role, setRole] = useState(initial?.profile.role ?? "");
  const [instructions, setInstructions] = useState(initial?.profile.instructions ?? "");
  const [selectedModelKey, setSelectedModelKey] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const model =
    selectedModelKey === null || selectedModelKey === defaultModel?.key
      ? defaultModel
      : models.find((item) => item.key === selectedModelKey);
  const valid = canSave && model !== undefined && !!name.trim() && !!role.trim();
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!valid || saving || !model) return;
    setSaving(true);
    await onSave({
      name: name.trim(),
      profile: { kind, role: role.trim(), instructions: instructions.trim() },
      model: model.selection,
    });
    setSaving(false);
  };
  return (
    <form className="mt-4 grid gap-3" onSubmit={(event) => void submit(event)}>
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
      <div className="grid gap-1.5 text-sm">
        <span>{t(initial ? "Default model" : "Model")}</span>
        <Select
          value={model?.key ?? null}
          onValueChange={setSelectedModelKey}
          items={models.map((item) => ({ value: item.key, label: item.label }))}
        >
          <SelectTrigger aria-label={t(initial ? "Default model" : "Model")}>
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
        {initial && (
          <p className="text-xs text-muted-foreground">
            {t(
              "This model applies to new conversations and mentions. Other conversations keep their selected model.",
            )}
          </p>
        )}
      </div>
      <div className="mt-2 flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
          {t("Cancel")}
        </Button>
        <Button type="submit" disabled={saving || !valid}>
          {t(initial ? "Save" : "Create assistant")}
        </Button>
      </div>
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
    <form className="mt-4 grid gap-3" onSubmit={(event) => void submit(event)}>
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
      <div className="mt-2 flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
          {t("Cancel")}
        </Button>
        {canSave && (
          <Button type="submit" disabled={saving}>
            {t("Save")}
          </Button>
        )}
      </div>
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
        <DialogTitle>
          {t(mode === "settings" ? "Edit settings" : "Materials and rules")}
        </DialogTitle>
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
                    ...(model === thread.modelSelection ? {} : { modelSelection: model }),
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
          <p className="mt-4 text-sm text-muted-foreground" role="status">
            {t(failed ? "Could not load assistant settings" : "Loading conversations…")}
          </p>
        )}
      </DialogPopup>
    </Dialog>
  );
}
