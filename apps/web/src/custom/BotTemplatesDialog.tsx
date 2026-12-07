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
import { cn } from "../lib/utils";
import { AssistantAvatar } from "./AssistantAvatar";
import { BotSetupForm, saveTemplateBot } from "./BotSetupForm";
import { useAssistantLocale, useAssistantText } from "./i18n/assistantText";

const categories = [
  ["Coding", ["coding"]],
  ["Ops and personal", ["ops", "personal"]],
  ["Planning", ["planning"]],
  ["Releases", ["releases"]],
  ["Support", ["support"]],
] as const;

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
    const group = categories.find(([label]) => label === activeCategory);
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
              <div className="flex items-start gap-3.5 rounded-xl border border-border/60 bg-muted/25 p-3.5">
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

              <section className="grid gap-2 rounded-xl border border-border/60 bg-background/60 p-3.5">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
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
                  <h3 className="text-xs font-semibold text-muted-foreground">
                    {t("Included skills")}
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    {selected.skills.map((skill) => (
                      <span
                        key={skill}
                        className="inline-flex items-center rounded-full border border-border/60 bg-muted/45 px-2.5 py-0.5 font-mono text-2xs text-foreground"
                      >
                        {skill}
                      </span>
                    ))}
                  </div>
                </section>
              )}

              {selected.schedules.length > 0 && (
                <section className="grid gap-1.5">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                    <CalendarClockIcon className="size-3.5" aria-hidden />
                    <span>{t("Paused schedule drafts")}</span>
                  </h3>
                  <ul className="grid gap-1.5">
                    {selected.schedules.map((entry) => (
                      <li
                        key={entry.id}
                        className="rounded-lg border border-border/55 bg-muted/25 px-3 py-2 text-xs text-foreground"
                      >
                        {entry.when} · {entry.what}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-3">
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

              <div className="flex flex-wrap gap-1">
                <button
                  type="button"
                  onClick={() => setActiveCategory("all")}
                  className={cn(
                    "cursor-pointer rounded-full px-2.5 py-1 text-xs font-medium transition-colors",
                    activeCategory === "all"
                      ? "bg-foreground text-background"
                      : "bg-muted/50 text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  {t("All")}
                </button>
                {categories.map(([label]) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => setActiveCategory(label)}
                    className={cn(
                      "cursor-pointer rounded-full px-2.5 py-1 text-xs font-medium transition-colors",
                      activeCategory === label
                        ? "bg-foreground text-background"
                        : "bg-muted/50 text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    {t(label)}
                  </button>
                ))}
              </div>

              {templates.length === 0 && (
                <p className="rounded-xl border border-dashed border-border/70 px-4 py-8 text-center text-sm text-muted-foreground">
                  {t("No matching templates")}
                </p>
              )}

              <div className="grid gap-4">
                {categories.map(([label, cats]) => {
                  const entries = templates.filter((entry) =>
                    cats.some((cat) => cat === entry.category),
                  );
                  return (
                    entries.length > 0 && (
                      <section key={label} className="grid gap-2">
                        <h3 className="px-0.5 text-xs font-semibold text-muted-foreground">
                          {t(label)}
                        </h3>
                        <div className="grid gap-2 sm:grid-cols-2">
                          {entries.map((entry) => (
                            <button
                              type="button"
                              key={entry.id}
                              onClick={() => setSelected(entry)}
                              className="group flex cursor-pointer items-start gap-2.5 rounded-xl border border-border/60 bg-background/60 p-2.5 text-start transition-colors hover:border-border hover:bg-(--glimmer-hover) focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                            >
                              <AssistantAvatar
                                botAvatar={mascotAvatar(entry.mascot)}
                                size="sm"
                                hideStatusDot
                              />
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
