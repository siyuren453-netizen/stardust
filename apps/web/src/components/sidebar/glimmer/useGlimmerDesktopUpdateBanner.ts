import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { msg } from "gt-react";
import { useState } from "react";
import { m } from "~/i18n/messages";
import { useUiText } from "~/i18n/useUiText";
import { isElectron } from "../../../env";
import { ensureLocalApi } from "../../../localApi";
import { useDesktopUpdateState } from "../../../state/desktopUpdate";
import {
  getArm64IntelBuildWarningDescription,
  getDesktopUpdateActionError,
  getDesktopUpdateInstallConfirmationMessage,
  isDesktopUpdateButtonDisabled,
  resolveDesktopUpdateButtonAction,
  shouldShowArm64IntelBuildWarning,
  shouldToastDesktopUpdateActionResult,
} from "../../desktopUpdate.logic";
import { showDesktopUpdateDownloadedToast } from "../../desktopUpdate.toast";
import { stackedThreadToast, toastManager } from "../../ui/toast";

export function useGlimmerDesktopUpdateBanner() {
  const uiText = useUiText();
  const desktopUpdateState = useDesktopUpdateState();
  const [desktopUpdateActionPending, setDesktopUpdateActionPending] = useState(false);

  const desktopUpdateButtonDisabled = isDesktopUpdateButtonDisabled(desktopUpdateState);
  const desktopUpdateButtonAction = desktopUpdateState
    ? resolveDesktopUpdateButtonAction(desktopUpdateState)
    : "none";
  const showArm64IntelBuildWarning =
    isElectron && shouldShowArm64IntelBuildWarning(desktopUpdateState);
  const arm64IntelBuildWarningDescription =
    desktopUpdateState && showArm64IntelBuildWarning
      ? getArm64IntelBuildWarningDescription(desktopUpdateState)
      : null;

  const handleDesktopUpdateButtonClick = async () => {
    const bridge = window.desktopBridge;
    if (!bridge || !desktopUpdateState) return;
    if (
      desktopUpdateButtonDisabled ||
      desktopUpdateButtonAction === "none" ||
      desktopUpdateActionPending
    ) {
      return;
    }
    setDesktopUpdateActionPending(true);
    if (desktopUpdateButtonAction === "download") {
      void bridge
        .downloadUpdate()
        .then((result) => {
          if (result.completed) {
            showDesktopUpdateDownloadedToast(bridge, result.state);
          }
          if (!shouldToastDesktopUpdateActionResult(result)) return;
          const actionError = getDesktopUpdateActionError(result);
          if (!actionError) return;
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: uiText("Could not download update"),
              description: actionError,
            }),
          );
        })
        .catch((error) => {
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: uiText("Could not start update download"),
              description:
                error instanceof Error ? error.message : m(msg("An unexpected error occurred.")),
            }),
          );
        })
        .finally(() => setDesktopUpdateActionPending(false));
      return;
    }
    if (desktopUpdateButtonAction === "install") {
      const confirmResult = await settlePromise(() =>
        ensureLocalApi().dialogs.confirm(
          getDesktopUpdateInstallConfirmationMessage(desktopUpdateState),
        ),
      );
      if (confirmResult._tag === "Failure") {
        const error = squashAtomCommandFailure(confirmResult);
        setDesktopUpdateActionPending(false);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: uiText("Could not confirm update"),
            description:
              error instanceof Error ? error.message : m(msg("Update confirmation failed.")),
          }),
        );
        return;
      }
      if (!confirmResult.value) {
        setDesktopUpdateActionPending(false);
        return;
      }
      void bridge
        .installUpdate()
        .then((result) => {
          if (!shouldToastDesktopUpdateActionResult(result)) return;
          const actionError = getDesktopUpdateActionError(result);
          if (!actionError) return;
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: uiText("Could not install update"),
              description: actionError,
            }),
          );
        })
        .catch((error) => {
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: uiText("Could not install update"),
              description:
                error instanceof Error ? error.message : m(msg("An unexpected error occurred.")),
            }),
          );
        })
        .finally(() => setDesktopUpdateActionPending(false));
    }
  };

  return {
    desktopUpdateButtonDisabled,
    desktopUpdateButtonAction,
    showArm64IntelBuildWarning,
    arm64IntelBuildWarningDescription,
    desktopUpdateActionPending,
    handleDesktopUpdateButtonClick,
  };
}
