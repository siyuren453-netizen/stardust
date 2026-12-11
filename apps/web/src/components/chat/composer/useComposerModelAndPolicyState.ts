import {
  resolveProviderSkillsForCwd,
  resolveProviderSlashCommandsForCwd,
} from "@t3tools/client-runtime/providerSkills";
import {
  clampManagedRuntimeMode,
  type EnvironmentId,
  type ModelSelection,
  type ProjectId,
  type ProviderDriverKind,
  type ProviderInstanceId,
  type RuntimeMode,
  type ServerProvider,
} from "@t3tools/contracts";
import type { UnifiedSettings } from "@t3tools/contracts/settings";
import { createModelSelection, normalizeModelSlug } from "@t3tools/shared/model";
import { useGT } from "gt-react";
import { m } from "~/i18n/messages";
import type { ComposerThreadTarget } from "../../../composerDraftStore";
import { threadHasStarted } from "../../../lib/chatThreadActions";
import { type AppModelOption, getAppModelOptionsForInstance } from "../../../modelSelection";
import { useManagedPolicy } from "../../../state/managedPolicy";
import {
  runtimeModeLimitsTarget,
  useProviderRuntimeModeLimits,
} from "../../../state/runtimeModeLimits";
import type { Thread } from "../../../types";
import { getAntigravitySendBlockReason } from "../../ChatView.logic";
import { getComposerPromptInjectionState } from "../composerProviderState";
import { hasProviderSetup } from "../ProviderStatusBanner";
import {
  draftRuntimeModeLimitsInstance,
  draftSupportedRuntimeModes,
  resolveCompatibleRuntimeMode,
  resolveRuntimeModeOptions,
  runtimeModeDenial,
} from "../runtimeModeConfig";
import { buildKnownSlashCommandNames } from "../slashCommandCjk";
import { useComposerProviderModel } from "../useComposerProviderModel";
import { useProviderWorkspaceSnapshotRefresh } from "../useProviderWorkspaceSnapshotRefresh";
import { NO_PROVIDER_SKILLS, NO_PROVIDER_SLASH_COMMANDS } from "./composerHelpers";

