import { CornerDownRightIcon, XIcon } from "lucide-react";

import { Button } from "../components/ui/button";
import { Kbd } from "../components/ui/kbd";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { useErgonomicsText } from "./i18n/ergonomicsText";

interface ComposerGhostTextHintProps {
  readonly suggestion: string | null;
  readonly onAccept: () => void;
  readonly onDismiss: () => void;
}

export function ComposerGhostTextHint({
  suggestion,
  onAccept,
  onDismiss,
}: ComposerGhostTextHintProps) {
  const { t } = useErgonomicsText();

  if (suggestion === null) {
    return null;
  }

  return (
    <div
      data-slot="composer-ghost-text-hint"
      className="mx-3 mt-2 flex items-center gap-1.5 rounded-lg border border-border/50 bg-muted/35 px-2.5 py-1 sm:mx-4"
    >
      <SharedTooltipTrigger
        label={t("Accept ghost suggestion")}
        side="top"
        render={
          <button
            type="button"
            tabIndex={-1}
            aria-label={t("Accept ghost suggestion")}
            onPointerDown={(event) => event.preventDefault()}
            onClick={onAccept}
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left text-xs text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
          />
        }
      >
        <CornerDownRightIcon aria-hidden="true" className="size-3 shrink-0 opacity-75" />
        <span className="sr-only">{t("Ghost text hint label")}:</span>
        <span className="min-w-0 flex-1 truncate">{suggestion}</span>
        <span className="shrink-0">
          <Kbd variant="outline">{t("Accept with Tab")}</Kbd>
        </span>
      </SharedTooltipTrigger>

      <SharedTooltipTrigger
        label={t("Dismiss ghost suggestion")}
        side="top"
        render={
          <Button
            type="button"
            size="icon-micro"
            variant="ghost-muted"
            tabIndex={-1}
            aria-label={t("Dismiss ghost suggestion")}
            onPointerDown={(event) => event.preventDefault()}
            onClick={onDismiss}
          />
        }
      >
        <XIcon aria-hidden="true" />
      </SharedTooltipTrigger>
    </div>
  );
}
