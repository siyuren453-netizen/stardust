import { useState } from "react";
import { ArrowLeftIcon, CalendarClockIcon, LayoutGridIcon, SearchIcon } from "lucide-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { mascotAvatar } from "@t3tools/shared/custom/orca-bot-mascots";
import { BOT_TEMPLATES, type BotTemplate } from "@t3tools/shared/custom/orca-bot-templates";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../components/ui/input-group";
import { AssistantAvatar } from "./AssistantAvatar";
import { BOT_TEMPLATE_CATEGORIES, BotTemplateFilters, BotTemplateList } from "./BotTemplateList";
import { BotSetupForm, saveTemplateBot } from "./BotSetupForm";
import { useAssistantLocale, useAssistantText } from "./i18n/assistantText";

export function BotTemplatesDialog({
  environmentId,
  onClose,
}: {
  environmentId: EnvironmentId;
  onClose: () => void;
}) {
  const t = useAssistantText();
  const zh = useAssistantLocale() === "zh";
  const [query, setQuery] = useState("");
  const [activeCategory, setActiveCategory] = useState<string>("all");
  const [selected, setSelected] = useState<BotTemplate>();
  const [setup, setSetup] = useState(false);

  const normalized = query.trim().toLocaleLowerCase();
  const templates = BOT_TEMPLATES.filter((template) => {
    const matchesQuery =
      normalized.length === 0 ||
      [template.name, template.nameZh, template.line, template.descriptionZh].some((text) =>
        text.toLocaleLowerCase().includes(normalized),
      );
    if (!matchesQuery) return false;
    if (activeCategory === "all") return true;
    const group = BOT_TEMPLATE_CATEGORIES.find(([label]) => label === activeCategory);
    return group ? group[1].some((cat) => cat === template.category) : true;
  });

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
          <DialogTitle>
            {selected ? (zh ? selected.nameZh : selected.name) : t("24 Bot templates")}
          </DialogTitle>
        </DialogHeader>
        {selected && setup ? (
          <BotSetupForm
            environmentId={environmentId}
            name={zh ? selected.nameZh : selected.name}
            role={(zh ? selected.descriptionZh : selected.line).slice(0, 100)}
            avatar={mascotAvatar(selected.mascot)}
            onClose={onClose}
            initialize={(ref, draft) => saveTemplateBot(ref, draft, selected.id)}
          />
        ) : selected ? (
          <DialogPanel>
            <div className="grid gap-4 text-sm">
              <div className="flex items-start gap-3.5 rounded-xl bg-muted/45 p-3.5">
                <AssistantAvatar
                  botAvatar={mascotAvatar(selected.mascot)}
                  size="lg"
                  hideStatusDot
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="text-base font-semibold text-foreground">
                    {zh ? selected.nameZh : selected.name}
                  </div>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {zh ? selected.descriptionZh : selected.line}
                  </p>
                </div>
              </div>

              <section className="grid gap-2">
                <h3 className="flex items-center gap-1.5 text-stardust-body font-semibold text-foreground">
                  <LayoutGridIcon className="size-3.5" aria-hidden />
                  <span>{t("Example conversation")}</span>
                </h3>
                <p className="text-xs leading-relaxed text-foreground">{selected.firstChat}</p>
                {selected.example.length > 0 && (
                  <div className="grid gap-1 rounded-lg bg-muted/45 px-3 py-2 text-xs text-muted-foreground">
                    {selected.example.map((line) => (
                      <p key={line} className="leading-relaxed">
                        {line}
                      </p>
                    ))}
                  </div>
                )}
              </section>

              {selected.skills.length > 0 && (
                <section className="grid gap-1.5">
                  <h3 className="text-stardust-body font-semibold text-foreground">
                    {t("Included skills")}
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    {selected.skills.map((skill) => (
                      <span
                        key={skill}
                        className="inline-flex items-center rounded-md bg-muted/60 px-2.5 py-0.5 font-mono text-2xs text-foreground"
                      >
                        {skill}
                      </span>
                    ))}
                  </div>
                </section>
              )}

              {selected.schedules.length > 0 && (
                <section className="grid gap-1.5">
                  <h3 className="flex items-center gap-1.5 text-stardust-body font-semibold text-foreground">
                    <CalendarClockIcon className="size-3.5" aria-hidden />
                    <span>{t("Paused schedule drafts")}</span>
                  </h3>
                  <ul className="grid gap-1.5">
                    {selected.schedules.map((entry) => (
                      <li
                        key={entry.id}
                        className="rounded-lg bg-muted/45 px-3 py-2 text-xs text-foreground"
                      >
                        {entry.when} · {entry.what}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3">
                <Button variant="ghost-muted" size="sm" onClick={() => setSelected(undefined)}>
                  <ArrowLeftIcon />
                  {t("Back to templates")}
                </Button>
                <Button size="sm" onClick={() => setSetup(true)}>
                  {t("Use template")}
                </Button>
              </div>
            </div>
          </DialogPanel>
        ) : (
          <DialogPanel>
            <div className="grid gap-3.5">
              <InputGroup>
                <InputGroupAddon align="inline-start">
                  <SearchIcon aria-hidden className="size-3.5 text-muted-foreground" />
                </InputGroupAddon>
                <InputGroupInput
                  aria-label={t("Search templates")}
                  placeholder={t("Search templates")}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </InputGroup>

              <BotTemplateFilters category={activeCategory} onSelect={setActiveCategory} />

              {templates.length === 0 && (
                <p className="px-4 py-8 text-center text-sm text-muted-foreground">
                  {t("No matching templates")}
                </p>
              )}

              <div className="grid gap-4">
                {BOT_TEMPLATE_CATEGORIES.map(([label, cats]) => {
                  const entries = templates.filter((entry) =>
                    cats.some((cat) => cat === entry.category),
                  );
                  return (
                    entries.length > 0 && (
                      <section key={label} className="grid gap-2">
                        <h3 className="px-0.5 text-stardust-body font-semibold text-foreground">
                          {t(label)}
                        </h3>
                        <BotTemplateList entries={entries} onSelect={setSelected} />
                      </section>
                    )
                  );
                })}
              </div>
            </div>
          </DialogPanel>
        )}
      </DialogPopup>
    </Dialog>
  );
}
