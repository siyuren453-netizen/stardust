import {
  type SidebarProjectSortOrder,
  type SidebarThreadSortOrder,
  type SidebarThreadPreviewCount,
} from "@t3tools/contracts/settings";
import { ArrowUpDownIcon } from "lucide-react";
import { useUiText } from "~/i18n/useUiText";
import type { SidebarGrouping } from "../../../sidebarProjectFirst";
import { Button } from "../../ui/button";
import {
  Menu,
  MenuGroup,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "../../ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";

export function ProjectSortMenu({
  grouping,
  onGroupingChange,
  projectSortOrder: _projectSortOrder,
  threadSortOrder: _threadSortOrder,
  onProjectSortOrderChange: _onProjectSortOrderChange,
  onThreadSortOrderChange: _onThreadSortOrderChange,
  threadPreviewCount: _threadPreviewCount = 5 as SidebarThreadPreviewCount,
  onThreadPreviewCountChange: _onThreadPreviewCountChange = () => {},
}: {
  grouping: SidebarGrouping;
  onGroupingChange: (grouping: SidebarGrouping) => void;
  projectSortOrder: SidebarProjectSortOrder;
  threadSortOrder: SidebarThreadSortOrder;
  onProjectSortOrderChange: (sortOrder: SidebarProjectSortOrder) => void;
  onThreadSortOrderChange: (sortOrder: SidebarThreadSortOrder) => void;
  threadPreviewCount?: SidebarThreadPreviewCount;
  onThreadPreviewCountChange?: (count: SidebarThreadPreviewCount) => void;
}) {
  const uiText = useUiText();
  return (
    <Menu>
      <Tooltip>
        <TooltipTrigger
          render={
            <MenuTrigger
              render={
                <Button
                  size="icon-sm"
                  variant="ghost-muted"
                  aria-label={uiText("Sidebar options")}
                />
              }
            />
          }
        >
          <ArrowUpDownIcon className="size-3.5" />
        </TooltipTrigger>
        <TooltipPopup side="right">{uiText("Sidebar options")}</TooltipPopup>
      </Tooltip>
      <MenuPopup align="end" side="bottom">
        <MenuGroup>
          <div className="px-2 py-1 sm:text-xs font-medium text-muted-foreground">
            {uiText("Group by")}
          </div>
          <MenuRadioGroup
            value={grouping}
            onValueChange={(value) => onGroupingChange(value as SidebarGrouping)}
          >
            <MenuRadioItem value="category">{uiText("By category")}</MenuRadioItem>
            <MenuRadioItem value="project">{uiText("By project")}</MenuRadioItem>
            <MenuRadioItem value="model">{uiText("By model")}</MenuRadioItem>
          </MenuRadioGroup>
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
}
