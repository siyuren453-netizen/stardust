import { PaperclipIcon } from "lucide-react";
import { useUiText } from "~/i18n/useUiText";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import "./composerV9.css";

export function ComposerAttachButton({
  onOpenPicker,
  disabled = false,
}: {
  readonly onOpenPicker: () => void;
  readonly disabled?: boolean;
}) {
  const uiText = useUiText();
  const ariaLabel = uiText("Add attachment");
  const tooltipLabel = uiText("Upload file or image");

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            data-v9-sf-btn="attach"
            data-composer-attach-btn="true"
            disabled={disabled}
            onPointerDown={(event) => event.preventDefault()}
            onClick={onOpenPicker}
            aria-label={ariaLabel}
          />
        }
      >
        <PaperclipIcon aria-hidden className="size-3.5" strokeWidth={1.8} />
      </TooltipTrigger>
      <TooltipPopup side="top">{tooltipLabel}</TooltipPopup>
    </Tooltip>
  );
}
