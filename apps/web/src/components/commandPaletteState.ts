import type { CommandPaletteLinkedThreads } from "../commandPaletteBus";
import type { DraftId } from "../composerDraftStore";

export type SearchOverlayMode = "command" | "files" | "content";

export type CommandPaletteOpenIntent =
  | { readonly kind: "new-thread-in" | "change-theme" }
  | {
      readonly kind: "add-project";
      /** The draft a project is being picked for; one with user content moves to it. */
      readonly draftId?: DraftId;
    }
  | {
      readonly kind: "search";
      readonly query: string;
      readonly linkedThreads?: CommandPaletteLinkedThreads;
    };

export interface CommandPaletteReturnContext {
  readonly query: string;
  readonly linkedThreadSearch: Extract<
    CommandPaletteOpenIntent,
    {
      readonly kind: "search";
    }
  > | null;
}

export interface CommandPaletteUiState {
  readonly open: boolean;
  readonly mode: SearchOverlayMode;
  /** What the current palette session opened to; read once when the palette view mounts. */
  readonly openIntent: CommandPaletteOpenIntent | null;
  /** Bumped by every intent so an open palette starts over from the new one. */
  readonly session: number;
  readonly parentSearch?: CommandPaletteReturnContext;
  readonly restoredSearch?: CommandPaletteReturnContext;
}

export type CommandPaletteUiAction =
  | {
      readonly _tag: "SetOpen";
      readonly open: boolean;
    }
  | {
      readonly _tag: "ToggleMode";
      readonly mode: SearchOverlayMode;
    }
  | {
      readonly _tag: "OpenSearch";
      readonly query: string;
      readonly linkedThreads?: CommandPaletteLinkedThreads;
    }
  | { readonly _tag: "OpenAddProject"; readonly draftId?: DraftId }
  | { readonly _tag: "OpenNewThreadIn" }
  | { readonly _tag: "OpenChangeTheme" }
  | {
      readonly _tag: "OpenChildSearch";
      readonly mode: "files" | "content";
      readonly context: CommandPaletteReturnContext;
    }
  | {
      readonly _tag: "BackToCommand";
    };

export function reduceCommandPaletteUiState(
  state: CommandPaletteUiState,
  action: CommandPaletteUiAction,
): CommandPaletteUiState {
  const { session } = state;
  const openWithIntent = (openIntent: CommandPaletteOpenIntent): CommandPaletteUiState => ({
    open: true,
    mode: "command",
    openIntent,
    session: session + 1,
  });
  switch (action._tag) {
    case "SetOpen":
      return action.open
        ? { open: true, mode: "command", openIntent: state.openIntent, session }
        : { open: false, mode: state.mode, openIntent: null, session };
    case "ToggleMode":
      return state.open && state.mode === action.mode
        ? { open: false, mode: state.mode, openIntent: null, session }
        : { open: true, mode: action.mode, openIntent: null, session };
    case "OpenChildSearch":
      return {
        open: true,
        mode: action.mode,
        openIntent: null,
        session,
        parentSearch: action.context,
      };
    case "BackToCommand":
      return state.open && state.mode !== "command"
        ? {
            open: true,
            mode: "command",
            openIntent: null,
            session,
            ...(state.parentSearch ? { restoredSearch: state.parentSearch } : {}),
          }
        : state;
    case "OpenSearch":
      return openWithIntent({
        kind: "search",
        query: action.query,
        ...(action.linkedThreads ? { linkedThreads: action.linkedThreads } : {}),
      });
    case "OpenAddProject":
      return openWithIntent({
        kind: "add-project",
        ...(action.draftId ? { draftId: action.draftId } : {}),
      });
    case "OpenNewThreadIn":
      return openWithIntent({ kind: "new-thread-in" });
    case "OpenChangeTheme":
      return openWithIntent({ kind: "change-theme" });
  }
}

const OVERLAY_MODE_BY_COMMAND = {
  "commandPalette.toggle": "command",
  "filePicker.toggle": "files",
  "projectSearch.toggle": "content",
} as const satisfies Partial<Record<string, SearchOverlayMode>>;

export function overlayModeForCommand(command: string | null): SearchOverlayMode | null {
  if (command === null) return null;
  return command in OVERLAY_MODE_BY_COMMAND
    ? OVERLAY_MODE_BY_COMMAND[command as keyof typeof OVERLAY_MODE_BY_COMMAND]
    : null;
}
