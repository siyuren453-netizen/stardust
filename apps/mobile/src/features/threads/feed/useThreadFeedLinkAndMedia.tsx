import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { classifyMarkdownImageSource } from "@t3tools/client-runtime/markdown-images";
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import {
  resolveViewedImageAsset,
  viewedImageMarkdownSource,
} from "@t3tools/client-runtime/work-log/presentation";
import {
  agentWorkingDirectories,
  findAgentDirectoryMatch,
  needsWorkspaceBasenameLookup,
  pickProjectLinkMatch,
  pickWorkspaceLinkMatch,
  WORKSPACE_BASENAME_LOOKUP_LIMIT,
  workspaceLinkLookupQuery,
} from "@t3tools/client-runtime/workspace-basename-lookup";
import { AuthFilesystemReadScope, type EnvironmentId, type ThreadId } from "@t3tools/contracts";
import { formatProviderSkillDisplayName } from "@t3tools/shared/inlineSkills";
import { hostedThreadLink, parseThreadLinkHref } from "@t3tools/shared/threadLinks";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useCallback, useId, useLayoutEffect, useRef, useState } from "react";
import type { ColorValue } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import type { FilePreviewSource } from "../../../components/ui/FilePreviewModal";
import type { VideoPreviewSource } from "../../../components/ui/VideoPreviewModal";
import { copyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import {
  enrichedSkillInstructionsPath,
  enrichedSkillReference,
} from "../../../lib/enrichedLinkPresentation";
import { isPdfFile } from "../../../lib/filePreview";
import {
  normalizeNativeMarkdownUrl,
  resolveMarkdownLinkPresentation,
} from "../../../lib/markdownLinks";
import { markdownFileEmbedLabel, resolveMarkdownMediaPreview } from "../../../lib/markdownMedia";
import type {
  MarkdownImageRenderer,
  SelectableMarkdownSkill,
} from "../../../native/SelectableMarkdownText";
import { enrichedThreadLinkCustomization } from "../../../native/useEnrichedLinkVariants";
import { useMarkdownImageSource } from "../../../native/useMarkdownImageSource";
import { useOpenPullRequest } from "../../../native/useOpenPullRequest";
import { appAtomRegistry } from "../../../state/atom-registry";
import { resolveThreadLink, useEnvironmentPreviewTunnelOff } from "../../../state/entities";
import { environmentProjects, projectEnvironment } from "../../../state/projects";
import { readEnvironmentScope } from "../../../state/session";
import { environmentThreadDetails, environmentThreadShells } from "../../../state/threads";
import { loopbackUrlForDevice } from "../../browser/browserTabs";
import { useOpenLocalPreview } from "../../browser/useOpenLocalPreview";
import {
  fileRoutePathSegments,
  isAbsolutePath,
  resolveFileLinkPath,
  resolveWorkspaceFilePath,
  resolveWorkspaceRelativeFilePath,
} from "../../files/filePath";
import { fileChipClipboardPath, fileChipMenu, resolveFileChipTarget } from "../fileChipMenu";
import type { ThreadContentPresentation } from "../threadContentPresentation";
import { ThreadInlineFilePreview } from "../ThreadInlineFilePreview";
import {
  ThreadMarkdownImage,
  ThreadMarkdownImageUnavailable,
  ThreadMarkdownImageView,
} from "../ThreadMarkdownImage";
import { ThreadMarkdownVideo } from "../ThreadMarkdownVideo";
import { useFileChipShare } from "../useFileChipShare";
import { useOpenThreadLink } from "../useOpenThreadLink";
import { AssistantMarkdownContent } from "./AssistantMarkdownContent";
import type { MarkdownLinkHandlers, MarkdownLinkReply, MarkdownStyleSets } from "./types";

export function useThreadFeedLinkAndMedia(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot?: string | null;
  readonly contentPresentationKind: ThreadContentPresentation["kind"];
  readonly skills?: ReadonlyArray<SelectableMarkdownSkill>;
  readonly markdownStyles: MarkdownStyleSets;
  readonly iconSubtleColor: ColorValue;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const openPullRequest = useOpenPullRequest();
  const openThreadLink = useOpenThreadLink(input.environmentId);
  const openLocalPreview = useOpenLocalPreview();
  const previewTunnelOff = useEnvironmentPreviewTunnelOff(input.environmentId);
  // Without the tunnel, loopback links fall through to the system browser like any other link.
  const deviceLoopbackUrl = (href: string) =>
    previewTunnelOff ? null : loopbackUrlForDevice(href);

  const markdownLinkRequest = useRef<AbortController | null>(null);
  const onInlinePlaybackStart = () => {
    markdownLinkRequest.current?.abort();
  };
  useFocusEffect(useCallback(() => () => markdownLinkRequest.current?.abort(), []));
  // A preview belongs to the thread and presentation it was opened from: a change closes it and
  // aborts a pending lookup.
  const markdownLinkScope = JSON.stringify([
    input.environmentId,
    input.threadId,
    input.contentPresentationKind,
  ]);
  // oxlint-disable-next-line react/exhaustive-effect-dependencies, t3code/no-unreasoned-state-sync -- A scope change (thread or presentation) aborts the pending link lookup opened from the old scope.
  useLayoutEffect(() => () => markdownLinkRequest.current?.abort(), [markdownLinkScope]);
  const [preview, setPreview] = useState<{
    readonly scope: string;
    readonly file: FilePreviewSource | null;
    readonly video: VideoPreviewSource | null;
  } | null>(null);
  if (preview !== null && preview.scope !== markdownLinkScope) setPreview(null);
  const expandedFile = preview?.scope === markdownLinkScope ? preview.file : null;
  const expandedVideo = preview?.scope === markdownLinkScope ? preview.video : null;
  const openPreview = (
    scope: string,
    media: { file: FilePreviewSource } | { video: VideoPreviewSource },
  ) =>
    setPreview((current) => {
      const live = current?.scope === scope ? current : null;
      return {
        scope,
        file: "file" in media ? media.file : (live?.file ?? null),
        video: "video" in media ? media.video : (live?.video ?? null),
      };
    });
  const closeFilePreview = () =>
    setPreview((current) => (current === null ? null : { ...current, file: null }));
  const closeVideoPreview = () =>
    setPreview((current) => (current === null ? null : { ...current, video: null }));
  const onPressPreview = (source: FilePreviewSource) => {
    markdownLinkRequest.current?.abort();
    openPreview(markdownLinkScope, { file: source });
  };
  const fileShareSourceIdentifier = useId();
  const shareFileChip = useFileChipShare(
    input.environmentId,
    input.threadId,
    fileShareSourceIdentifier,
  );

  const openSkillInstructions = (path: string) => {
    void Haptics.selectionAsync();
    navigation.navigate("ThreadFile", {
      environmentId: String(input.environmentId),
      threadId: String(input.threadId),
      path: fileRoutePathSegments(path),
    });
  };
  const resolveLinkedThread = (href: string) => {
    const link = parseThreadLinkHref(href);
    if (!link) return null;
    const resolved = resolveThreadLink(
      (atom) => appAtomRegistry.get(atom),
      link,
      input.environmentId,
    );
    if (resolved !== null || link.environmentId !== null) return resolved;
    // A v1 link names no environment, so it falls back to this message's.
    return scopeThreadRef(input.environmentId, link.threadId);
  };
  // Prefer the thread workspace before looking across projects or in agent directories.
  const findFileLinkTarget = async (
    linkPath: string,
    path: string,
    signal: AbortSignal,
    reply: MarkdownLinkReply | undefined,
  ): Promise<string> => {
    const relativePath = resolveWorkspaceRelativeFilePath(input.workspaceRoot, path);
    if (
      !input.workspaceRoot ||
      !relativePath ||
      /[\\/]$/.test(linkPath) ||
      workspaceLinkLookupQuery(linkPath, input.workspaceRoot) === null ||
      !readEnvironmentScope(input.environmentId, AuthFilesystemReadScope)
    ) {
      return relativePath ?? path;
    }
    const workspaceRoot = input.workspaceRoot;
    const basenameLookup = needsWorkspaceBasenameLookup(relativePath);
    const originalPath = resolveWorkspaceFilePath(workspaceRoot, relativePath);
    const queryOptions = { signal, reportFailure: false, reportDefect: false };
    const searchRoot = (root: string) =>
      executeAtomQuery(
        appAtomRegistry,
        projectEnvironment.searchEntries({
          environmentId: input.environmentId,
          input: {
            cwd: root,
            query: workspaceLinkLookupQuery(relativePath, root) ?? relativePath,
            kind: "file",
            limit: WORKSPACE_BASENAME_LOOKUP_LIMIT,
          },
        }),
        queryOptions,
      ).then((result) => ({
        root,
        entries: result._tag === "Success" ? result.value.entries : [],
      }));
    const metadataOf = (target: string) =>
      executeAtomQuery(
        appAtomRegistry,
        projectEnvironment.fileMetadata({
          environmentId: input.environmentId,
          input: { path: target },
        }),
        queryOptions,
      );
    const lookup = async () => {
      const own = await searchRoot(workspaceRoot);
      let match = pickWorkspaceLinkMatch(relativePath, workspaceRoot, own.entries);
      const otherProject = match === null;
      if (otherProject) {
        const threadProjectId = appAtomRegistry.get(
          environmentThreadShells.threadShellAtom(
            scopeThreadRef(input.environmentId, input.threadId),
          ),
        )?.projectId;
        const otherRoots = appAtomRegistry
          .get(environmentProjects.projectsAtom)
          .flatMap((project) =>
            project.environmentId === input.environmentId &&
            project.id !== threadProjectId &&
            project.workspaceRoot !== workspaceRoot
              ? [project.workspaceRoot]
              : [],
          );
        if (otherRoots.length > 0) {
          const projectSearches = await Promise.all(otherRoots.map(searchRoot));
          match = pickProjectLinkMatch(relativePath, [own, ...projectSearches]);
        }
      }
      if (match === null && reply !== undefined && !signal.aborted) {
        // An unresolved project lookup falls back to the agent's working directories.
        const agentRoots = agentWorkingDirectories(
          appAtomRegistry.get(
            environmentThreadDetails.quietThreadAtom(
              scopeThreadRef(input.environmentId, input.threadId),
            ),
          )?.projection.visibleTurnItems ?? [],
          reply,
        ).filter((root) => root !== workspaceRoot);
        const agentPaths = agentRoots.map((root) => resolveWorkspaceFilePath(root, relativePath));
        if (agentPaths.length === 0) return relativePath;
        const [original, ...found] = await Promise.all(
          [originalPath, ...agentPaths].map(metadataOf),
        );
        if (original?._tag !== "Success" || original.value !== null) return relativePath;
        const index = found.findIndex(
          (result) => result._tag === "Success" && result.value?.kind === "file",
        );
        const literal = agentPaths[index];
        if (literal !== undefined || !basenameLookup) {
          return literal ?? relativePath;
        }
        return (
          (await findAgentDirectoryMatch(relativePath, agentRoots, searchRoot)) ?? relativePath
        );
      }
      if (!match || match === relativePath || signal.aborted) return relativePath;
      const metadata = await metadataOf(originalPath);
      // Another project's file never replaces a thread-local file the search missed.
      return metadata._tag === "Success" &&
        (basenameLookup && !otherProject
          ? metadata.value?.kind !== "directory"
          : metadata.value === null)
        ? match
        : relativePath;
    };
    return lookup().catch(() => relativePath);
  };
  const onMarkdownLinkPress = (
    href: string,
    imageEmbed = false,
    reply?: MarkdownLinkReply,
    withGallery?: (source: FilePreviewSource) => FilePreviewSource,
  ) => {
    markdownLinkRequest.current?.abort();
    const request = new AbortController();
    markdownLinkRequest.current = request;
    const skill = enrichedSkillReference(href, input.skills);
    if (skill) {
      const instructionsPath = enrichedSkillInstructionsPath(skill);
      if (instructionsPath) openSkillInstructions(instructionsPath);
      return;
    }
    // Safari would open the phone's own localhost, so these open on the device by default.
    const deviceUrl = deviceLoopbackUrl(href);
    if (deviceUrl) {
      openLocalPreview(
        { environmentId: String(input.environmentId), threadId: String(input.threadId) },
        deviceUrl,
      );
      return;
    }
    if (parseThreadLinkHref(href)) {
      const target = resolveLinkedThread(href);
      if (target) openThreadLink(target);
      return;
    }
    const media = resolveMarkdownMediaPreview(href, {
      environmentId: input.environmentId,
      threadId: input.threadId,
      workspaceRoot: input.workspaceRoot,
      imageEmbed,
    });
    if (media && media.kind !== "file") {
      void Haptics.selectionAsync();
      const scope = markdownLinkScope;
      const openMediaPreview = () => {
        if (request.signal.aborted) return;
        openPreview(
          scope,
          media.kind === "video"
            ? { video: media.source }
            : { file: withGallery ? withGallery(media.source) : media.source },
        );
      };
      const resource = "resource" in media.source ? media.source.resource : null;
      const mediaPath = resource && "path" in resource ? resource.path : null;
      if (
        typeof mediaPath === "string" &&
        readEnvironmentScope(input.environmentId, AuthFilesystemReadScope)
      ) {
        void executeAtomQuery(
          appAtomRegistry,
          projectEnvironment.fileMetadata({
            environmentId: input.environmentId,
            input: { path: mediaPath },
          }),
          { signal: request.signal, reportFailure: false, reportDefect: false },
        ).then((result) => {
          if (request.signal.aborted) return;
          if (result._tag === "Success" && result.value?.kind === "directory") {
            navigation.navigate("ThreadFile", {
              environmentId: String(input.environmentId),
              threadId: String(input.threadId),
              path: fileRoutePathSegments(mediaPath),
            });
          } else openMediaPreview();
        }, openMediaPreview);
      } else openMediaPreview();
      return;
    }

    const presentation = resolveMarkdownLinkPresentation(href);
    if (presentation.kind === "file") {
      const path = resolveFileLinkPath(input.workspaceRoot, presentation.path);
      if (path === null) return;
      void findFileLinkTarget(presentation.path, path, request.signal, reply).then((target) => {
        if (request.signal.aborted) return;
        void Haptics.selectionAsync();
        navigation.navigate("ThreadFile", {
          environmentId: String(input.environmentId),
          threadId: String(input.threadId),
          path: fileRoutePathSegments(target),
          ...(presentation.line ? { line: String(presentation.line) } : {}),
        });
      });
      return;
    }

    if (presentation.href) {
      if (/^https?:\/\//i.test(presentation.href) && isPdfFile({ name: presentation.href })) {
        openPreview(markdownLinkScope, {
          file: { kind: "pdf", uri: presentation.href, name: "Document.pdf" },
        });
        return;
      }
      void openPullRequest(presentation.href);
    }
  };
  const resolveImageSource = useMarkdownImageSource({
    environmentId: input.environmentId,
    threadId: input.threadId,
    workspaceRoot: input.workspaceRoot ?? null,
  });
  const markdownLinkHandlers: MarkdownLinkHandlers = {
    fileEmbedLabel: (href, standalone) =>
      markdownFileEmbedLabel(
        href,
        {
          environmentId: input.environmentId,
          threadId: input.threadId,
          workspaceRoot: input.workspaceRoot,
        },
        standalone,
      ),
    onLinkPress: (href, reply) => onMarkdownLinkPress(href, false, reply),
    linkCustomization: enrichedThreadLinkCustomization,
    onImagePress: (href, withGallery) => onMarkdownLinkPress(href, true, undefined, withGallery),
    resolveImageSource,
    fileContextMenu: (href) => {
      const skill = enrichedSkillReference(href, input.skills);
      if (skill) {
        return {
          title: formatProviderSkillDisplayName(skill),
          actions: [
            {
              id: "open-skill",
              title: gt("View instructions"),
              disabled: !enrichedSkillInstructionsPath(skill),
            },
            { id: "copy-skill", title: gt("Copy skill") },
          ],
        };
      }
      const thread = resolveLinkedThread(href);
      if (thread) {
        return {
          title:
            appAtomRegistry.get(environmentThreadShells.threadShellAtom(thread))?.title ??
            gt("Thread"),
          actions: [
            { id: "open-thread", title: gt("Open thread") },
            { id: "copy-thread-link", title: gt("Copy link") },
          ],
        };
      }
      // The environment's localhost, which this device can only reach through the tunnel.
      if (deviceLoopbackUrl(href)) {
        return {
          title: href,
          actions: [
            { id: "open-on-device", title: gt("Open on this device") },
            { id: "copy-link", title: gt("Copy link") },
          ],
        };
      }
      const target = resolveFileChipTarget(href, input.workspaceRoot);
      return target ? fileChipMenu(target) : undefined;
    },
    onFileContextMenuAction: (href, actionId, reply) => {
      const skill = enrichedSkillReference(href, input.skills);
      if (skill) {
        const instructionsPath = enrichedSkillInstructionsPath(skill);
        if (actionId === "open-skill" && instructionsPath) openSkillInstructions(instructionsPath);
        else if (actionId === "copy-skill") copyTextWithHaptic(`$${skill.name}`);
        return;
      }
      const thread = resolveLinkedThread(href);
      if (thread) {
        if (actionId === "open-thread") onMarkdownLinkPress(href);
        else if (actionId === "copy-thread-link") copyTextWithHaptic(hostedThreadLink(thread));
        return;
      }
      const deviceUrl = deviceLoopbackUrl(href);
      if (deviceUrl) {
        if (actionId === "open-on-device") {
          markdownLinkRequest.current?.abort();
          openLocalPreview(
            { environmentId: String(input.environmentId), threadId: String(input.threadId) },
            deviceUrl,
          );
        } else if (actionId === "copy-link") copyTextWithHaptic(href);
        return;
      }
      const target = resolveFileChipTarget(href, input.workspaceRoot);
      if (!target) return;
      switch (actionId) {
        case "copy-full-path":
        case "copy-relative-path": {
          const presentation = resolveMarkdownLinkPresentation(href);
          const path =
            presentation.kind === "file"
              ? resolveFileLinkPath(input.workspaceRoot, presentation.path)
              : null;
          if (presentation.kind !== "file" || path === null) return;
          markdownLinkRequest.current?.abort();
          const request = new AbortController();
          markdownLinkRequest.current = request;
          void findFileLinkTarget(presentation.path, path, request.signal, reply).then((found) => {
            if (request.signal.aborted) return;
            const fullPath =
              input.workspaceRoot && !isAbsolutePath(found)
                ? resolveWorkspaceFilePath(input.workspaceRoot, found)
                : found;
            const clipboardPath = fileChipClipboardPath(
              {
                ...target,
                ...(target.fullPath ? { fullPath } : {}),
                ...(target.relativePath
                  ? {
                      relativePath:
                        resolveWorkspaceRelativeFilePath(input.workspaceRoot, fullPath) ??
                        target.relativePath,
                    }
                  : {}),
              },
              actionId,
            );
            if (clipboardPath !== undefined) copyTextWithHaptic(clipboardPath);
          });
          return;
        }
        case "open-file":
          onMarkdownLinkPress(href, false, reply);
          return;
        case "save":
          shareFileChip(target);
          return;
      }
    },
  };
  const renderMarkdownImage: MarkdownImageRenderer = (image) => {
    const media = resolveMarkdownMediaPreview(image.href, {
      environmentId: input.environmentId,
      threadId: input.threadId,
      workspaceRoot: input.workspaceRoot,
      imageEmbed: true,
    });
    if (media?.kind === "video") {
      return (
        <ThreadMarkdownVideo
          key={image.href}
          source={{ ...media.source, name: image.alt ?? media.source.name }}
          onPlaybackStart={onInlinePlaybackStart}
        />
      );
    }
    if (media?.kind === "audio") {
      return (
        <ThreadInlineFilePreview
          key={image.href}
          source={media.source}
          onOpen={() => onMarkdownLinkPress(image.href, true)}
          onPlaybackStart={onInlinePlaybackStart}
        />
      );
    }
    const fileLink = resolveMarkdownLinkPresentation(image.href);
    if (
      (media && (media.kind === "pdf" || media.kind === "document" || media.kind === "file")) ||
      (fileLink.kind === "file" && fileLink.line !== undefined)
    ) {
      const name =
        media?.source.name ?? (fileLink.kind === "file" ? fileLink.label : gt("Open file"));
      return (
        <Text
          accessibilityRole="link"
          accessibilityLabel={gt("Open {name}", { name })}
          onPress={() => onMarkdownLinkPress(image.href, true)}
          style={{
            color: input.markdownStyles.assistant.nativeTextStyle.linkColor,
            fontSize: input.markdownStyles.assistant.nativeTextStyle.fontSize,
            lineHeight: input.markdownStyles.assistant.nativeTextStyle.lineHeight,
          }}
        >
          {name}
        </Text>
      );
    }
    const imageSource = classifyMarkdownImageSource(image.href, input.workspaceRoot ?? null);
    if (imageSource._tag === "Direct") {
      return (
        <ThreadMarkdownImageView
          uri={normalizeNativeMarkdownUrl(imageSource.uri)}
          sourceKey={imageSource.uri}
          format={
            /\.svg(?:[?#]|$)/i.test(imageSource.uri) ||
            imageSource.uri.startsWith("data:image/svg+xml")
              ? "svg"
              : undefined
          }
          unavailable={false}
          alt={image.alt}
          actionsSource={media?.source.actionsSource}
          onPressPreview={onPressPreview}
        />
      );
    }
    if (
      media?.kind !== "image" ||
      !("resource" in media.source) ||
      media.source.resource._tag !== "media-file"
    ) {
      return <ThreadMarkdownImageUnavailable alt={image.alt} />;
    }
    return (
      <ThreadMarkdownImage
        environmentId={media.source.environmentId}
        resource={media.source.resource}
        alt={image.alt}
        srcFragment={media.source.srcFragment}
        actionsSource={media.source.actionsSource}
        onPressPreview={onPressPreview}
      />
    );
  };
  const renderViewedImage: MarkdownImageRenderer = (image) => {
    const viewedImage = resolveViewedImageAsset(image.href, {
      threadId: input.threadId,
      workspaceRoot: input.workspaceRoot,
    });
    const media = viewedImage
      ? resolveMarkdownMediaPreview(viewedImageMarkdownSource(image.href), {
          environmentId: input.environmentId,
          threadId: input.threadId,
          workspaceRoot: input.workspaceRoot,
          imageEmbed: true,
        })
      : null;
    const actionsSource = media?.source.actionsSource;
    return viewedImage ? (
      <ThreadMarkdownImage
        environmentId={input.environmentId}
        resource={viewedImage.resource}
        alt={viewedImage.alt}
        srcFragment={viewedImage.srcFragment}
        actionsSource={
          actionsSource && "resource" in actionsSource
            ? { ...actionsSource, resource: viewedImage.resource }
            : undefined
        }
        onPressPreview={onPressPreview}
      />
    ) : null;
  };
  const renderReasoning = (text: string) => (
    <AssistantMarkdownContent
      markdown={text}
      environmentId={input.environmentId}
      markdownStyles={input.markdownStyles.assistant}
      iconSubtleColor={input.iconSubtleColor}
      linkHandlers={markdownLinkHandlers}
      renderImage={renderMarkdownImage}
      skills={input.skills}
    />
  );

  return {
    fileShareSourceIdentifier,
    expandedFile,
    expandedVideo,
    closeFilePreview,
    closeVideoPreview,
    onPressPreview,
    onInlinePlaybackStart,
    onMarkdownLinkPress,
    markdownLinkHandlers,
    renderMarkdownImage,
    renderViewedImage,
    renderReasoning,
  };
}
