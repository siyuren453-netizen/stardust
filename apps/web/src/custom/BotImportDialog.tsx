import { useState } from "react";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult, Atom } from "effect/reactivity";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import type { EnvironmentId } from "@t3tools/contracts";
import type { BotImportPreviewPlan, BotImportSource } from "@t3tools/shared/custom/orca-bot-types";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { BotSetupForm } from "./BotSetupForm";
import { botHomeClient } from "./botHomeClient";
import { useAssistantText } from "./i18n/assistantText";

const names: Record<BotImportSource["app"], string> = {
  orca: "Orca",
  openclaw: "OpenClaw",
  clawdbot: "Clawdbot",
  moltbot: "Moltbot",
  hermes: "Hermes Bot",
  custom: "",
};

class BotImportScanError extends Schema.TaggedError<
  BotImportScanError,
  { readonly brand: unique symbol }
>()("BotImportScanError", { cause: Schema.Defect() }) {}

const sourcesAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(
    Effect.tryPromise({
      try: (signal) => botHomeClient(environmentId).sources(signal),
      catch: (cause) => new BotImportScanError({ cause }),
    }),
  ),
);

export function BotImportDialog({
  environmentId,
  onClose,
}: {
  environmentId: EnvironmentId;
  onClose: () => void;
}) {
  const t = useAssistantText();
  const sourceQuery = useAtomValue(sourcesAtom(environmentId));
  const sources = AsyncResult.getOrElse(sourceQuery, () => undefined);
  const scanFailed = sourceQuery._tag === "Failure";
  const [path, setPath] = useState("");
  const [plan, setPlan] = useState<BotImportPreviewPlan>();
  const [setup, setSetup] = useState(false);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  async function preview(sourcePath: string) {
    if (busy || !sourcePath.trim()) return;
    setBusy(true);
    setError(false);
    try {
      setPlan(await botHomeClient(environmentId).preview(sourcePath.trim()));
    } catch {
      setError(true);
    }
    setBusy(false);
  }
  return (
    <Dialog
      open
      disablePointerDismissal
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{t("Import from another app")}</DialogTitle>
        </DialogHeader>
        {plan && setup ? (
          <BotSetupForm
            environmentId={environmentId}
            name={plan.name.slice(0, 80)}
            role={t("Imported Bot")}
            avatar={plan.comesOver.avatar ?? undefined}
            onClose={onClose}
            initialize={(ref, draft) =>
              botHomeClient(environmentId).import({
                sourcePath: plan.sourcePath,
                threadId: ref.threadId,
                name: draft.name,
                ...(draft.avatar === undefined ? {} : { avatar: draft.avatar }),
              })
            }
          />
        ) : (
          <DialogPanel>
            {plan ? (
              <div className="grid gap-4 text-sm">
                <div className="min-w-0">
                  <h3 className="font-semibold">{plan.name}</h3>
                  <p className="break-all text-xs text-muted-foreground">{plan.sourcePath}</p>
                </div>
                <section>
                  <h3 className="font-semibold">{t("What will be imported")}</h3>
                  <p>
                    {plan.comesOver.soul && <>{t("SOUL.md")} · </>}
                    {t("{facts} facts, {topics} memory topics", {
                      facts: String(plan.comesOver.memoryFactCount),
                      topics: String(plan.comesOver.memoryTopicCount),
                    })}
                  </p>
                  {plan.comesOver.skills.length > 0 && (
                    <p>
                      {t("Included skills")} · {plan.comesOver.skills.join(", ")}
                    </p>
                  )}
                  {plan.comesOver.avatar && <p>{t("Bot avatar")}</p>}
                </section>
                <section>
                  <h3 className="font-semibold">{t("Paused schedule drafts")}</h3>
                  {plan.comesOver.schedules.length === 0 ? (
                    <p>{t("None")}</p>
                  ) : (
                    <ul>
                      {plan.comesOver.schedules.map((entry) => (
                        <li key={entry.id}>
                          {entry.when} · {entry.what}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
                <section>
                  <h3 className="font-semibold">{t("Skipped during import")}</h3>
                  <p>
                    {t("{files} sensitive files, {lines} redacted lines", {
                      files: String(plan.staysBehind.sensitiveFiles),
                      lines: String(plan.staysBehind.redactedLines),
                    })}
                  </p>
                  {plan.staysBehind.unsupportedConnectors.length > 0 && (
                    <p>
                      {t("Unsupported connections")} ·{" "}
                      {plan.staysBehind.unsupportedConnectors.join(", ")}
                    </p>
                  )}
                </section>
                <div className="flex justify-between gap-2">
                  <Button variant="ghost" onClick={() => setPlan(undefined)}>
                    {t("Back to sources")}
                  </Button>
                  <Button onClick={() => setSetup(true)}>{t("Continue import")}</Button>
                </div>
              </div>
            ) : (
              <div className="grid gap-3">
                {scanFailed && (
                  <p role="status" className="text-sm">
                    {t("Could not scan for Bots")}
                  </p>
                )}
                {sources === undefined && !scanFailed && (
                  <p role="status">{t("Looking for Bots…")}</p>
                )}
                {sources?.every(({ bots }) => bots.length === 0) && (
                  <p>{t("No Bots found on this computer")}</p>
                )}
                {sources
                  ?.filter(({ bots }) => bots.length > 0)
                  .map((source) => (
                    <section key={source.home} className="grid gap-1">
                      <h3 className="text-xs font-semibold">
                        {names[source.app] || t("Folder path")}
                      </h3>
                      {source.bots.map((candidate) => (
                        <button
                          type="button"
                          key={candidate.absolutePath}
                          disabled={busy}
                          className="grid gap-0.5 rounded-md px-2 py-1 text-start hover:bg-muted"
                          onClick={() => void preview(candidate.absolutePath)}
                        >
                          <span className="text-sm">{candidate.name}</span>
                          <span className="break-all text-xs text-muted-foreground">
                            {candidate.absolutePath}
                          </span>
                        </button>
                      ))}
                    </section>
                  ))}
                <form
                  className="grid gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void preview(path);
                  }}
                >
                  <label className="grid gap-1 text-sm">
                    {t("Folder path")}
                    <Input value={path} onChange={(event) => setPath(event.target.value)} />
                  </label>
                  <div>
                    <Button disabled={busy || !path.trim()} type="submit">
                      {t("Preview import")}
                    </Button>
                  </div>
                </form>
                {error && (
                  <p role="alert" className="text-sm text-destructive">
                    {t("Could not preview this folder")}
                  </p>
                )}
              </div>
            )}
          </DialogPanel>
        )}
      </DialogPopup>
    </Dialog>
  );
}
