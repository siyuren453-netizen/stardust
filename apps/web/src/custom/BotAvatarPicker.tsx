import { mascotAvatar } from "@t3tools/shared/custom/orca-bot-mascots";
import { MAX_BOT_AVATAR_BYTES, type BotAvatar } from "@t3tools/shared/custom/orca-bot-types";
import { useGT } from "gt-react";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { useAssistantText } from "./i18n/assistantText";

// The host keeps a picture id for every assistant; any id other than "custom" shows the line icon.
const ICON_AVATAR = mascotAvatar("A1");

/** Lets an assistant show an uploaded photo in place of its line icon, and go back. */
export function BotAvatarPicker({
  value,
  disabled,
  onSelect,
  onUpload,
  customUrl,
  selectedFile,
}: {
  value?: BotAvatar | undefined;
  disabled?: boolean;
  onSelect: (avatar: BotAvatar) => void;
  onUpload: (image: File) => void;
  customUrl?: string | undefined;
  selectedFile?: File | undefined;
}) {
  const t = useAssistantText();
  const gt = useGT();
  return (
    <fieldset disabled={disabled} className="grid min-w-0 gap-2">
      <legend className="mb-2 text-xs font-medium">{t("Bot avatar")}</legend>
      <label className="grid gap-1 text-xs">
        {t("Upload a photo")}
        <Input
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          onChange={(event) => {
            const image = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (image) onUpload(image);
          }}
        />
      </label>
      {selectedFile && (
        <p className="break-all text-xs text-muted-foreground">{selectedFile.name}</p>
      )}
      {value === "custom" ? (
        <div>
          <Button variant="outline" size="sm" type="button" onClick={() => onSelect(ICON_AVATAR)}>
            {gt("Use the icon instead")}
          </Button>
        </div>
      ) : customUrl ? (
        <div>
          <Button variant="outline" size="sm" type="button" onClick={() => onSelect("custom")}>
            <img src={customUrl} alt="" className="size-5 rounded-full object-cover" />
            {t("Use uploaded photo")}
          </Button>
        </div>
      ) : null}
    </fieldset>
  );
}

export function validBotAvatarFile(file: File) {
  return (
    file.size > 0 &&
    file.size <= MAX_BOT_AVATAR_BYTES &&
    ["image/png", "image/jpeg", "image/webp", "image/gif"].includes(file.type)
  );
}
