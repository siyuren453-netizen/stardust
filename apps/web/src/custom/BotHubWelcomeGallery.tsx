import { lazy, Suspense, useState, type ReactNode } from "react";
import { DownloadIcon, LayoutGridIcon, PlusIcon } from "lucide-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { mascotAvatar } from "@t3tools/shared/custom/orca-bot-mascots";
import { BOT_TEMPLATES, type BotTemplate } from "@t3tools/shared/custom/orca-bot-templates";
import { Button } from "../components/ui/button";
import { Dialog, DialogHeader, DialogPopup, DialogTitle } from "../components/ui/dialog";
import { cn } from "../lib/utils";
import { AssistantAvatar } from "./AssistantAvatar";
import { BOT_TEMPLATE_CATEGORIES, BotTemplateFilters, BotTemplateList } from "./BotTemplateList";
import { BotSetupForm, saveTemplateBot } from "./BotSetupForm";
import { useAssistantLocale, useAssistantText } from "./i18n/assistantText";

const BotImportDialog = lazy(() =>
  import("./BotImportDialog").then(({ BotImportDialog }) => ({ default: BotImportDialog })),
);

const HERO_MASCOTS = ["A1", "J1", "G1", "L2", "Q1"] as const;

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
          const group = BOT_TEMPLATE_CATEGORIES.find(([label]) => label === category);
          return group ? group[1].some((cat) => cat === entry.category) : true;
        });

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-8 scrollbar-gutter-both sm:px-6">
      <div className="mx-auto grid w-full max-w-3xl grid-cols-1 gap-8">
        <section className="grid grid-cols-1 justify-items-center gap-4 text-center">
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
          <div className="space-y-1.5">
            <h2 className="text-xl font-semibold tracking-tight text-foreground">
              {t("No assistants yet")}
            </h2>
            <p className="max-w-md text-stardust-body text-pretty text-muted-foreground">
              {createBlockedReason ?? t("Choose a preset assistant to get started.")}
            </p>
          </div>
          {canCreate && environmentId && (
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button size="sm" onClick={onCreateNew}>
                <PlusIcon />
                {t("Create a Bot")}
              </Button>
              <Button size="sm" variant="ghost-muted" onClick={() => setImportOpen(true)}>
                <DownloadIcon />
                {t("Import from another app")}
              </Button>
            </div>
          )}
        </section>

        {!createBlockedReason && (
          <section className="grid gap-2.5">
            <h3 className="text-stardust-card font-semibold text-foreground">
              {t("Specialist presets")}
            </h3>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] gap-1 rounded-xl bg-muted/45 p-2">
              {presetCards}
            </div>
          </section>
        )}

        {canCreate && environmentId && (
          <section className="grid gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-1.5 text-stardust-card font-semibold text-foreground">
                <LayoutGridIcon className="size-3.5" aria-hidden />
                <span>{t("24 Bot templates")}</span>
              </h3>
              <BotTemplateFilters category={category} onSelect={setCategory} />
            </div>
            <BotTemplateList entries={visibleTemplates} onSelect={setSelectedTemplate} />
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
