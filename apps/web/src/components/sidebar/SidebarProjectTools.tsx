import { uiText } from "../../i18n";
import { useState, type ReactNode } from "react";
import { setProjectToolsInline, useProjectToolsInline } from "../../sidebarProjectFirst";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { HistorySyncButton } from "./HistorySyncButton";

interface ProjectToolsProps {
  openArchivedHistory: () => void;
  stickyProjects: ReactNode;
}

function ArchivedHistoryActions({
  openArchivedHistory,
  onDone,
}: {
  openArchivedHistory: () => void;
  onDone: () => void;
}) {
  return (
    <div className="flex flex-col items-start gap-1">
      <Button
        size="xs"
        variant="ghost-muted"
        onClick={() => {
          onDone();
          openArchivedHistory();
        }}
      >
        {uiText("Archived threads")}
      </Button>
      <HistorySyncButton />
    </div>
  );
}

/** The inline row above the project list, shown only when the user pins it there. */
export function SidebarProjectTools({ openArchivedHistory, stickyProjects }: ProjectToolsProps) {
  const inline = useProjectToolsInline();
  const [open, setOpen] = useState(false);
  if (!inline) return null;
  return (
    <div className="mb-1 flex items-center gap-1 px-2">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger render={<Button size="xs" variant="ghost-muted" />}>
          {uiText("History and archives")}
        </PopoverTrigger>
        <PopoverPopup side="right" align="start" width="sm" padding="compact">
          <div className="flex items-center justify-between gap-2">
            <PopoverTitle>{uiText("History and archives")}</PopoverTitle>
            <Button
              size="xs"
              variant="ghost-muted"
              aria-pressed={inline}
              onClick={() => setProjectToolsInline(!inline)}
            >
              {inline ? uiText("Unpin") : uiText("Pin")}
            </Button>
          </div>
          <div className="mt-2">
            <ArchivedHistoryActions
              openArchivedHistory={openArchivedHistory}
              onDone={() => setOpen(false)}
            />
          </div>
        </PopoverPopup>
      </Popover>
      <Popover>
        <PopoverTrigger render={<Button size="xs" variant="ghost-muted" />}>
          {uiText("Project tools")}
        </PopoverTrigger>
        <PopoverPopup side="right" align="start" width="sm" padding="compact">
          <PopoverTitle>{uiText("Project tools")}</PopoverTitle>
          <div className="mt-2">{stickyProjects}</div>
        </PopoverPopup>
      </Popover>
    </div>
  );
}
