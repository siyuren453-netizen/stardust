import { useState } from "react";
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
import { Input } from "../components/ui/input";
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
  const [selected, setSelected] = useState<BotTemplate>();
  const [setup, setSetup] = useState(false);
  const templates = BOT_TEMPLATES.filter((template) =>
    [template.name, template.nameZh, template.line, template.descriptionZh].some((text) =>
      text.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
    ),
  );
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
              <p>{zh ? selected.descriptionZh : selected.line}</p>
              <div>
                <h3 className="font-semibold">{t("Example conversation")}</h3>
                <p className="mt-1">{selected.firstChat}</p>
                {selected.example.map((line) => (
                  <p key={line} className="text-muted-foreground">
                    {line}
                  </p>
                ))}
              </div>
              {selected.skills.length > 0 && (
                <p>
                  {t("Included skills")} · {selected.skills.join(", ")}
                </p>
              )}
              {selected.schedules.length > 0 && (
                <section>
                  <h3 className="font-semibold">{t("Paused schedule drafts")}</h3>
                  <ul>
                    {selected.schedules.map((entry) => (
                      <li key={entry.id}>
                        {entry.when} · {entry.what}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              <div className="flex justify-between gap-2">
                <Button variant="ghost" onClick={() => setSelected(undefined)}>
                  {t("Back to templates")}
                </Button>
                <Button onClick={() => setSetup(true)}>{t("Use template")}</Button>
              </div>
            </div>
          </DialogPanel>
        ) : (
          <DialogPanel>
            <div className="grid gap-4">
              <Input
                aria-label={t("Search templates")}
                placeholder={t("Search templates")}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              {templates.length === 0 && (
                <p className="text-sm text-muted-foreground">{t("No matching templates")}</p>
              )}
              {categories.map(([label, cats]) => {
                const entries = templates.filter((entry) =>
                  cats.some((cat) => cat === entry.category),
                );
                return (
                  entries.length > 0 && (
                    <section key={label} className="grid gap-1">
                      <h3 className="text-xs font-semibold text-muted-foreground">{t(label)}</h3>
                      {entries.map((entry) => (
                        <button
                          type="button"
                          key={entry.id}
                          onClick={() => setSelected(entry)}
                          className="flex items-center gap-2 rounded-md px-2 py-1.5 text-start hover:bg-muted"
                        >
                          <AssistantAvatar botAvatar={mascotAvatar(entry.mascot)} size="sm" />
                          <span className="grid min-w-0 gap-0.5">
                            <span className="text-sm font-medium">
                              {zh ? entry.nameZh : entry.name}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              {zh ? entry.descriptionZh : entry.line}
                            </span>
                          </span>
                        </button>
                      ))}
                    </section>
                  )
                );
              })}
            </div>
          </DialogPanel>
        )}
      </DialogPopup>
    </Dialog>
  );
}
