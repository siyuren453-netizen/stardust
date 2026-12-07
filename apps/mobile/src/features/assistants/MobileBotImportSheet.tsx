import { useGT } from "gt-react-native";
import { useMemo, useState } from "react";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { botQueryError, makeMobileBotQuery } from "../../custom/mobile-bot-query";
import type { BotImportPreviewPlan } from "@t3tools/shared/custom/orca-bot-types";
import { AppText } from "../../components/ui/AppText";
import type { BotHomeClient } from "../../custom/botHomeClient";
import { BotAction, BotError, BotField, BotSection, BotSheet } from "./MobileBotSheetControls";

export function MobileBotImportSheet(props: {
  botApi: BotHomeClient;
  onClose: () => void;
  onImport: (preview: BotImportPreviewPlan, name: string) => Promise<void>;
}) {
  const gt = useGT();
  const { botApi } = props;
  const [path, setPath] = useState("");
  const [name, setName] = useState("");
  const [preview, setPreview] = useState<BotImportPreviewPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sourcesAtom = useMemo(
    () => makeMobileBotQuery((signal) => botApi.sources(signal)),
    [botApi],
  );
  const scan = useAtomValue(sourcesAtom);
  const refresh = useAtomRefresh(sourcesAtom);
  const sources = scan._tag === "Success" && !scan.waiting ? scan.value : null;
  const scanError = scan.waiting ? null : Option.getOrNull(AsyncResult.error(scan));

  const inspect = (sourcePath: string) => {
    setError(null);
    setBusy(true);
    void botApi
      .preview(sourcePath)
      .then((plan) => {
        setPreview(plan);
        setName(plan.name);
      })
      .catch((cause: unknown) => setError(botQueryError(cause)))
      .finally(() => setBusy(false));
  };
  return (
    <BotSheet title={gt("Import Bot")} onClose={props.onClose} busy={busy}>
      <BotError error={error ?? (preview || busy ? null : scanError)} />
      {preview ? (
        <>
          <BotField label={gt("Name")} value={name} change={setName} disabled={busy} />
          <BotSection title={gt("What will be imported")}>
            <AppText selectable className="text-foreground-muted">
              {preview.sourcePath}
            </AppText>
            {preview.comesOver.soul ? <AppText>{gt("SOUL.md")}</AppText> : null}
            {preview.comesOver.avatar ? <AppText>{gt("Avatar")}</AppText> : null}
            <AppText>
              {gt("{facts} memory facts · {topics} topics", {
                facts: preview.comesOver.memoryFactCount,
                topics: preview.comesOver.memoryTopicCount,
              })}
            </AppText>
            {preview.comesOver.skills.map((skill) => (
              <AppText key={skill}>{skill}</AppText>
            ))}
            {preview.comesOver.schedules.map((draft) => (
              <AppText key={draft.id}>
                {draft.when} · {draft.what}
              </AppText>
            ))}
          </BotSection>
          <BotSection title={gt("What will be skipped")}>
            <AppText>
              {gt("{files} sensitive files · {lines} redacted lines", {
                files: preview.staysBehind.sensitiveFiles,
                lines: preview.staysBehind.redactedLines,
              })}
            </AppText>
            {preview.staysBehind.unsupportedConnectors.map((connector) => (
              <AppText key={connector}>{connector}</AppText>
            ))}
          </BotSection>
          <BotAction
            label={gt("Import Bot")}
            selected
            disabled={busy || !name.trim()}
            onPress={() => {
              setBusy(true);
              setError(null);
              void props.onImport(preview, name.trim()).catch((cause: unknown) => {
                setError(botQueryError(cause));
                setBusy(false);
              });
            }}
          />
          <BotAction
            label={gt("Choose another source")}
            disabled={busy}
            onPress={() => setPreview(null)}
          />
        </>
      ) : (
        <>
          <BotSection title={gt("Bots on this host")}>
            {sources === null && !error && !scanError ? <AppText>{gt("Scanning…")}</AppText> : null}
            {sources?.every((source) => source.bots.length === 0) ? (
              <AppText>{gt("No Bots found")}</AppText>
            ) : null}
            {sources?.flatMap((source) =>
              source.bots.map((bot) => (
                <BotAction
                  key={source.app + bot.absolutePath}
                  label={`${bot.agent} · ${bot.name}`}
                  disabled={busy}
                  onPress={() => inspect(bot.absolutePath)}
                />
              )),
            )}
            <BotAction
              label={gt("Scan again")}
              disabled={busy}
              onPress={() => {
                setError(null);
                refresh();
              }}
            />
          </BotSection>
          <BotSection title={gt("Custom path")}>
            <BotField
              label={gt("Folder path on the host")}
              value={path}
              change={setPath}
              disabled={busy}
            />
            <BotAction
              label={gt("Preview import")}
              disabled={busy || !path.trim()}
              onPress={() => inspect(path.trim())}
            />
          </BotSection>
        </>
      )}
    </BotSheet>
  );
}