export function useComposerModelAndPolicyState(input: {
  readonly environmentId: EnvironmentId;
  readonly gitCwd: string | null;
  readonly prompt: string;
  readonly composerDraftTarget: ComposerThreadTarget;
  readonly activeThread: Thread | undefined;
  readonly activeProjectId: ProjectId | null;
  readonly activeThreadModelSelection: ModelSelection | null | undefined;
  readonly activeProjectDefaultModelSelection: ModelSelection | null | undefined;
  readonly multipleModelSelections: ReadonlyArray<ModelSelection> | null;
  readonly lockedProvider: ProviderDriverKind | null;
  readonly providerStatuses: ServerProvider[];
  readonly providerCatalogKnown: boolean;
  readonly settings: UnifiedSettings;
  readonly runtimeMode: RuntimeMode;
  readonly externalSendDisabledReason: string | null;
  readonly attachmentBlockReason: string | null;
  readonly hasActivePendingProgress: boolean;
}) {
  const gt = useGT();
  const providerModel = useComposerProviderModel({
    providerStatuses: input.providerStatuses,
    settings: input.settings,
    activeProjectId: input.activeProjectId,
    threadRef: input.composerDraftTarget,
    threadModelSelection: input.activeThreadModelSelection,
    projectModelSelection: input.activeProjectDefaultModelSelection,
    promptInjectionState: getComposerPromptInjectionState(input.prompt),
    threadStarted: threadHasStarted(input.activeThread),
    candidateInstanceIds: [
      input.activeThread?.runtime?.providerInstanceId,
      input.activeThreadModelSelection?.instanceId,
      input.activeProjectDefaultModelSelection?.instanceId,
    ],
    lockedProvider: input.lockedProvider,
    lockedInstanceId:
      input.activeThread?.runtime?.providerInstanceId ??
      input.activeThreadModelSelection?.instanceId,
  });

  const {
    providerInstanceEntries,
    selectedProviderEntry,
    lockedContinuationGroupKey,
    unavailableProviderInstanceId,
    selectedInstanceId,
    selectedProvider,
    selectedProviderModels,
    composerModelOptions,
    selectedModel,
    composerProviderState,
  } = providerModel;

  const noProviderAvailable =
    selectedProviderEntry === undefined && input.multipleModelSelections === null;
  const providerCatalogPending = noProviderAvailable && !input.providerCatalogKnown;
  const showProviderUnavailable = noProviderAvailable && !providerCatalogPending;
  const providerSetupInstanceId = noProviderAvailable
    ? (unavailableProviderInstanceId ??
      (input.lockedProvider === null
        ? providerInstanceEntries.find((entry) => hasProviderSetup(entry.snapshot))?.instanceId
        : undefined))
    : undefined;

  // Called before mode derivation so React Compiler caches mode options across keystrokes.
  const managedPolicy = useManagedPolicy(input.environmentId);
  const runtimeModeLimitsFor = runtimeModeLimitsTarget(
    input.environmentId,
    draftRuntimeModeLimitsInstance(
      selectedProviderEntry?.instanceId,
      input.multipleModelSelections,
    ),
    input.gitCwd,
  );
  const runtimeModeLimits = useProviderRuntimeModeLimits(runtimeModeLimitsFor);
  const { modes: compatibleRuntimeModes, mode: compatibleRuntimeMode } =
    resolveCompatibleRuntimeMode(
      input.runtimeMode,
      draftSupportedRuntimeModes(
        selectedProviderEntry?.snapshot.supportedRuntimeModes,
        input.multipleModelSelections,
        input.providerStatuses,
      ),
    );
  const compatibleRuntimeModeOptions = resolveRuntimeModeOptions(
    compatibleRuntimeModes,
    managedPolicy,
    m,
    runtimeModeLimits,
  );
  const runtimeModeCeilingDenial = runtimeModeDenial(managedPolicy, compatibleRuntimeMode, m);
  const runtimeModeCeilingFallback =
    runtimeModeCeilingDenial === undefined
      ? undefined
      : clampManagedRuntimeMode(managedPolicy, compatibleRuntimeMode, compatibleRuntimeModes);

  const providerSendBlockReason = getAntigravitySendBlockReason(
    selectedProviderEntry?.snapshot,
    selectedModel,
    m,
  );
  const sendDisabledReason =
    input.externalSendDisabledReason ??
    (input.multipleModelSelections?.length === 0 ? gt("Select at least one model.") : null) ??
    (input.hasActivePendingProgress
      ? input.attachmentBlockReason
      : (input.attachmentBlockReason ??
        runtimeModeCeilingDenial ??
        (input.multipleModelSelections === null ? providerSendBlockReason : null)));
  const isSendDisabled = sendDisabledReason !== null;
  const selectedProviderStatus = selectedProviderEntry?.snapshot ?? null;
  const selectedProviderSkills = selectedProviderStatus
    ? resolveProviderSkillsForCwd(selectedProviderStatus, input.gitCwd)
    : NO_PROVIDER_SKILLS;
  const selectedProviderSlashCommands = selectedProviderStatus
    ? resolveProviderSlashCommandsForCwd(selectedProviderStatus, input.gitCwd)
    : NO_PROVIDER_SLASH_COMMANDS;
  const knownSlashCommandNames = buildKnownSlashCommandNames(
    selectedProviderSlashCommands,
    selectedProviderSkills,
  );
  const { refresh: refreshWorkspaceSnapshotOnTyping, scanning: workspaceSkillsScanning } =
    useProviderWorkspaceSnapshotRefresh({
      environmentId: input.environmentId,
      gitCwd: input.gitCwd,
      instanceId: selectedProviderEntry?.instanceId,
    });

  const selectedPromptEffort = composerProviderState.promptEffort;
  const selectedModelOptionsForDispatch = composerProviderState.modelOptionsForDispatch;
  const selectedModelSelection: ModelSelection = createModelSelection(
    selectedInstanceId,
    selectedModel,
    selectedModelOptionsForDispatch,
  );
  const modelOptionsByInstance = new Map<ProviderInstanceId, ReadonlyArray<AppModelOption>>();
  for (const entry of providerInstanceEntries) {
    modelOptionsByInstance.set(
      entry.instanceId,
      getAppModelOptionsForInstance(
        input.settings,
        entry,
        entry.instanceId === selectedInstanceId ? selectedModel : null,
      ),
    );
  }
  const selectedModelForPickerWithCustomFallback = (() => {
    const currentOptions = modelOptionsByInstance.get(selectedInstanceId) ?? [];
    return currentOptions.some((option) => option.slug === selectedModel)
      ? selectedModel
      : (normalizeModelSlug(selectedModel, selectedProvider) ?? selectedModel);
  })();

  return {
    providerInstanceEntries,
    lockedContinuationGroupKey,
    selectedInstanceId,
    selectedProvider,
    selectedProviderModels,
    composerModelOptions,
    selectedModel,
    composerProviderState,
    noProviderAvailable,
    providerCatalogPending,
    showProviderUnavailable,
    providerSetupInstanceId,
    runtimeModeLimitsFor,
    compatibleRuntimeMode,
    compatibleRuntimeModeOptions,
    runtimeModeCeilingDenial,
    runtimeModeCeilingFallback,
    providerSendBlockReason,
    sendDisabledReason,
    isSendDisabled,
    selectedProviderSkills,
    selectedProviderSlashCommands,
    knownSlashCommandNames,
    refreshWorkspaceSnapshotOnTyping,
    workspaceSkillsScanning,
    selectedPromptEffort,
    selectedModelSelection,
    modelOptionsByInstance,
    selectedModelForPickerWithCustomFallback,
  };
}
