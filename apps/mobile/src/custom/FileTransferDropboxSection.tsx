import { useGT } from "gt-react-native";
import { View } from "react-native";
import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { Notice } from "../components/ui/Notice";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { getGlimmerDepthTokens } from "../lib/glimmerDepthSurface";
import type { useFileTransferScreenHeaderContent } from "./FileTransferScreenHeader";
import type { useFileTransferScreenData } from "./useFileTransferScreenData";

function InboxEmpty({ loading }: { loading: boolean }) {
  const gt = useGT();
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const tokens = getGlimmerDepthTokens(themeAppearance, themeVariables);

  if (loading) {
    return (
      <View
        style={{ alignItems: "center", justifyContent: "center", paddingVertical: 36, gap: 10 }}
      >
        <AppActivityIndicator color={tokens.t2} />
      </View>
    );
  }

  return (
    <View
      style={{
        marginTop: 4,
        borderRadius: 18,
        backgroundColor: tokens.surfaceCard,
        paddingHorizontal: 22,
        paddingVertical: 28,
        alignItems: "center",
        gap: 8,
      }}
    >
      <View
        style={{
          width: 42,
          height: 42,
          borderRadius: 13,
          backgroundColor: tokens.surfaceSubtle,
          alignItems: "center",
          justifyContent: "center",
          marginBottom: 2,
        }}
      >
        <SymbolView
          name="arrow.left.arrow.right"
          size={18}
          tintColor={tokens.t2}
          type="monochrome"
        />
      </View>
      <AppText style={{ fontSize: 15, fontWeight: "600", color: tokens.t1, textAlign: "center" }}>
        {gt("No transfers yet")}
      </AppText>
      <AppText
        style={{
          fontSize: 13,
          lineHeight: 19,
          color: tokens.t3,
          textAlign: "center",
          maxWidth: 260,
        }}
      >
        {gt("Upload a file or send a text snippet to sync between your phone and computer.")}
      </AppText>
    </View>
  );
}

export function fileTransferDropboxSectionContent({
  sharedTopHeader,
  currentSync,
  initialLoading,
}: Pick<ReturnType<typeof useFileTransferScreenData>, "currentSync" | "initialLoading"> & {
  readonly sharedTopHeader: ReturnType<
    typeof useFileTransferScreenHeaderContent
  >["sharedTopHeader"];
}) {
  return {
    dropboxHeaderElement: (
      <View className="gap-2">
        {sharedTopHeader}
        {currentSync?.error ? (
          <Notice message={currentSync.error} tone="danger" icon="exclamationmark.triangle" />
        ) : null}
      </View>
    ),
    dropboxEmptyElement: currentSync?.error ? null : <InboxEmpty loading={initialLoading} />,
  };
}
