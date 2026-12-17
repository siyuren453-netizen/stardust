import { NOTIFICATION_EVENT_LABELS } from "@t3tools/client-runtime/contract-labels";
import type { NotificationEvents } from "@t3tools/contracts/settings";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import {
  refreshBarkPushConfig,
  saveBarkPushConfig,
  sendTestBarkPush,
  useBarkPushConfigState,
} from "../../custom/barkPushClient";
import { useBarkPushText } from "../../custom/i18n/barkPushText";
import { useWebPushText } from "../../custom/i18n/webPushText";
import { refreshWebPushState, useWebPushState } from "../../custom/webPushClient";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
import { useOptionalSettingsScope } from "./SettingsScopeContext";
import { SettingsRow } from "./settingsLayout";

type FeedbackTone = "neutral" | "success" | "error";

export function BarkPushSettings() {
  const gt = useGT();
  const m = useMessages();
  const { t } = useBarkPushText();
  const { t: tWebPush } = useWebPushText();
  const scope = useOptionalSettingsScope();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const activeEnvironmentId = scope?.environment?.environmentId ?? primaryEnvironmentId;
  const envKey = activeEnvironmentId ?? "__default__";

  const store = useBarkPushConfigState(activeEnvironmentId);
  const webPush = useWebPushState(activeEnvironmentId);
  const [draftState, setDraftState] = useState<{
    readonly envKey: string;
    readonly enabled: boolean | null;
    readonly notificationEvents?: NotificationEvents | undefined;
    readonly serverUrl: string | null;
  } | null>(null);
  const [revealedEnvKey, setRevealedEnvKey] = useState<string | null>(null);
  const revealed = revealedEnvKey === envKey;
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [retryingBarkEnvKey, setRetryingBarkEnvKey] = useState<string | null>(null);
  const [retryingWebPushEnvKey, setRetryingWebPushEnvKey] = useState<string | null>(null);
  const [feedbackState, setFeedbackState] = useState<{
    readonly envKey: string;
    readonly message: string;
    readonly tone: FeedbackTone;
  } | null>(null);

  const draftEvents = draftState?.envKey === envKey ? draftState.notificationEvents : undefined;
  const events = draftEvents ?? store.config.notificationEvents;
  const draftEnabled = draftState?.envKey === envKey ? draftState.enabled : null;
  const draftServerUrl = draftState?.envKey === envKey ? draftState.serverUrl : null;
  const feedback = feedbackState?.envKey === envKey ? feedbackState : null;
  const retryingBark = retryingBarkEnvKey === envKey;
  const retryingWebPush = retryingWebPushEnvKey === envKey;

  const enabled = draftEnabled ?? store.config.enabled;
  const serverUrl = draftServerUrl ?? store.config.serverUrl;
  const hasUnsavedChanges =
    draftEvents !== undefined ||
    enabled !== store.config.enabled ||
    serverUrl.trim() !== store.config.serverUrl.trim();
  const busy = store.loading || saving || testing || retryingBark;

  const handleSave = async (): Promise<boolean> => {
    const targetEnvKey = envKey;
    if (enabled && serverUrl.trim().length === 0) {
      setFeedbackState({
        envKey: targetEnvKey,
        message: t("Enter your Bark push URL before enabling push."),
        tone: "error",
      });
      return false;
    }

    setSaving(true);
    setFeedbackState(null);
    const result = await saveBarkPushConfig(
      {
        enabled,
        serverUrl: serverUrl.trim(),
        ...(draftEvents ? { notificationEvents: draftEvents } : {}),
      },
      activeEnvironmentId,
    );
    setSaving(false);

    if (!result.ok) {
      setFeedbackState({ envKey: targetEnvKey, message: result.message, tone: "error" });
      return false;
    }

    setDraftState((current) => (current?.envKey === targetEnvKey ? null : current));
    setFeedbackState({
      envKey: targetEnvKey,
      message: result.config.enabled
        ? t("Bark push settings saved and enabled.")
        : t("Bark push settings saved."),
      tone: "success",
    });
    return true;
  };

  const handleTest = async () => {
    const targetEnvKey = envKey;
    if (!enabled) {
      setFeedbackState({
        envKey: targetEnvKey,
        message: t("Enable and save Bark push before sending a test notification."),
        tone: "error",
      });
      return;
    }

    if (hasUnsavedChanges) {
      const saved = await handleSave();
      if (!saved) {
        return;
      }
    }

    setTesting(true);
    setFeedbackState(null);
    const result = await sendTestBarkPush(activeEnvironmentId);
    setTesting(false);
    setFeedbackState({
      envKey: targetEnvKey,
      message: result.message,
      tone: result.ok ? "success" : "error",
    });
  };

  const handleRetryBark = async () => {
    const targetEnvKey = envKey;
    setRetryingBarkEnvKey(targetEnvKey);
    setFeedbackState(null);
    await refreshBarkPushConfig(activeEnvironmentId);
    setRetryingBarkEnvKey((current) => (current === targetEnvKey ? null : current));
  };

  const handleRetryWebPush = async () => {
    const targetEnvKey = envKey;
    setRetryingWebPushEnvKey(targetEnvKey);
    await refreshWebPushState(activeEnvironmentId);
    setRetryingWebPushEnvKey((current) => (current === targetEnvKey ? null : current));
  };

  const showBarkRetry = store.loadError !== null || retryingBark;
  const showWebPushRetry =
    webPush.supportState === "supported" && (webPush.loadError !== null || retryingWebPush);

  const statusText =
    feedback?.message ??
    (retryingBark
      ? gt("Retrying…")
      : hasUnsavedChanges && !store.loading
        ? t("Unsaved changes. Click Save to apply.")
        : store.loadError);
  const statusTone: FeedbackTone =
    feedback?.tone ??
    (retryingBark ? "neutral" : store.loadError && !hasUnsavedChanges ? "error" : "neutral");

  return (
    <>
      {showWebPushRetry ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs sm:px-4"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="font-medium text-foreground">
              {tWebPush("Mobile background push")}
            </span>
            <span
              className={
                webPush.loadError !== null ? "text-destructive-foreground" : "text-muted-foreground"
              }
            >
              {webPush.loadError ?? gt("Retrying…")}
            </span>
          </div>
          <Button
            size="xs"
            variant="outline"
            disabled={webPush.loading || webPush.busy || retryingWebPush}
            onClick={() => {
              void handleRetryWebPush();
            }}
          >
            {retryingWebPush || webPush.loading ? gt("Retrying…") : gt("Retry")}
          </Button>
        </div>
      ) : null}

      <SettingsRow
        id="bark-push"
        title={
          <span className="inline-flex flex-wrap items-center gap-2">
            <span>{t("Bark lock-screen push")}</span>
            <Badge size="sm" variant={store.config.enabled ? "success" : "secondary"}>
              {store.config.enabled ? t("Status enabled") : t("Status disabled")}
            </Badge>
          </span>
        }
        description={t(
          "Send task completed, failed, approval, and reply-needed alerts to your phone lock screen via Bark. Tap a notification to open Glimmer.",
        )}
        status={
          statusText || showBarkRetry ? (
            <div className="flex flex-wrap items-center gap-2">
              {statusText ? (
                <span
                  className={
                    statusTone === "error"
                      ? "text-destructive-foreground"
                      : statusTone === "success"
                        ? "text-success-foreground"
                        : undefined
                  }
                >
                  {statusText}
                </span>
              ) : null}
              {showBarkRetry ? (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    void handleRetryBark();
                  }}
                >
                  {retryingBark || store.loading ? gt("Retrying…") : gt("Retry")}
                </Button>
              ) : null}
            </div>
          ) : undefined
        }
        control={
          <Switch
            checked={enabled}
            disabled={busy}
            aria-label={t("Enable Bark lock-screen push")}
            onCheckedChange={(checked) => {
              setDraftState({
                envKey,
                enabled: Boolean(checked),
                notificationEvents: draftEvents,
                serverUrl: draftServerUrl,
              });
              setFeedbackState(null);
            }}
          />
        }
      >
        <div className="mt-3 flex flex-col gap-2 pb-2">
          {events &&
            NOTIFICATION_EVENT_LABELS.map(([event, label]) => (
              <label key={event} className="flex items-center justify-between gap-2 text-sm">
                {m(label)}
                <Switch
                  aria-label={gt("Bark · {event}", { event: m(label) })}
                  checked={events[event]}
                  disabled={busy}
                  onCheckedChange={(checked) => {
                    setDraftState({
                      envKey,
                      enabled: draftEnabled,
                      serverUrl: draftServerUrl,
                      notificationEvents: { ...events, [event]: checked },
                    });
                    setFeedbackState(null);
                  }}
                />
              </label>
            ))}
          <Input
            size="sm"
            font="mono"
            type={revealed ? "text" : "password"}
            inputMode="url"
            spellCheck={false}
            autoComplete="off"
            disabled={busy}
            aria-label={t("Bark push URL")}
            placeholder={t("Bark URL placeholder")}
            value={serverUrl}
            onChange={(event) => {
              setDraftState({
                envKey,
                enabled: draftEnabled,
                serverUrl: event.currentTarget.value,
                notificationEvents: draftEvents,
              });
              setFeedbackState(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !busy) {
                event.preventDefault();
                void handleSave();
              }
            }}
            className="w-full"
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setRevealedEnvKey(revealed ? null : envKey)}
            >
              {revealed ? t("Hide Bark push URL") : t("Show Bark push URL")}
            </Button>
            <Button
              size="sm"
              variant={hasUnsavedChanges ? "default" : "outline"}
              disabled={busy}
              onClick={() => {
                void handleSave();
              }}
            >
              {saving ? t("Saving...") : t("Save")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => {
                void handleTest();
              }}
            >
              {testing ? t("Sending...") : t("Send test notification")}
            </Button>
          </div>
        </div>
      </SettingsRow>
    </>
  );
}
