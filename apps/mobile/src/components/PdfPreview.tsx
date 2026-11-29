import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import { WebView } from "react-native-webview";

import { FilePreviewLoading, FilePreviewNotice } from "../features/files/FilePreviewFeedback";
import { webViewDecelerationRate } from "../lib/webViewDecelerationRate";
import { ControlPill } from "./ui/ControlPill";

interface PdfPreviewFailure {
  readonly uri: string;
  readonly attempt: number;
  readonly message: string;
}

export function PdfPreview(props: { readonly uri: string }) {
  const gt = useGT();
  const [attempt, setAttempt] = useState(0);
  const [failure, setFailure] = useState<PdfPreviewFailure | null>(null);
  const error =
    failure !== null && failure.uri === props.uri && failure.attempt === attempt
      ? failure.message
      : null;

  const retry = () => {
    setFailure(null);
    setAttempt((value) => value + 1);
  };

  if (error !== null) {
    return (
      <View className="flex-1 gap-4 bg-card">
        <FilePreviewNotice title={gt("Could not load PDF")}>{error}</FilePreviewNotice>
        <View className="items-center">
          <ControlPill label={gt("Try again")} variant="pill" onPress={retry} />
        </View>
      </View>
    );
  }

  return (
    <View className="flex-1 bg-card">
      <WebView
        key={`${props.uri}:${attempt}`}
        source={{ uri: props.uri }}
        originWhitelist={["*"]}
        automaticallyAdjustContentInsets={false}
        decelerationRate={webViewDecelerationRate}
        contentInsetAdjustmentBehavior="never"
        startInLoadingState
        onError={(event) =>
          setFailure({
            uri: props.uri,
            attempt,
            message: event.nativeEvent.description || gt("The PDF could not be loaded."),
          })
        }
        onHttpError={(event) =>
          setFailure({
            uri: props.uri,
            attempt,
            message: gt("The server returned HTTP {statusCode}.", {
              statusCode: event.nativeEvent.statusCode,
            }),
          })
        }
        onContentProcessDidTerminate={() =>
          setFailure({
            uri: props.uri,
            attempt,
            message: gt("The PDF could not be loaded."),
          })
        }
        renderLoading={() => (
          <FilePreviewLoading message={gt("Loading PDF...")} background="card" />
        )}
        style={{ flex: 1, backgroundColor: "transparent" }}
      />
    </View>
  );
}
