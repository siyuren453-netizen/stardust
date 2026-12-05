import { useGT } from "gt-react-native";
import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import {
  EnvironmentId,
  ThreadId,
  type ChatAttachment,
  type ChatFileAttachment,
} from "@t3tools/contracts";
import { imageMimeType } from "@t3tools/shared/image";
import { videoMimeType } from "@t3tools/shared/video";
import { Image as ExpoImage } from "expo-image";
import { useRef } from "react";
import { Pressable, View } from "react-native";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { type VideoPreviewSource } from "../../components/ui/VideoPreviewModal";
import { m } from "../../i18n/messages";
import { assetImageSource } from "../../lib/assetImageSource";
import { cn } from "../../lib/cn";
import { isPdfFile } from "../../lib/filePreview";
import {
  filePreviewSourceIdentifier,
  remoteAttachmentImageSource,
} from "../../lib/filePreviewGallery";
import { attachmentVideoPreviewSource } from "../../lib/videoPreviewSource";
import { useAssetUrl, useRefreshAssetUrl } from "../../state/assets";

function isAssistantImageAttachment(attachment: ChatAttachment): boolean {
  return attachment.type === "image" || imageMimeType(attachment) !== null;
}

function AssistantAttachmentImage(props: {
  readonly environmentId: EnvironmentId;
  readonly attachment: ChatAttachment;
  readonly onPressPreview: (source: FilePreviewSource) => void;
}) {
  const gt = useGT();
  const previewSource = remoteAttachmentImageSource(
    props.environmentId,
    props.attachment.id,
    props.attachment,
  );
  const { resource } = previewSource;
  const sourceIdentifier = filePreviewSourceIdentifier(previewSource);
  const uri = useAssetUrl(props.environmentId, resource);
  const refreshAssetUrl = useRefreshAssetUrl(props.environmentId, resource);
  const retriedRef = useRef(false);
  const source = uri !== null ? assetImageSource(props.environmentId, resource, uri) : null;

  if (source === null) {
    return (
      <View className="h-[156px] w-[220px] items-center justify-center rounded-2xl border border-border-subtle bg-subtle">
        <AppActivityIndicator />
      </View>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt("Preview image {name}", { name: props.attachment.name })}
      onPress={() => props.onPressPreview({ ...previewSource, sourceIdentifier })}
      className="overflow-hidden rounded-2xl border border-border-subtle bg-subtle active:opacity-80"
    >
      <ExpoImage
        source={source}
        contentFit="cover"
        style={{ width: 220, height: 156 }}
        onLoad={() => {
          retriedRef.current = false;
        }}
        onError={() => {
          if (retriedRef.current) return;
          retriedRef.current = true;
          void refreshAssetUrl();
        }}
      />
    </Pressable>
  );
}

function AssistantAttachmentFile(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly attachment: ChatFileAttachment;
  readonly alignEnd: boolean;
  readonly onPressPreview: (source: FilePreviewSource) => void;
  readonly onPressVideo: (source: VideoPreviewSource) => void;
  readonly onOpenAttachment: (attachment: ChatFileAttachment) => void;
}) {
  const gt = useGT();
  const { attachment } = props;
  const isPdf = isPdfFile(attachment);
  const isVideo = videoMimeType(attachment) !== null;
  const sizeLabel = formatAttachmentSize(attachment.sizeBytes, m);
  const sourceIdentifier = `assistant-file:${attachment.id}`;

  const handlePress = () => {
    if (isPdf) {
      props.onPressPreview({
        kind: "pdf",
        name: attachment.name,
        environmentId: props.environmentId,
        resource: {
          _tag: "attachment",
          attachmentId: attachment.id,
          fileName: attachment.name,
          mimeType: "application/pdf",
        },
        sourceIdentifier,
      });
      return;
    }
    if (isVideo) {
      props.onPressVideo(
        attachmentVideoPreviewSource(props.environmentId, attachment, sourceIdentifier),
      );
      return;
    }
    props.onOpenAttachment(attachment);
  };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt("Open attachment {name}", { name: attachment.name })}
      onPress={handlePress}
      className={cn(
        "flex-row items-center gap-2.5 rounded-2xl border border-border-subtle bg-card px-3 py-2 active:opacity-75",
        props.alignEnd && "self-end",
      )}
    >
      <View className="h-8 w-8 items-center justify-center rounded-xl bg-subtle">
        <SymbolView
          name={isVideo ? "play" : isPdf ? "doc.text" : "doc"}
          size={15}
          tintColorClassName="accent-foreground"
        />
      </View>
      <View className="min-w-0 max-w-[196px] gap-0.5">
        <AppText textRole="caption" numberOfLines={1} className="font-t3-medium text-foreground">
          {attachment.name}
        </AppText>
        <AppText textRole="micro" className="text-foreground-muted">
          {sizeLabel}
        </AppText>
      </View>
    </Pressable>
  );
}

export function AssistantMessageAttachments(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly alignEnd: boolean;
  readonly onPressPreview: (source: FilePreviewSource) => void;
  readonly onPressVideo: (source: VideoPreviewSource) => void;
  readonly onOpenAttachment: (attachment: ChatFileAttachment) => void;
}) {
  if (props.attachments.length === 0) return null;
  const images = props.attachments.filter(isAssistantImageAttachment);
  const files = props.attachments.filter(
    (attachment): attachment is ChatFileAttachment =>
      attachment.type === "file" && !isAssistantImageAttachment(attachment),
  );
  return (
    <View className={cn("gap-2", props.alignEnd ? "items-end" : "items-start")}>
      {images.map((attachment) => (
        <AssistantAttachmentImage
          key={attachment.id}
          environmentId={props.environmentId}
          attachment={attachment}
          onPressPreview={props.onPressPreview}
        />
      ))}
      {files.map((attachment) => (
        <AssistantAttachmentFile
          key={attachment.id}
          environmentId={props.environmentId}
          threadId={props.threadId}
          attachment={attachment}
          alignEnd={props.alignEnd}
          onPressPreview={props.onPressPreview}
          onPressVideo={props.onPressVideo}
          onOpenAttachment={props.onOpenAttachment}
        />
      ))}
    </View>
  );
}
