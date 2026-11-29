import { useState } from "react";

import {
  saveBarkPushConfig,
  sendTestBarkPush,
  useBarkPushConfigState,
} from "../../custom/barkPushClient";
import { useBarkPushText } from "../../custom/i18n/barkPushText";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
import { SettingsRow } from "./settingsLayout";

type FeedbackTone = "neutral" | "success" | "error";

export function BarkPushSettings() {
  const { t } = useBarkPushText();
  const store = useBarkPushConfigState();
  const [draftEnabled, setDraftEnabled] = useState<boolean | null>(null);
  const [draftServerUrl, setDraftServerUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState<{
    readonly message: string;
    readonly tone: FeedbackTone;
  } | null>(null);

  const enabled = draftEnabled ?? store.config.enabled;
  const serverUrl = draftServerUrl ?? store.config.serverUrl;
  const hasUnsavedChanges =
    enabled !== store.config.enabled || serverUrl.trim() !== store.config.serverUrl.trim();
  const busy = store.loading || saving || testing;

  const handleSave = async (): Promise<boolean> => {
    if (enabled && serverUrl.trim().length === 0) {
      setFeedback({
        message: t("Enter your Bark push URL before enabling push."),
        tone: "error",
      });
      return false;
    }

    setSaving(true);
    setFeedback(null);
    const result = await saveBarkPushConfig({ enabled, serverUrl: serverUrl.trim() });
    setSaving(false);

    if (!result.ok) {
      setFeedback({ message: result.message, tone: "error" });
      return false;
    }

    setDraftEnabled(null);
    setDraftServerUrl(null);
    setFeedback({
      message: result.config.enabled
        ? t("Bark push settings saved and enabled.")
        : t("Bark push settings saved."),
      tone: "success",
    });
    return true;
  };

  const handleTest = async () => {
    if (!enabled) {
      setFeedback({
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
    setFeedback(null);
    const result = await sendTestBarkPush();
    setTesting(false);
    setFeedback({
      message: result.message,
      tone: result.ok ? "success" : "error",
    });
  };

  const statusText =
    feedback?.message ??
    (hasUnsavedChanges && !store.loading
      ? t("Unsaved changes. Click Save to apply.")
      : store.loadError);
  const statusTone: FeedbackTone =
    feedback?.tone ?? (store.loadError && !hasUnsavedChanges ? "error" : "neutral");

  return (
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
        statusText ? (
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
        ) : undefined
      }
      control={
        <Switch
          checked={enabled}
          disabled={busy}
          aria-label={t("Enable Bark lock-screen push")}
          onCheckedChange={(checked) => {
            setDraftEnabled(Boolean(checked));
            setFeedback(null);
          }}
        />
      }
    >
      <div className="mt-3 flex flex-col gap-2 pb-2 sm:flex-row sm:items-center">
        <Input
          size="sm"
          font="mono"
          type="url"
          autoComplete="off"
          disabled={busy}
          aria-label={t("Bark push URL")}
          placeholder={t("Bark URL placeholder")}
          value={serverUrl}
          onChange={(event) => {
            setDraftServerUrl(event.currentTarget.value);
            setFeedback(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !busy) {
              event.preventDefault();
              void handleSave();
            }
          }}
          className="min-w-0 flex-1"
        />
        <div className="flex shrink-0 flex-wrap items-center gap-2">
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
  );
}
