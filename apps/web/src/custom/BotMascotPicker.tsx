import { BOT_MASCOT_IDS, mascotAvatar } from "@t3tools/shared/custom/orca-bot-mascots";
import { MAX_BOT_AVATAR_BYTES, type BotAvatar } from "@t3tools/shared/custom/orca-bot-types";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { cn } from "../lib/utils";
import { getBotMascotUrl } from "./botMascotAssets";
import { useAssistantText } from "./i18n/assistantText";

export function BotMascotPicker({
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
  onUpload?: (image: File) => void;
  customUrl?: string | undefined;
  selectedFile?: File | undefined;
}) {
  const t = useAssistantText();
  return (
    <fieldset disabled={disabled} className="grid gap-2">
      <legend className="mb-2 text-xs font-medium">{t("Bot avatar")}</legend>
      <div className="grid grid-cols-5 gap-1">
        {BOT_MASCOT_IDS.map((id) => {
          const avatar = mascotAvatar(id);
          return (
            <button
              type="button"
              key={id}
              aria-label={t("Mascot {id}", { id })}
              aria-pressed={value === avatar}
              onClick={() => onSelect(avatar)}
              className={cn(
                "grid aspect-square max-h-12 place-items-center rounded-md border",
                value === avatar
                  ? "border-primary bg-primary/10"
                  : "border-transparent hover:bg-muted",
              )}
            >
              <img
                src={getBotMascotUrl(avatar)}
                alt=""
                loading="lazy"
                className="size-8 rounded-md object-cover"
              />
            </button>
          );
        })}
      </div>
      {onUpload && (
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
      )}
      {selectedFile && (
        <p className="break-all text-xs text-muted-foreground">{selectedFile.name}</p>
      )}
      {customUrl && !selectedFile && (
        <div>
          <Button variant="outline" size="sm" type="button" onClick={() => onSelect("custom")}>
            <img src={customUrl} alt="" className="size-5 rounded object-cover" />
            {t("Use uploaded photo")}
          </Button>
        </div>
      )}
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
