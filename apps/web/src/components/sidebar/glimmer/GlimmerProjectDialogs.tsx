import type { SidebarProjectGroupingMode } from "@t3tools/contracts";
import { useUiText } from "~/i18n/useUiText";
import { isCompositionKey } from "../../../lib/keyboardComposition";
import type { SidebarProjectGroupMember } from "../../../sidebarProjectGrouping";
import { Button } from "../../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../ui/dialog";
import { Input } from "../../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { PROJECT_GROUPING_MODE_LABELS, projectGroupingModeDescription } from "./sidebarHelpers";

export interface GlimmerProjectDialogsProps {
  projectRenameTarget: SidebarProjectGroupMember | null;
  projectRenameTitle: string;
  setProjectRenameTitle: (title: string) => void;
  canRenameProject: boolean;
  closeProjectRenameDialog: () => void;
  submitProjectRename: () => Promise<void>;
  projectGroupingTarget: SidebarProjectGroupMember | null;
  projectGroupingSelection: SidebarProjectGroupingMode | "inherit";
  setProjectGroupingSelection: (selection: SidebarProjectGroupingMode | "inherit") => void;
  globalProjectGroupingMode: SidebarProjectGroupingMode;
  closeProjectGroupingDialog: () => void;
  saveProjectGroupingPreference: () => void;
}

export function GlimmerProjectDialogs({
  projectRenameTarget,
  projectRenameTitle,
  setProjectRenameTitle,
  canRenameProject,
  closeProjectRenameDialog,
  submitProjectRename,
  projectGroupingTarget,
  projectGroupingSelection,
  setProjectGroupingSelection,
  globalProjectGroupingMode,
  closeProjectGroupingDialog,
  saveProjectGroupingPreference,
}: GlimmerProjectDialogsProps) {
  const uiText = useUiText();

  return (
    <>
      <Dialog
        open={projectRenameTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            closeProjectRenameDialog();
          }
        }}
      >
        <DialogPopup className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{uiText("Rename project")}</DialogTitle>
            <DialogDescription>
              {projectRenameTarget
                ? uiText("Update the title for {0}.", { "0": projectRenameTarget.workspaceRoot })
                : uiText("Update the project title.")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="grid gap-1.5">
              <span className="text-xs font-medium text-foreground">{uiText("Project title")}</span>
              <Input
                aria-label={uiText("Project title")}
                disabled={!canRenameProject}
                value={projectRenameTitle}
                onChange={(event) => setProjectRenameTitle(event.target.value)}
                onKeyDown={(event) => {
                  if (isCompositionKey(event)) return;
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void submitProjectRename();
                  }
                }}
              />
            </div>
            {projectRenameTarget?.environmentLabel ? (
              <p className="text-xs text-muted-foreground">
                {uiText("Environment:")}
                {projectRenameTarget.environmentLabel}
              </p>
            ) : null}
            {!canRenameProject ? (
              <p className="text-xs text-muted-foreground">
                {uiText("This connection cannot change projects.")}
              </p>
            ) : null}
          </DialogPanel>
          <DialogFooter>
            <Button variant="outline" onClick={closeProjectRenameDialog}>
              {uiText("Cancel")}
            </Button>
            <Button disabled={!canRenameProject} onClick={() => void submitProjectRename()}>
              {uiText("Save")}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
      <Dialog
        open={projectGroupingTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            closeProjectGroupingDialog();
          }
        }}
      >
        <DialogPopup className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{uiText("Project grouping")}</DialogTitle>
            <DialogDescription>
              {projectGroupingTarget
                ? uiText("Choose how {0} should be grouped in the sidebar.", {
                    "0": projectGroupingTarget.workspaceRoot,
                  })
                : uiText("Choose how this project should be grouped in the sidebar.")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="grid gap-1.5">
              <span className="text-xs font-medium text-foreground">{uiText("Grouping rule")}</span>
              <Select
                value={projectGroupingSelection}
                onValueChange={(value) => {
                  if (
                    value === "inherit" ||
                    value === "repository" ||
                    value === "repository_path" ||
                    value === "separate"
                  ) {
                    setProjectGroupingSelection(value);
                  }
                }}
              >
                <SelectTrigger className="w-full" aria-label={uiText("Project grouping rule")}>
                  <SelectValue>
                    {projectGroupingSelection === "inherit"
                      ? uiText("Use global default ({0})", {
                          "0": PROJECT_GROUPING_MODE_LABELS[globalProjectGroupingMode],
                        })
                      : PROJECT_GROUPING_MODE_LABELS[projectGroupingSelection]}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  <SelectItem hideIndicator value="inherit">
                    {uiText("Use global default")}
                  </SelectItem>
                  <SelectItem hideIndicator value="repository">
                    {PROJECT_GROUPING_MODE_LABELS.repository}
                  </SelectItem>
                  <SelectItem hideIndicator value="repository_path">
                    {PROJECT_GROUPING_MODE_LABELS.repository_path}
                  </SelectItem>
                  <SelectItem hideIndicator value="separate">
                    {PROJECT_GROUPING_MODE_LABELS.separate}
                  </SelectItem>
                </SelectPopup>
              </Select>
            </div>
            <p className="text-xs text-muted-foreground">
              {projectGroupingSelection === "inherit"
                ? projectGroupingModeDescription(globalProjectGroupingMode)
                : projectGroupingModeDescription(projectGroupingSelection)}
            </p>
          </DialogPanel>
          <DialogFooter>
            <Button variant="outline" onClick={closeProjectGroupingDialog}>
              {uiText("Cancel")}
            </Button>
            <Button onClick={saveProjectGroupingPreference}>{uiText("Save")}</Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </>
  );
}
