import type {
  ModelCapabilities,
  ModelSelection,
  ProviderInstanceId,
  ProviderOptionDescriptor,
  ProviderOptionSelection,
  ServerProviderModel,
} from "@t3tools/contracts";
import {
  buildProviderOptionSelectionsFromDescriptors,
  getProviderOptionCurrentLabel,
  keepExplicitTraitOptions,
  getProviderOptionDescriptors,
  withImplicitFastModeDefault,
} from "@t3tools/shared/model";
import {
  getDescriptorStringValue,
  getPromptControlledTraits,
  getTraitSelectChange,
  isReasoningSelect,
  selectableProviderOptionChoices,
} from "@t3tools/client-runtime/model-traits";
import { formatModelSelectionEffort } from "@t3tools/client-runtime/state/thread-execution";

export function modelEffortMenu(input: {
  readonly descriptors: ReadonlyArray<ProviderOptionDescriptor>;
  readonly selection: ModelSelection;
  readonly reportedSelection?: ModelSelection | null | undefined;
  readonly prompt: string;
}) {
  const { descriptors, selection, reportedSelection, prompt } = input;
  const candidates = descriptors.filter(isReasoningSelect);
  const descriptor =
    candidates.find((candidate) => candidate.role === "reasoning") ?? candidates[0];
  if (!descriptor || selectableProviderOptionChoices(descriptor).length === 0) {
    const saved = formatModelSelectionEffort(selection, [], reportedSelection);
    return saved
      ? {
          descriptor: null,
          choices: [],
          currentValue: saved,
          currentLabel: saved,
          locked: false,
          change: () => null,
        }
      : null;
  }
  const choices = selectableProviderOptionChoices(descriptor);
  const traits = getPromptControlledTraits(descriptors, prompt);
  const promptControlled =
    traits.ultrathinkPromptControlled && descriptor.id === traits.primarySelectDescriptor?.id;
  if (choices.length === 1 && !promptControlled) {
    const only = choices[0]!;
    return {
      descriptor,
      choices: [],
      currentValue: only.id,
      currentLabel: only.label,
      locked: false,
      change: () => null,
    };
  }
  const currentValue = promptControlled
    ? "ultrathink"
    : getDescriptorStringValue(descriptor, selection, reportedSelection);
  return {
    descriptor,
    choices,
    currentValue,
    currentLabel: promptControlled
      ? (descriptor.options.find((choice) => choice.id === currentValue)?.label ?? currentValue)
      : getProviderOptionCurrentLabel(descriptor, selection, reportedSelection),
    locked: promptControlled && traits.ultrathinkInBodyText,
    change(value: string) {
      if (!choices.some((choice) => choice.id === value)) return null;
      const change = getTraitSelectChange({ ...traits, descriptors }, descriptor, prompt, value);
      return change
        ? {
            ...change,
            modelOptions: keepExplicitTraitOptions(
              descriptors,
              selection.options,
              change.modelOptions,
              descriptor.id,
            ),
          }
        : null;
    },
  };
}

export function resolveProviderOptionDescriptors(input: {
  readonly capabilities: ModelCapabilities | null | undefined;
  readonly selections: ReadonlyArray<ProviderOptionSelection> | null | undefined;
}): ReadonlyArray<ProviderOptionDescriptor> {
  if (!input.capabilities) {
    return [];
  }
  return getProviderOptionDescriptors({
    caps: input.capabilities,
    selections: withImplicitFastModeDefault(input.capabilities, input.selections),
  });
}

/** Spells out the Fast off the picker shows, or a provider such as Cursor applies its own default. */
export function withImplicitFastModeSelection(
  selection: ModelSelection,
  providers: ReadonlyArray<{
    readonly instanceId: ProviderInstanceId;
    readonly models: ReadonlyArray<Pick<ServerProviderModel, "slug" | "capabilities">>;
  }>,
): ModelSelection {
  const capabilities = providers
    .find((provider) => provider.instanceId === selection.instanceId)
    ?.models.find((model) => model.slug === selection.model)?.capabilities;
  const options = capabilities
    ? withImplicitFastModeDefault(capabilities, selection.options)
    : selection.options;
  return options === selection.options ? selection : { ...selection, options };
}

export function applyProviderOptionSelection(
  descriptors: ReadonlyArray<ProviderOptionDescriptor>,
  change: ProviderOptionSelection,
): ReadonlyArray<ProviderOptionSelection> | null {
  const descriptor = descriptors.find((candidate) => candidate.id === change.id);
  if (!descriptor) {
    return null;
  }
  if (
    (descriptor.type === "boolean" && typeof change.value !== "boolean") ||
    (descriptor.type === "select" &&
      (typeof change.value !== "string" ||
        !descriptor.options.some((option) => option.id === change.value)))
  ) {
    return null;
  }

  const nextDescriptors = descriptors.map((candidate) =>
    candidate.id === descriptor.id
      ? {
          ...candidate,
          currentValue: change.value,
        }
      : candidate,
  ) as ReadonlyArray<ProviderOptionDescriptor>;

  return buildProviderOptionSelectionsFromDescriptors(nextDescriptors) ?? [];
}
