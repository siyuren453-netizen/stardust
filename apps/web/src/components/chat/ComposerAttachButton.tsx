import { CheckIcon, MicIcon, PaperclipIcon, PlusIcon } from "lucide-react";
import { useGT } from "gt-react";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { useUiText } from "~/i18n/useUiText";
import "./composerV9.css";

export interface ComposerAttachExtraItem {
  readonly id: string;
  readonly label: string;
  readonly checked?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  readonly onSelect: () => void;
}

export function ComposerAttachButton({
  onOpenPicker,
  onStartVoice,
  voiceDisabled = false,
  disabled = false,
  extraItems,
}: {
  readonly onOpenPicker: () => void;
  readonly onStartVoice?: (() => void) | undefined;
  readonly voiceDisabled?: boolean;
  readonly disabled?: boolean;
  readonly extraItems?: readonly ComposerAttachExtraItem[] | undefined;
}) {
  const gt = useGT();
  const uiText = useUiText();
  const label = gt("Add file");
  const hasMenu = Boolean(onStartVoice || (extraItems && extraItems.length > 0));

  if (hasMenu) {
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
          {onStartVoice ? (
            <MenuItem disabled={voiceDisabled} onClick={onStartVoice}>
              <MicIcon aria-hidden className="size-3.5" />
              <span>{gt("Voice input")}</span>
            </MenuItem>
          ) : null}
          {extraItems && extraItems.length > 0 ? (
            <>
              <MenuSeparator />
              {extraItems.map((item) => (
                <MenuItem key={item.id} disabled={item.disabled} onClick={item.onSelect}>
                  <CheckIcon
                    aria-hidden
                    className={item.checked ? "size-3.5 opacity-100" : "size-3.5 opacity-0"}
                  />
                  <span>{item.label}</span>
                </MenuItem>
              ))}
            </>
          ) : null}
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
