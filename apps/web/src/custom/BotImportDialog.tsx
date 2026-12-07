import { useState } from "react";
import {
  ArrowLeftIcon,
  CalendarClockIcon,
  ChevronRightIcon,
  FolderSearchIcon,
  PackageCheckIcon,
  ShieldCheckIcon,
} from "lucide-react";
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
              <div className="grid gap-3.5 text-sm">
                <div className="min-w-0 rounded-xl border border-border/60 bg-muted/25 p-3">
                  <h3 className="font-semibold text-foreground">{plan.name}</h3>
                  <p className="mt-0.5 break-all font-mono text-2xs text-muted-foreground">
                    {plan.sourcePath}
                  </p>
                </div>

                <section className="grid gap-1.5 rounded-xl border border-border/60 bg-background/60 p-3">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    <PackageCheckIcon className="size-3.5 text-success" aria-hidden />
                    <span>{t("What will be imported")}</span>
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    {plan.comesOver.soul && <>{t("SOUL.md")} · </>}
                    {t("{facts} facts, {topics} memory topics", {
                      facts: String(plan.comesOver.memoryFactCount),
                      topics: String(plan.comesOver.memoryTopicCount),
                    })}
                  </p>
                  {plan.comesOver.skills.length > 0 && (
                    <p className="text-xs text-muted-foreground">
                      {t("Included skills")} · {plan.comesOver.skills.join(", ")}
                    </p>
                  )}
                  {plan.comesOver.avatar && (
                    <p className="text-xs text-muted-foreground">{t("Bot avatar")}</p>
                  )}
                </section>

                <section className="grid gap-1.5 rounded-xl border border-border/60 bg-background/60 p-3">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    <CalendarClockIcon className="size-3.5 text-muted-foreground" aria-hidden />
                    <span>{t("Paused schedule drafts")}</span>
                  </h3>
                  {plan.comesOver.schedules.length === 0 ? (
                    <p className="text-xs text-muted-foreground">{t("None")}</p>
                  ) : (
                    <ul className="grid gap-1 text-xs text-muted-foreground">
                      {plan.comesOver.schedules.map((entry) => (
                        <li key={entry.id} className="rounded-md bg-muted/35 px-2.5 py-1.5">
                          {entry.when} · {entry.what}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <section className="grid gap-1.5 rounded-xl border border-border/60 bg-muted/20 p-3">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    <ShieldCheckIcon className="size-3.5 text-warning-foreground" aria-hidden />
                    <span>{t("Skipped during import")}</span>
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    {t("{files} sensitive files, {lines} redacted lines", {
                      files: String(plan.staysBehind.sensitiveFiles),
                      lines: String(plan.staysBehind.redactedLines),
                    })}
                  </p>
                  {plan.staysBehind.unsupportedConnectors.length > 0 && (
                    <p className="text-xs text-muted-foreground">
                      {t("Unsupported connections")} ·{" "}
                      {plan.staysBehind.unsupportedConnectors.join(", ")}
                    </p>
                  )}
                </section>

                <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-3">
                  <Button variant="ghost-muted" size="sm" onClick={() => setPlan(undefined)}>
                    <ArrowLeftIcon />
                    {t("Back to sources")}
                  </Button>
                  <Button size="sm" onClick={() => setSetup(true)}>
                    {t("Continue import")}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="grid gap-4">
                {scanFailed && (
                  <p
                    role="status"
                    className="rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
                  >
                    {t("Could not scan for Bots")}
                  </p>
                )}
                {sources === undefined && !scanFailed && (
                  <p role="status" className="py-4 text-center text-xs text-muted-foreground">
                    {t("Looking for Bots…")}
                  </p>
                )}
                {sources?.every(({ bots }) => bots.length === 0) && (
                  <div className="rounded-xl border border-dashed border-border/70 px-4 py-6 text-center text-xs text-muted-foreground">
                    {t("No Bots found on this computer")}
                  </div>
                )}
                {sources
                  ?.filter(({ bots }) => bots.length > 0)
                  .map((source) => (
                    <section key={source.home} className="grid gap-1.5">
                      <div className="flex items-center justify-between gap-2 px-0.5">
                        <h3 className="text-xs font-semibold text-muted-foreground">
                          {names[source.app] || t("Folder path")}
                        </h3>
                        <span className="truncate font-mono text-3xs text-muted-foreground/75">
                          {source.home}
                        </span>
                      </div>
                      <div className="grid gap-1.5">
                        {source.bots.map((candidate) => (
                          <button
                            type="button"
                            key={candidate.absolutePath}
                            disabled={busy}
                            onClick={() => void preview(candidate.absolutePath)}
                            className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-border/60 bg-background/60 px-3 py-2.5 text-start transition-colors hover:border-border hover:bg-(--glimmer-hover) disabled:opacity-50"
                          >
                            <span className="grid min-w-0 gap-0.5">
                              <span className="truncate text-sm font-medium text-foreground">
                                {candidate.name}
                              </span>
                              <span className="truncate font-mono text-2xs text-muted-foreground">
                                {candidate.absolutePath}
                              </span>
                            </span>
                            <ChevronRightIcon
                              className="size-4 shrink-0 text-muted-foreground/70"
                              aria-hidden
                            />
                          </button>
                        ))}
                      </div>
                    </section>
                  ))}

                <form
                  className="grid gap-2 border-t border-border/60 pt-3"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void preview(path);
                  }}
                >
                  <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <FolderSearchIcon className="size-3.5" aria-hidden />
                    <span>{t("Folder path")}</span>
                  </label>
                  <div className="flex gap-2">
                    <Input
                      aria-label={t("Folder path")}
                      placeholder={t("Folder path")}
                      value={path}
                      onChange={(event) => setPath(event.target.value)}
                    />
                    <Button
                      type="submit"
                      size="sm"
                      variant="outline"
                      disabled={busy || !path.trim()}
                    >
                      {t("Preview import")}
                    </Button>
                  </div>
                  {error && (
                    <p role="alert" className="text-xs text-destructive">
                      {t("Could not read that folder")}
                    </p>
                  )}
                </form>
              </div>
            )}
          </DialogPanel>
        )}
      </DialogPopup>
    </Dialog>
  );
}
