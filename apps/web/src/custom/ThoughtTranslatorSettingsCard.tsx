import { ActivityIcon, CheckCircle2Icon, LanguagesIcon, XCircleIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { SettingsRow, SettingsSection } from "../components/settings/settingsLayout";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Switch } from "../components/ui/switch";
import { useVialTranslateText, type VialTranslateCopyKey } from "./i18n/vialTranslateText";
import {
  clearThoughtTranslatorApiKey,
  diagnoseThoughtTranslator,
  saveThoughtTranslatorApiKey,
  syncThoughtTranslatorFromServer,
  updateThoughtTranslatorConfig,
  useThoughtTranslatorConfig,
  useThoughtTranslatorHasApiKey,
  type ThoughtDiagnoseResult,
  type ThoughtTranslatorMode,
  type ThoughtTranslatorView,
} from "./thoughtTranslator";

const MODE_LABEL_KEY: Record<ThoughtTranslatorMode, VialTranslateCopyKey> = {
  off: "Mode off",
  machine: "Mode machine",
  llm: "Mode llm",
};

const VIEW_LABEL_KEY: Record<ThoughtTranslatorView, VialTranslateCopyKey> = {
  bilingual: "Bilingual view",
  immersive: "Immersive view",
};

/* oxlint-disable t3code/no-hardcoded-ui-han, t3code/no-untranslated-copy -- keeps server-encrypted API key UI copy self-contained without touching shared i18n catalogs */
function encryptedKeyCopy(locale: "zh-CN" | "en") {
  if (locale === "zh-CN") {
    return {
      description: "密钥仅加密保存在服务端，绝不明文写入浏览器存储，导出备份时绝不包含。",
      savedBadge: "已加密保存",
      replacePlaceholder: "已保存在服务端，输入新密钥可覆盖",
      save: "保存",
      saving: "保存中…",
      clear: "清除",
      savedNotice: "API Key 已加密保存至服务端。",
      clearedNotice: "已清除服务端保存的 API Key。",
      saveError: "保存 API Key 失败，请检查服务连接。",
      clearError: "清除 API Key 失败，请稍后重试。",
    };
  }
  return {
    description:
      "Encrypted and stored on the server only. Never written to browser storage or config backups.",
    savedBadge: "Saved on server",
    replacePlaceholder: "Saved on server. Enter a new key to replace",
    save: "Save",
    saving: "Saving...",
    clear: "Clear",
    savedNotice: "API key encrypted and saved on the server.",
    clearedNotice: "Cleared the server-stored API key.",
    saveError: "Failed to save API key. Check your server connection.",
    clearError: "Failed to clear API key. Please try again.",
  };
}
/* oxlint-enable t3code/no-hardcoded-ui-han, t3code/no-untranslated-copy */

