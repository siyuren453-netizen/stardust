import { FilterIcon, XIcon } from "lucide-react";

import { Button } from "../components/ui/button";
import { useQuietThreadShells } from "../state/entities";
import { summarizePersonalActiveThreads } from "./activeThreadStatus";
import { useCustomText } from "./i18n/customText";
import { setActiveOnlyFilter, usePersonalPreferences } from "./personalPreferences";

export function SidebarPersonalDeck() {
  const { activeOnlyFilter } = usePersonalPreferences();
  return activeOnlyFilter ? <ActivePersonalDeck /> : null;
}

function ActivePersonalDeck() {
  const t = useCustomText();
  const threads = useQuietThreadShells();

  const summary = summarizePersonalActiveThreads(threads);

  return (
    <div
      data-slot="sidebar-personal-deck"
      className="mt-1.5 flex items-center justify-between gap-1.5 rounded-lg bg-(--shell-selected-row) px-2 py-1 text-xs text-sidebar-foreground"
    >
      <span className="flex min-w-0 items-center gap-1.5 truncate">
        <FilterIcon className="size-3 shrink-0 text-(--sidebar-icon-color)" aria-hidden />
        <span className="truncate">{t("Active threads only")}</span>
        <span className="shrink-0 text-2xs tabular-nums text-sidebar-muted-foreground">
          {summary.totalCount}
        </span>
      </span>
      <Button
        size="icon-micro"
        variant="ghost-muted"
        aria-label={t("Close active threads filter")}
        onClick={() => setActiveOnlyFilter(false)}
      >
        <XIcon />
      </Button>
    </div>
  );
}
