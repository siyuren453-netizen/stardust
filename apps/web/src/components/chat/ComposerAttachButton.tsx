import { MicIcon, PaperclipIcon, PlusIcon } from "lucide-react";
import { useGT } from "gt-react";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { useUiText } from "~/i18n/useUiText";
import "./composerV9.css";

export function ComposerAttachButton({
  onOpenPicker,
  onStartVoice,
  voiceDisabled = false,
  disabled = false,
}: {
  readonly onOpenPicker: () => void;
  readonly onStartVoice?: (() => void) | undefined;
  readonly voiceDisabled?: boolean;
  readonly disabled?: boolean;
}) {
  const gt = useGT();
  const uiText = useUiText();
  const label = gt("Add file");

  if (onStartVoice) {
    return (
      <Menu>
        <MenuTrigger
          render={
            <button
              type="button"
              data-composer-attach-btn="true"
              disabled={disabled}
              onPointerDown={(event) => event.preventDefault()}
              aria-label={label}
              className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs text-(--a-t2) transition-colors hover:bg-(--a-bg-hover) hover:text-(--a-t1) disabled:opacity-45"
            />
          }
        >
          <PlusIcon aria-hidden className="size-3.5 shrink-0" strokeWidth={1.8} />
          <span>{label}</span>
        </MenuTrigger>
        <MenuPopup align="start" side="top" width="content">
          <MenuItem onClick={onOpenPicker}>
            <PaperclipIcon aria-hidden className="size-3.5" />
            <span>{uiText("Upload file or image")}</span>
          </MenuItem>
          <MenuItem disabled={voiceDisabled} onClick={onStartVoice}>
            <MicIcon aria-hidden className="size-3.5" />
            <span>{gt("Voice input")}</span>
          </MenuItem>
        </MenuPopup>
      </Menu>
    );
  }

  return (
    <button
      type="button"
      data-composer-attach-btn="true"
      disabled={disabled}
      onPointerDown={(event) => event.preventDefault()}
      onClick={onOpenPicker}
      aria-label={label}
      className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs text-(--a-t2) transition-colors hover:bg-(--a-bg-hover) hover:text-(--a-t1) disabled:opacity-45"
    >
      <PlusIcon aria-hidden className="size-3.5 shrink-0" strokeWidth={1.8} />
      <span>{label}</span>
    </button>
  );
}
