import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useWebPushText } from "../../custom/i18n/webPushText";
import {
  sendTestWebPush,
  subscribeWebPush,
  unsubscribeWebPush,
  useWebPushState,
} from "../../custom/webPushClient";
import { isElectron } from "../../env";
import {
  hasDesktopNotifications,
  hasNotificationSound,
  NOTIFICATION_MODE_LABELS,
  unlockNotificationAudio,
} from "../../threadNotifications";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { BarkPushSettings } from "./BarkPushSettings";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

export function NotificationSettings() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const { t } = useWebPushText();
  const mode = useScopedSettings((settings) => settings.notificationMode);
  const updateSettings = useUpdateScopedSettings();
  const webPush = useWebPushState();
  const [permissionMessage, setPermissionMessage] = useState<string | null>(null);
  const [requesting, setRequesting] = useState(false);

  const pushBadge =
    webPush.supportState === "supported"
      ? webPush.subscribed
        ? { variant: "success" as const, label: t("Status enabled") }
        : { variant: "secondary" as const, label: t("Status disabled") }
      : webPush.supportState === "ios-needs-home-screen"
        ? { variant: "warning" as const, label: t("Status add to home screen") }
        : { variant: "secondary" as const, label: t("Status unsupported") };

  const pushDescription =
    webPush.supportState === "ios-needs-home-screen"
      ? t(
          "In iOS Safari, tap Share and Add to Home Screen, then open the app from your home screen to enable push.",
        )
      : webPush.supportState === "insecure"
        ? t("Background push requires opening the app over HTTPS.")
        : webPush.supportState === "unsupported"
          ? t("This browser does not support standard Web Push notifications.")
          : t(
              "Receive task completed, failed, approval, and input alerts even when locked or closed.",
            );

  const pushStatusMessage =
    webPush.feedbackMessage ??
    (webPush.subscribed && webPush.serverSubscriptionCount !== null
      ? t("Connected devices: {count}", { count: webPush.serverSubscriptionCount })
      : null);

  return (
    <>
      <SettingsRow
        {...searchableSetting("thread-notifications")}
        description={
          permissionMessage ??
          gt(
            "System alerts when a thread finishes, fails, or needs input or approval. Applies to this device while Stardust is open.",
          )
        }
        control={
          <Select
            value={mode}
            disabled={requesting}
            onValueChange={async (value) => {
              if (
                value !== "off" &&
                value !== "notifications" &&
                value !== "sound" &&
                value !== "notifications-and-sound"
              )
                return;
              setPermissionMessage(null);
              if (hasNotificationSound(value)) unlockNotificationAudio();
              if (hasDesktopNotifications(value)) {
                if (typeof Notification === "undefined" || !window.isSecureContext) {
                  setPermissionMessage(
                    gt(
                      "Notifications need a supported browser over HTTPS, or the desktop app. Sound only is still available.",
                    ),
                  );
                  return;
                }
                setRequesting(true);
                const permission = await settlePromise(() => Notification.requestPermission());
                setRequesting(false);
                if (permission._tag === "Failure") {
                  setPermissionMessage(
                    gt(
                      "Notifications are unavailable in this browser. Sound only is still available.",
                    ),
                  );
                  return;
                }
                if (permission.value !== "granted") {
                  setPermissionMessage(
                    gt(
                      "Allow notifications in your browser or system settings, then choose this option again. Sound only is still available.",
                    ),
                  );
                  return;
                }
                if (!isElectron && webPush.supportState === "supported") {
                  void subscribeWebPush({ requestPermission: false, silent: true });
                }
              }
              updateSettings({ notificationMode: value });
            }}
          >
            <SelectTrigger
              size="sm"
              className="w-full sm:w-56"
              aria-label={gt("Thread notifications")}
            >
              <SelectValue>{m(NOTIFICATION_MODE_LABELS[mode])}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              {Object.entries(NOTIFICATION_MODE_LABELS).map(([value, label]) => (
                <SelectItem key={value} hideIndicator value={value}>
                  {m(label)}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />

      {!isElectron ? (
        <SettingsRow
          id="mobile-web-push"
          devicePreference
          title={
            <span className="inline-flex flex-wrap items-center gap-2">
              <span>{t("Mobile background push")}</span>
              <Badge size="sm" variant={pushBadge.variant}>
                {pushBadge.label}
              </Badge>
            </span>
          }
          description={pushDescription}
          status={
            pushStatusMessage ? (
              <span
                className={
                  webPush.feedbackTone === "error"
                    ? "text-destructive-foreground"
                    : webPush.feedbackTone === "success"
                      ? "text-success-foreground"
                      : undefined
                }
              >
                {pushStatusMessage}
              </span>
            ) : undefined
          }
          control={
            webPush.supportState === "supported" ? (
              <div className="flex w-full flex-wrap items-center gap-2 @min-[32rem]/settings-row:w-auto @min-[32rem]/settings-row:justify-end">
                {webPush.subscribed ? (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={webPush.busy || webPush.testing}
                      onClick={() => {
                        void sendTestWebPush();
                      }}
                    >
                      {webPush.testing ? t("Sending test...") : t("Send test notification")}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={webPush.busy || webPush.testing}
                      onClick={() => {
                        void unsubscribeWebPush();
                      }}
                    >
                      {webPush.busy ? t("Disabling...") : t("Disable push")}
                    </Button>
                  </>
                ) : (
                  <Button
                    size="sm"
                    variant="default"
                    disabled={webPush.busy || webPush.loading}
                    onClick={() => {
                      void subscribeWebPush({ requestPermission: true });
                    }}
                  >
                    {webPush.busy ? t("Enabling...") : t("Enable push")}
                  </Button>
                )}
              </div>
            ) : null
          }
        />
      ) : null}

      <BarkPushSettings />
    </>
  );
}
