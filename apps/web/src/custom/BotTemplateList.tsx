import { mascotAvatar } from "@t3tools/shared/custom/orca-bot-mascots";
import type { BotTemplate } from "@t3tools/shared/custom/orca-bot-templates";
import { AssistantAvatar } from "./AssistantAvatar";
import { useAssistantLocale, useAssistantText } from "./i18n/assistantText";

export const BOT_TEMPLATE_CATEGORIES = [
  ["Coding", ["coding"]],
  ["Ops and personal", ["ops", "personal"]],
  ["Planning", ["planning"]],
  ["Releases", ["releases"]],
  ["Support", ["support"]],
] as const;

export function BotTemplateFilters({
  category,
  onSelect,
}: {
  category: string;
  onSelect: (category: string) => void;
}) {
  const t = useAssistantText();
  const filter = (id: string, label: string) => (
    <button
      key={id}
      type="button"
      aria-pressed={category === id}
      onClick={() => onSelect(id)}
      className="min-h-7 cursor-pointer rounded-md px-2 text-xs text-muted-foreground outline-none transition-colors hover:bg-(--glimmer-hover) hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-pressed:bg-(--glimmer-seg-on) aria-pressed:font-medium aria-pressed:text-foreground"
    >
      {label}
    </button>
  );
  return (
    <div className="flex flex-wrap gap-0.5">
      {filter("all", t("All"))}
      {BOT_TEMPLATE_CATEGORIES.map(([label]) => filter(label, t(label)))}
    </div>
  );
}

export function BotTemplateList({
  entries,
  onSelect,
}: {
  entries: readonly BotTemplate[];
  onSelect: (entry: BotTemplate) => void;
}) {
  const zh = useAssistantLocale() === "zh";
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-1">
      {entries.map((entry) => (
        <button
          type="button"
          key={entry.id}
          onClick={() => onSelect(entry)}
          className="flex min-w-0 cursor-pointer items-start gap-2.5 rounded-xl p-2.5 text-start outline-none transition-colors hover:bg-(--glimmer-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <AssistantAvatar botAvatar={mascotAvatar(entry.mascot)} size="sm" hideStatusDot />
          <span className="grid min-w-0 flex-1 gap-1">
            <span className="truncate text-stardust-body font-medium text-foreground">
              {zh ? entry.nameZh : entry.name}
            </span>
            <span className="line-clamp-2 wrap-anywhere text-xs leading-relaxed text-muted-foreground">
              {zh ? entry.descriptionZh : entry.line}
            </span>
          </span>
        </button>
      ))}
    </div>
  );
}
