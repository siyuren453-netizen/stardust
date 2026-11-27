import type { ProviderDriverKind } from "@t3tools/contracts";
import { msg, useMessages } from "gt-react";

import { useCustomApiText } from "../../custom/i18n/customApiText";
import { WizardSteps } from "../ui/wizard";
import {
  ADD_PROVIDER_WIZARD_STEPS,
  resolveWizardNavigation,
  type WizardNavigation,
} from "./AddProviderInstanceDialog.logic";
import { isCustomApiDriver } from "./providerDriverMeta";

const CONFIG_WIZARD_STEP = msg("Config", { $context: "wizard step" });

interface AddProviderInstanceWizardStepsProps {
  readonly currentStep: number;
  readonly summaries: readonly (string | null)[];
  readonly instanceIdError: string | null;
  readonly steps?: readonly string[];
  readonly driverKind?: ProviderDriverKind;
  readonly identityStep?: number;
  readonly prerequisite?: {
    readonly step: number;
    readonly error: string | null;
  };
  readonly onNavigation: (navigation: WizardNavigation) => void;
  readonly disabled?: boolean;
}

export function AddProviderInstanceWizardSteps({
  currentStep,
  summaries,
  instanceIdError,
  steps = ADD_PROVIDER_WIZARD_STEPS,
  driverKind,
  identityStep,
  prerequisite,
  onNavigation,
  disabled = false,
}: AddProviderInstanceWizardStepsProps) {
  const m = useMessages();
  const customApiT = useCustomApiText();
  const resolvedSteps = steps.map((step) =>
    isCustomApiDriver(driverKind) && step === CONFIG_WIZARD_STEP
      ? customApiT("Custom API")
      : m(step),
  );
  return (
    <WizardSteps
      steps={resolvedSteps}
      currentStep={currentStep}
      summaries={summaries}
      isStepDisabled={() => disabled}
      onStepChange={(requestedStep) =>
        onNavigation(
          resolveWizardNavigation(currentStep, requestedStep, steps.length, {
            instanceIdError,
            ...(identityStep === undefined ? {} : { identityStep }),
            ...(prerequisite === undefined ? {} : { prerequisite }),
          }),
        )
      }
    />
  );
}
