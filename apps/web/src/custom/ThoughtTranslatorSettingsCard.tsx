import { ActivityIcon, CheckCircle2Icon, LanguagesIcon, XCircleIcon } from "lucide-react";
import { useState } from "react";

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
  diagnoseThoughtTranslator,
  setThoughtTranslatorApiKey,
  updateThoughtTranslatorConfig,
  useThoughtTranslatorApiKey,
  useThoughtTranslatorConfig,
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

export function ThoughtTranslatorSettingsCard() {
  const { t } = useVialTranslateText();
  const config = useThoughtTranslatorConfig();
  const apiKey = useThoughtTranslatorApiKey();
  const [diagnosing, setDiagnosing] = useState(false);
  const [diagnoseResult, setDiagnoseResult] = useState<ThoughtDiagnoseResult | null>(null);

  const runDiagnostics = async () => {
    setDiagnosing(true);
    setDiagnoseResult(null);
    const result = await diagnoseThoughtTranslator({
      config: config.mode === "off" ? { ...config, mode: "machine" } : config,
      apiKey,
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
            description={t("Stored locally only and never included in sanitized config backups.")}
            devicePreference
            control={
              <div className="w-full sm:w-64">
                <Input
                  size="sm"
                  font="mono"
                  type="password"
                  autoComplete="off"
                  aria-label={t("API Key")}
                  placeholder={t("API Key placeholder")}
                  value={apiKey}
                  onChange={(event) => setThoughtTranslatorApiKey(event.currentTarget.value)}
                />
              </div>
            }
          />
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
