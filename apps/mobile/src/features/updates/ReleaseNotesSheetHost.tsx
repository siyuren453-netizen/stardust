import {
  normalizeGlimmerVersion,
  resolvePendingGlimmerReleaseNotes,
  resolveVisibleGlimmerReleaseNotes,
  splitGlimmerReleaseNoteLead,
  tokenizeGlimmerReleaseNoteInline,
  type GlimmerReleaseNoteEntry,
} from "@t3tools/shared/glimmerReleaseNotes";
import Constants from "expo-constants";
import { T, useGT, Var } from "gt-react-native";
import { Fragment, useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Sheet } from "../../components/ui/Sheet";
import { useLaunchSplashHomeRowsPending } from "../home/home-launch-splash";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { closeMobileReleaseNotes, useMobileReleaseNotesState } from "./mobileReleaseNotes";

const FULLWIDTH_COLON = "\uFF1A";

function ReleaseNoteInlineText({ text }: { readonly text: string }) {
  const parts = tokenizeGlimmerReleaseNoteInline(text);
  return (
    <>
      {parts.map((part) =>
        part.kind === "code" ? (
          <Text key={`${part.kind}-${part.offset}`} className="font-mono text-xs text-foreground">
            {part.value}
          </Text>
        ) : part.kind === "bold" ? (
          <Text key={`${part.kind}-${part.offset}`} className="font-t3-medium text-foreground">
            {part.value}
          </Text>
        ) : (
          <Fragment key={`${part.kind}-${part.offset}`}>{part.value}</Fragment>
        ),
      )}
    </>
  );
}

function ReleaseNoteEntrySection({
  entry,
  showVersionHeader,
  showDivider,
}: {
  readonly entry: GlimmerReleaseNoteEntry;
  readonly showVersionHeader: boolean;
  readonly showDivider: boolean;
}) {
  return (
    <View className={showDivider ? "gap-3 border-t border-border-subtle pt-4" : "gap-3"}>
      {showVersionHeader ? (
        <View className="flex-row items-center gap-2">
          <View className="rounded-md bg-subtle-strong px-2 py-0.5">
            <Text className="font-mono text-xs font-t3-medium text-foreground">
              {`v${entry.version}`}
            </Text>
          </View>
          {entry.date ? <Text className="text-xs text-foreground-muted">{entry.date}</Text> : null}
        </View>
      ) : null}

      <View className="gap-3.5">
        {entry.sections.map((section) => (
          <View key={`${entry.version}-${section.heading || "general"}`} className="gap-2">
            {section.heading ? (
              <Text className="text-xs font-t3-medium text-foreground-muted">
                {section.heading}
              </Text>
            ) : null}
            <View className="gap-2.5">
              {section.items.map((item) => {
                const { lead, body } = splitGlimmerReleaseNoteLead(item);
                return (
                  <View
                    key={`${entry.version}-${section.heading}-${item}`}
                    className="flex-row items-start gap-2.5"
                  >
                    <View className="mt-2 h-1.5 w-1.5 rounded-full bg-primary" />
                    <Text className="flex-1 text-sm leading-6 text-foreground">
                      {lead ? (
                        <>
                          <Text className="font-t3-medium text-foreground">
                            <ReleaseNoteInlineText text={lead} />
                          </Text>
                          {FULLWIDTH_COLON}
                          <Text className="text-foreground-secondary">
                            <ReleaseNoteInlineText text={body} />
                          </Text>
                        </>
                      ) : (
                        <ReleaseNoteInlineText text={body} />
                      )}
                    </Text>
                  </View>
                );
              })}
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

export function ReleaseNotesSheetHost() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const storeState = useMobileReleaseNotesState();
  const { isReady } = useAppearancePreferences();
  const homeRowsPending = useLaunchSplashHomeRowsPending();
  const [showEarlier, setShowEarlier] = useState(false);

  const activeVersion = normalizeGlimmerVersion(Constants.expoConfig?.version ?? null);
  const pendingEntries = resolvePendingGlimmerReleaseNotes({
    currentVersion: activeVersion,
    lastSeenVersion: storeState.lastSeenVersion,
    entries: storeState.entries,
  });
  const allVisibleEntries = resolveVisibleGlimmerReleaseNotes({
    currentVersion: activeVersion,
    entries: storeState.entries,
  });

  const isAutoOpen =
    storeState.loaded &&
    storeState.autoOpenAllowed &&
    isReady &&
    !homeRowsPending &&
    pendingEntries.length > 0;
  const isOpen = storeState.manualOpen || isAutoOpen;

  if (!isOpen) return null;

  const isUpgradeAnnouncement = isAutoOpen && !storeState.manualOpen;
  const primaryEntries = isUpgradeAnnouncement
    ? pendingEntries
    : allVisibleEntries.length > 0
      ? [allVisibleEntries[0]!]
      : [];
  const displayedEntries = showEarlier ? allVisibleEntries : primaryEntries;
  const latestEntry = displayedEntries[0] ?? null;
  const hasEarlierEntries = allVisibleEntries.length > primaryEntries.length;
  const showEntryHeaders = displayedEntries.length > 1;

  const handleClose = () => {
    setShowEarlier(false);
    closeMobileReleaseNotes(activeVersion ?? latestEntry?.version ?? null);
  };

  const sheetTitle =
    isUpgradeAnnouncement && latestEntry
      ? gt("Updated to v{version}", { version: latestEntry.version })
      : gt("What's new");

  return (
    <Sheet title={sheetTitle} onClose={handleClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          gap: 16,
          paddingHorizontal: 20,
          paddingTop: 12,
          paddingBottom: Math.max(24, insets.bottom + 16),
        }}
      >
        {latestEntry ? (
          <View className="gap-1.5">
            <View className="flex-row items-center gap-2">
              <View className="rounded-full bg-primary/15 px-2.5 py-0.5">
                <Text className="font-mono text-xs font-t3-medium text-primary-text">
                  {`v${latestEntry.version}`}
                </Text>
              </View>
              {latestEntry.date ? (
                <Text className="text-xs text-foreground-muted">{latestEntry.date}</Text>
              ) : null}
            </View>
            <Text className="text-sm text-foreground-secondary">
              {isUpgradeAnnouncement && primaryEntries.length > 1 ? (
                <T>
                  Highlights from your last <Var>{primaryEntries.length}</Var> updates.
                </T>
              ) : isUpgradeAnnouncement ? (
                <T>Here is what changed in this update.</T>
              ) : (
                <T>Recent improvements and fixes in this version.</T>
              )}
            </Text>
          </View>
        ) : null}

        {displayedEntries.length > 0 ? (
          <View className="gap-4">
            {displayedEntries.map((entry, index) => (
              <ReleaseNoteEntrySection
                key={entry.version}
                entry={entry}
                showVersionHeader={showEntryHeaders && index > 0}
                showDivider={index > 0}
              />
            ))}
          </View>
        ) : (
          <Text className="text-sm text-foreground-secondary">
            <T>No release notes are available for this build yet.</T>
          </Text>
        )}

        <View className="gap-2.5 pt-2">
          {hasEarlierEntries ? (
            <Button
              label={showEarlier ? gt("Latest only") : gt("Earlier versions")}
              tone="secondary"
              fullWidth
              size="compact"
              onPress={() => setShowEarlier((current) => !current)}
            />
          ) : null}
          <Button
            label={isUpgradeAnnouncement ? gt("Got it") : gt("Done")}
            tone="primary"
            fullWidth
            onPress={handleClose}
          />
        </View>
      </ScrollView>
    </Sheet>
  );
}
