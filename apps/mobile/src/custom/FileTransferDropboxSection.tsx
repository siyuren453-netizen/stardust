import { useGT } from "gt-react-native";
import { View } from "react-native";
import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { AppText } from "../components/ui/AppText";
import { Notice } from "../components/ui/Notice";
import type { fileTransferScreenHeaderContent } from "./FileTransferScreenHeader";
import type { useFileTransferScreenData } from "./useFileTransferScreenData";

function InboxEmpty({ loading }: { loading: boolean }) {
  const gt = useGT();
  return (
    <View className="items-center gap-2 py-8">
      {loading ? (
        <AppActivityIndicator />
      ) : (
        <AppText className="text-sm text-foreground-muted">{gt("No transfers yet")}</AppText>
      )}
    </View>
  );
}

export function fileTransferDropboxSectionContent({
  sharedTopHeader,
  currentSync,
  initialLoading,
}: Pick<ReturnType<typeof useFileTransferScreenData>, "currentSync" | "initialLoading"> & {
  readonly sharedTopHeader: ReturnType<typeof fileTransferScreenHeaderContent>["sharedTopHeader"];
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
    dropboxEmptyElement: <InboxEmpty loading={initialLoading} />,
  };
}
