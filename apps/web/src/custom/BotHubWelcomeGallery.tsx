import { lazy, Suspense, useState, type ReactNode } from "react";
import { DownloadIcon, LayoutGridIcon, PlusIcon } from "lucide-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { mascotAvatar } from "@t3tools/shared/custom/orca-bot-mascots";
import { BOT_TEMPLATES, type BotTemplate } from "@t3tools/shared/custom/orca-bot-templates";
import { Button } from "../components/ui/button";
import { Dialog, DialogHeader, DialogPopup, DialogTitle } from "../components/ui/dialog";
import { cn } from "../lib/utils";
import { AssistantAvatar } from "./AssistantAvatar";
import { BotSetupForm, saveTemplateBot } from "./BotSetupForm";
import { useAssistantLocale, useAssistantText } from "./i18n/assistantText";

const BotImportDialog = lazy(() =>
  import("./BotImportDialog").then(({ BotImportDialog }) => ({ default: BotImportDialog })),
);

const HERO_MASCOTS = ["A1", "J1", "G1", "L2", "Q1"] as const;

const CATEGORIES = [
  ["Coding", ["coding"]],
  ["Ops and personal", ["ops", "personal"]],
  ["Planning", ["planning"]],
  ["Releases", ["releases"]],
  ["Support", ["support"]],
] as const;

export function BotHubWelcomeGallery({
  environmentId,
  canCreate,
  createBlockedReason,
  presetCards,
  onCreateNew,
}: {
  environmentId: EnvironmentId | null;
  canCreate: boolean;
  createBlockedReason: string | null;
  presetCards: ReactNode;
  onCreateNew: () => void;
}) {
  const t = useAssistantText();
  const zh = useAssistantLocale() === "zh";
  const [category, setCategory] = useState<string>("all");
  const [selectedTemplate, setSelectedTemplate] = useState<BotTemplate | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  const visibleTemplates =
    category === "all"
      ? BOT_TEMPLATES
      : BOT_TEMPLATES.filter((entry) => {
          const group = CATEGORIES.find(([label]) => label === category);
          return group ? group[1].some((cat) => cat === entry.category) : true;
        });

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-5 py-8 scrollbar-gutter-both sm:px-8">
      <div className="mx-auto grid w-full max-w-3xl gap-8">
        <section className="grid justify-items-center gap-4 text-center">
          <div className="flex items-center justify-center -space-x-2">
            {HERO_MASCOTS.map((code, index) => (
              <span
                key={code}
                className={cn(
                  "rounded-full bg-card p-1 ring-2 ring-background",
                  index === 2 && "z-10 scale-110",
                )}
              >
                <AssistantAvatar botAvatar={mascotAvatar(code)} size="md" hideStatusDot />
              </span>
            ))}
          </div>
          <div className="space-y-1">
            <h2 className="text-lg font-semibold tracking-tight text-foreground">
              {t("No assistants yet")}
            </h2>
            <p className="text-xs text-pretty text-muted-foreground">
              {createBlockedReason ?? t("Choose a preset assistant to get started.")}
            </p>
          </div>
          {canCreate && environmentId && (
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button size="sm" onClick={onCreateNew}>
                <PlusIcon />
                {t("Create a Bot")}
              </Button>
              <Button size="sm" variant="outline" onClick={() => setImportOpen(true)}>
                <DownloadIcon />
                {t("Import from another app")}
              </Button>
            </div>
          )}
        </section>

        {!createBlockedReason && (
          <section className="grid gap-2.5">
            <h3 className="text-xs font-semibold text-muted-foreground">
              {t("Specialist presets")}
            </h3>
            <div className="grid gap-1.5 rounded-2xl border border-border/60 bg-background/55 p-2 sm:grid-cols-2">
              {presetCards}
            </div>
          </section>
        )}

        {canCreate && environmentId && (
          <section className="grid gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                <LayoutGridIcon className="size-3.5" aria-hidden />
                <span>{t("24 Bot templates")}</span>
              </h3>
              <div className="flex flex-wrap gap-1">
                <button
                  type="button"
                  onClick={() => setCategory("all")}
                  className={cn(
                    "cursor-pointer rounded-full px-2.5 py-0.5 text-2xs font-medium transition-colors",
                    category === "all"
                      ? "bg-foreground text-background"
                      : "bg-muted/55 text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  {t("All")}
                </button>
                {CATEGORIES.map(([label]) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => setCategory(label)}
                    className={cn(
                      "cursor-pointer rounded-full px-2.5 py-0.5 text-2xs font-medium transition-colors",
                      category === label
                        ? "bg-foreground text-background"
                        : "bg-muted/55 text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    {t(label)}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {visibleTemplates.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => setSelectedTemplate(entry)}
                  className="group flex cursor-pointer items-start gap-2.5 rounded-xl border border-border/60 bg-background/60 p-3 text-start transition-colors hover:border-border hover:bg-(--glimmer-hover) focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <AssistantAvatar botAvatar={mascotAvatar(entry.mascot)} size="sm" hideStatusDot />
                  <span className="grid min-w-0 flex-1 gap-0.5">
                    <span className="truncate text-xs font-semibold text-foreground">
                      {zh ? entry.nameZh : entry.name}
                    </span>
                    <span className="line-clamp-2 text-2xs leading-relaxed text-muted-foreground">
                      {zh ? entry.descriptionZh : entry.line}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>

      {selectedTemplate && environmentId && (
        <Dialog
          open
          disablePointerDismissal
          onOpenChange={(open) => {
            if (!open) setSelectedTemplate(null);
          }}
        >
          <DialogPopup>
            <DialogHeader>
              <DialogTitle>{zh ? selectedTemplate.nameZh : selectedTemplate.name}</DialogTitle>
            </DialogHeader>
            <BotSetupForm
              environmentId={environmentId}
              name={zh ? selectedTemplate.nameZh : selectedTemplate.name}
              role={(zh ? selectedTemplate.descriptionZh : selectedTemplate.line).slice(0, 100)}
              avatar={mascotAvatar(selectedTemplate.mascot)}
              onClose={() => setSelectedTemplate(null)}
              initialize={(ref, draft) => saveTemplateBot(ref, draft, selectedTemplate.id)}
            />
          </DialogPopup>
        </Dialog>
      )}

      {importOpen && environmentId && (
        <Suspense fallback={null}>
          <BotImportDialog environmentId={environmentId} onClose={() => setImportOpen(false)} />
        </Suspense>
      )}
    </div>
  );
}
