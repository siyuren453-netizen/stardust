import type { ResolvedKeybindingsConfig } from "@t3tools/contracts";
import { useGT } from "gt-react";
import type { RefObject } from "react";
import { shortcutLabelForCommand } from "../../../keybindings";
import { ComposerCommandMenu, type ComposerCommandItem } from "../ComposerCommandMenu";
import {
  ComposerCommandMenuLayer,
  DeferredComposerCommandMenuLayer,
} from "../ComposerCommandMenuLayer";
import { ComposerStashMenu } from "../ComposerStashMenu";
import type { useComposerStash } from "../useComposerStash";

export interface ComposerCommandOverlaysProps {
  readonly composerFormRef: RefObject<HTMLFormElement | null>;
  readonly composerMenuAnchor: HTMLDivElement | null;
  readonly isStashMenuOpen: boolean;
  readonly composerMenuOpen: boolean;
  readonly stashQueue: ReturnType<typeof useComposerStash>["stashQueue"];
  readonly keybindings: ResolvedKeybindingsConfig;
  readonly terminalOpen: boolean;
  readonly onRestoreStashEntry: ReturnType<typeof useComposerStash>["restoreStashEntryStable"];
  readonly onDeleteStashEntry: ReturnType<typeof useComposerStash>["deleteStashEntryStable"];
  readonly onCloseStashMenu: () => void;
  readonly composerSuggestionsVisible: boolean;
  readonly composerSuggestionListId: string;
  readonly composerMenuItems: ComposerCommandItem[];
  readonly resolvedTheme: "light" | "dark";
  readonly isComposerMenuLoading: boolean;
  readonly composerTriggerKind: Parameters<typeof ComposerCommandMenu>[0]["triggerKind"];
  readonly composerMenuEmptyState: string;
  readonly activeComposerMenuItemId: string | null;
  readonly onHighlightedItemChange: (itemId: string | null) => void;
  readonly onSelectItem: (item: ComposerCommandItem) => void;
}

export function ComposerCommandOverlays({
  composerFormRef,
  ...props
}: ComposerCommandOverlaysProps) {
  const gt = useGT();
  return (
    <>
      {props.isStashMenuOpen && !props.composerMenuOpen ? (
        <ComposerCommandMenuLayer anchor={props.composerMenuAnchor} canOverflowTop>
          <ComposerStashMenu
            composerFormRef={composerFormRef}
            entries={props.stashQueue}
            stashShortcutLabel={shortcutLabelForCommand(props.keybindings, "composer.stash", {
              context: {
                terminalFocus: false,
                terminalOpen: props.terminalOpen,
                modelPickerOpen: false,
              },
            })}
            onRestore={props.onRestoreStashEntry}
            onDelete={props.onDeleteStashEntry}
            onClose={props.onCloseStashMenu}
          />
        </ComposerCommandMenuLayer>
      ) : null}

      <div role="status" aria-atomic="true" className="sr-only">
        {props.composerSuggestionsVisible && props.composerMenuItems.length === 0
          ? props.isComposerMenuLoading
            ? props.composerTriggerKind === "pull-request"
              ? gt("Finding pull request...")
              : props.composerTriggerKind === "skill" ||
                  props.composerTriggerKind === "slash-command"
                ? gt("Searching workspace skills...")
                : gt("Searching workspace files...")
            : props.composerMenuEmptyState
          : ""}
      </div>
      <DeferredComposerCommandMenuLayer
        open={props.composerSuggestionsVisible}
        anchor={props.composerMenuAnchor}
      >
        <ComposerCommandMenu
          listId={props.composerSuggestionListId}
          items={props.composerMenuItems}
          resolvedTheme={props.resolvedTheme}
          isLoading={props.isComposerMenuLoading}
          triggerKind={props.composerTriggerKind}
          emptyStateText={props.composerMenuEmptyState}
          activeItemId={props.activeComposerMenuItemId}
          onHighlightedItemChange={props.onHighlightedItemChange}
          onSelect={props.onSelectItem}
        />
      </DeferredComposerCommandMenuLayer>
    </>
  );
}
