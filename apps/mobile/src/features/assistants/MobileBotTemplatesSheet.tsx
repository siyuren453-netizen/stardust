import { useGT, useLocale } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { mascotAvatar } from "@t3tools/shared/custom/orca-bot-mascots";
import type { BotTemplate } from "@t3tools/shared/custom/orca-bot-templates";
import { AppText } from "../../components/ui/AppText";
import { SettingsSection } from "../settings/components/SettingsSection";
import { SymbolView } from "../../components/ui/AppSymbol";
import { MobileBotAvatar } from "../../custom/AssistantHubPanel";
import { BotAction, BotError, BotField, BotSection, BotSheet } from "./MobileBotSheetControls";
import { searchMobileBotTemplates } from "./mobileBotProvisioning";

export function MobileBotTemplatesSheet(props: {
  onClose: () => void;
  onCreate: (template: BotTemplate, name: string) => Promise<void>;
}) {
  const gt = useGT();
  const chinese = useLocale().startsWith("zh");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<BotTemplate | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const labels = {
    coding: gt("Coding"),
    releases: gt("Releases"),
    support: gt("Support"),
    planning: gt("Planning"),
    ops: gt("Operations and personal"),
  };
  const groups = searchMobileBotTemplates(query).filter((group) => group.templates.length > 0);
  const name = (template: BotTemplate) => (chinese ? template.nameZh : template.name);
  const description = (template: BotTemplate) => (chinese ? template.descriptionZh : template.line);

  return (
    <BotSheet
      title={selected ? name(selected) : gt("24 Bot templates")}
      onClose={props.onClose}
      busy={busy}
    >
      <BotError error={error} />
      {selected ? (
        <>
          <View className="flex-row items-center gap-3">
            <MobileBotAvatar avatar={mascotAvatar(selected.mascot)} size={48} />
            <AppText className="flex-1 text-foreground">{description(selected)}</AppText>
          </View>
          <BotSection title={gt("SOUL.md")}>
            <AppText selectable className="text-foreground-secondary">
              {selected.soul}
            </AppText>
          </BotSection>
          {selected.skills.length ? (
            <BotSection title={gt("Skills")}>
              <AppText className="text-foreground-secondary">{selected.skills.join(", ")}</AppText>
            </BotSection>
          ) : null}
          {selected.schedules.length ? (
            <BotSection title={gt("Scheduled drafts")}>
              {selected.schedules.map((schedule) => (
                <AppText key={schedule.id} className="text-foreground-secondary">
                  {schedule.when} · {schedule.what}
                </AppText>
              ))}
            </BotSection>
          ) : null}
          <BotAction
            label={gt("Create Bot")}
            selected
            disabled={busy}
            onPress={() => {
              setBusy(true);
              setError(null);
              void props.onCreate(selected, name(selected)).catch((cause: unknown) => {
                setError(String(cause instanceof Error ? cause.message : cause));
                setBusy(false);
              });
            }}
          />
          <BotAction
            label={gt("Browse templates")}
            disabled={busy}
            onPress={() => {
              setSelected(null);
              setError(null);
            }}
          />
        </>
      ) : (
        <>
          <BotField label={gt("Search templates")} value={query} change={setQuery} />
          {groups.length === 0 ? <AppText>{gt("No matching templates")}</AppText> : null}
          {groups.map(({ category, templates }) => (
            <SettingsSection
              key={category}
              title={labels[category]}
              showDividers
              dividerInsetLeft={62}
            >
              {templates.map((template) => (
                <Pressable
                  key={template.id}
                  accessibilityRole="button"
                  className="min-h-14 flex-row items-center gap-3 px-3.5 py-2.5 active:opacity-65"
                  onPress={() => setSelected(template)}
                >
                  <MobileBotAvatar avatar={mascotAvatar(template.mascot)} size={36} />
                  <View className="min-w-0 flex-1 gap-0.5">
                    <AppText className="font-t3-medium text-base text-foreground">
                      {name(template)}
                    </AppText>
                    <AppText numberOfLines={2} className="text-sm text-foreground-secondary">
                      {description(template)}
                    </AppText>
                  </View>
                  <SymbolView
                    name="chevron.right"
                    size={12}
                    tintColorClassName="accent-icon-muted"
                  />
                </Pressable>
              ))}
            </SettingsSection>
          ))}
        </>
      )}
    </BotSheet>
  );
}