export function ThoughtTranslatorSettingsCard() {
  const { locale, t } = useVialTranslateText();
  const keyCopy = encryptedKeyCopy(locale);
  const config = useThoughtTranslatorConfig();
  const hasApiKey = useThoughtTranslatorHasApiKey();
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [savingKey, setSavingKey] = useState(false);
  const [keyStatus, setKeyStatus] = useState<{
    readonly tone: "success" | "error";
    readonly message: string;
  } | null>(null);
  const [diagnosing, setDiagnosing] = useState(false);
  const [diagnoseResult, setDiagnoseResult] = useState<ThoughtDiagnoseResult | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Pulls synced translator config and server-stored key status (and migrates any legacy plaintext localStorage key) when settings mount.
  useEffect(() => {
    void syncThoughtTranslatorFromServer();
  }, []);

  const handleSaveApiKey = async () => {
    const trimmed = apiKeyDraft.trim();
    if (trimmed.length === 0 || savingKey) return;
    setSavingKey(true);
    setKeyStatus(null);
    const result = await saveThoughtTranslatorApiKey(trimmed);
    setSavingKey(false);
    if (result.ok) {
      setApiKeyDraft("");
      setKeyStatus({ tone: "success", message: keyCopy.savedNotice });
    } else {
      setKeyStatus({ tone: "error", message: keyCopy.saveError });
    }
  };

  const handleClearApiKey = async () => {
    if (savingKey) return;
    setSavingKey(true);
    setKeyStatus(null);
    const result = await clearThoughtTranslatorApiKey();
    setSavingKey(false);
    if (result.ok) {
      setApiKeyDraft("");
      setKeyStatus({ tone: "success", message: keyCopy.clearedNotice });
    } else {
      setKeyStatus({ tone: "error", message: keyCopy.clearError });
    }
  };

  const runDiagnostics = async () => {
    setDiagnosing(true);
    setDiagnoseResult(null);
    const freshDraftKey = apiKeyDraft.trim();
    const result = await diagnoseThoughtTranslator({
      config: config.mode === "off" ? { ...config, mode: "machine" } : config,
      ...(freshDraftKey.length > 0 ? { apiKey: freshDraftKey } : {}),
    });
    setDiagnoseResult(result);
    setDiagnosing(false);
  };

  return (
    <SettingsSection
      id="custom-thought-translator"
      title={t("Thought translation")}
      icon={<LanguagesIcon className="size-4 text-primary" aria-hidden="true" />}
    >
      <SettingsRow
        title={t("Thought translation mode")}
        description={t("Translate reasoning blocks on demand with zero overhead when turned off.")}
        devicePreference
        control={
          <div className="w-full sm:w-56">
            <Select
              value={config.mode}
              onValueChange={(value) => {
                if (value === "off" || value === "machine" || value === "llm") {
                  updateThoughtTranslatorConfig({ mode: value });
                  setDiagnoseResult(null);
                }
              }}
            >
              <SelectTrigger
                size="sm"
                className="w-full min-w-0"
                aria-label={t("Thought translation mode")}
              >
                <SelectValue>{t(MODE_LABEL_KEY[config.mode])}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem value="off">{t("Mode off")}</SelectItem>
                <SelectItem value="machine">{t("Mode machine")}</SelectItem>
                <SelectItem value="llm">{t("Mode llm")}</SelectItem>
              </SelectPopup>
            </Select>
          </div>
        }
      />

      {config.mode !== "off" ? (
        <>
          <SettingsRow
            title={t("Display mode")}
            description={t(
              "Choose between translated-only immersive reading or side-by-side bilingual text.",
            )}
            devicePreference
            control={
              <div className="w-full sm:w-44">
                <Select
                  value={config.view}
                  onValueChange={(value) => {
                    if (value === "bilingual" || value === "immersive") {
                      updateThoughtTranslatorConfig({ view: value });
                    }
                  }}
                >
                  <SelectTrigger
                    size="sm"
                    className="w-full min-w-0"
                    aria-label={t("Display mode")}
                  >
                    <SelectValue>{t(VIEW_LABEL_KEY[config.view])}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="end" alignItemWithTrigger={false}>
                    <SelectItem value="bilingual">{t("Bilingual view")}</SelectItem>
                    <SelectItem value="immersive">{t("Immersive view")}</SelectItem>
                  </SelectPopup>
                </Select>
              </div>
            }
          />

          <SettingsRow
            title={t("Translate titles")}
            description={t(
              "Automatically translate English reasoning summaries and titles into Chinese.",
            )}
            devicePreference
            control={
              <Switch
                aria-label={t("Translate titles")}
                checked={config.translateTitles}
                onCheckedChange={(checked) =>
                  updateThoughtTranslatorConfig({ translateTitles: Boolean(checked) })
                }
              />
            }
          />
        </>
      ) : null}

      {config.mode === "llm" ? (
        <>
          <SettingsRow
            title={t("API Base URL")}
            description={t(
              "OpenAI-compatible endpoint or local Ollama URL (localhost requires no API key).",
            )}
            devicePreference
            control={
              <div className="w-full sm:w-64">
                <Input
                  size="sm"
                  font="mono"
                  aria-label={t("API Base URL")}
                  placeholder={t("Base URL placeholder")}
                  value={config.baseUrl}
                  onChange={(event) =>
                    updateThoughtTranslatorConfig({ baseUrl: event.currentTarget.value })
                  }
                />
              </div>
            }
          />

          <SettingsRow
            title={t("Model name")}
            description={t("Model used for technical thought translation.")}
            devicePreference
            control={
              <div className="w-full sm:w-64">
                <Input
                  size="sm"
                  font="mono"
                  aria-label={t("Model name")}
                  placeholder={t("Model placeholder")}
                  value={config.model}
                  onChange={(event) =>
                    updateThoughtTranslatorConfig({ model: event.currentTarget.value })
                  }
                />
              </div>
            }
          />

          <SettingsRow
            title={t("API Key")}
            status={
              hasApiKey ? (
                <Badge size="sm" variant="success">
                  {keyCopy.savedBadge}
                </Badge>
              ) : undefined
            }
            description={keyCopy.description}
            devicePreference
            control={
              <div className="flex w-full items-center gap-1.5 sm:w-72">
                <div className="min-w-0 flex-1">
                  <Input
                    size="sm"
                    font="mono"
                    type="password"
                    autoComplete="off"
                    aria-label={t("API Key")}
                    placeholder={hasApiKey ? keyCopy.replacePlaceholder : t("API Key placeholder")}
                    value={apiKeyDraft}
                    onChange={(event) => {
                      setApiKeyDraft(event.currentTarget.value);
                      if (keyStatus !== null) setKeyStatus(null);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        void handleSaveApiKey();
                      }
                    }}
                  />
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={savingKey || apiKeyDraft.trim().length === 0}
                  onClick={() => void handleSaveApiKey()}
                >
                  {savingKey ? keyCopy.saving : keyCopy.save}
                </Button>
                {hasApiKey ? (
                  <Button
                    size="sm"
                    variant="ghost-muted"
                    disabled={savingKey}
                    onClick={() => void handleClearApiKey()}
                  >
                    {keyCopy.clear}
                  </Button>
                ) : null}
              </div>
            }
          >
            {keyStatus ? (
              <p
                className={
                  keyStatus.tone === "error"
                    ? "mt-1.5 text-xs text-destructive"
                    : "mt-1.5 text-xs text-muted-foreground"
                }
              >
                {keyStatus.message}
              </p>
            ) : null}
          </SettingsRow>
        </>
      ) : null}

      {config.mode !== "off" ? (
        <SettingsRow
          title={t("Connection diagnostics")}
          description={t("Verify translation route connectivity and measure response latency.")}
          devicePreference
          control={
            <Button
              size="sm"
              variant="outline"
              disabled={diagnosing}
              onClick={() => void runDiagnostics()}
            >
              <ActivityIcon aria-hidden="true" />
              {diagnosing ? t("Diagnosing...") : t("Diagnose now")}
            </Button>
          }
        >
          {diagnoseResult ? (
            <div className="mt-2 rounded-lg border border-border/70 bg-muted/30 px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                  {diagnoseResult.ok ? (
                    <CheckCircle2Icon className="size-3.5 text-success" aria-hidden="true" />
                  ) : (
                    <XCircleIcon className="size-3.5 text-destructive" aria-hidden="true" />
                  )}
                  {diagnoseResult.ok
                    ? t("Diagnose passed ({ms} ms)", { ms: diagnoseResult.latencyMs })
                    : t("Diagnose failed ({ms} ms)", { ms: diagnoseResult.latencyMs })}
                </span>
                <Badge size="sm" variant={diagnoseResult.ok ? "success" : "error"}>
                  {diagnoseResult.mode === "llm" ? "AI" : "MT"}
                  {diagnoseResult.statusCode ? ` · ${diagnoseResult.statusCode}` : ""}
                </Badge>
              </div>
              <p className="mt-1 break-words text-muted-foreground">{diagnoseResult.message}</p>
              {diagnoseResult.sample ? (
                <p className="mt-1 rounded border border-border/50 bg-background/60 px-2 py-1 text-foreground">
                  <span className="mr-1.5 text-muted-foreground">{t("Sample output")}:</span>
                  {diagnoseResult.sample}
                </p>
              ) : null}
            </div>
          ) : null}
        </SettingsRow>
      ) : null}
    </SettingsSection>
  );
}
