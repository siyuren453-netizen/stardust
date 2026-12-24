import {
  ASSISTANT_CITATION_MAX_TEXT_LENGTH,
  type AssistantCitation,
  type EnvironmentId,
} from "@t3tools/contracts";
import type { CodexArtifactTemplate } from "@t3tools/shared/codexArtifactTemplates";
import { codexArtifactTemplatePresentationLabel } from "@t3tools/shared/codexArtifactTemplatesCopy";
import {
  renderCodexInlineDirectivesAsMarkdown,
  splitCodexArtifactTemplateMarkdown,
} from "@t3tools/shared/codexMarkdownDirectives";
import { textDirection } from "@t3tools/shared/textDirection";
import { hasThreadLinks } from "@t3tools/shared/threadLinks";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { Fragment, memo, useMemo, useState, type ReactNode } from "react";
import { type ColorValue, Pressable, ScrollView, View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import * as Dialog from "../../../components/ui/Dialog";
import { useFilePreviewGallery } from "../../../components/ui/FilePreviewGallery";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListSection } from "../../../components/ui/ListSection";
import { Sheet } from "../../../components/ui/Sheet";
import { useFormattingLocale } from "../../../i18n/I18nProvider";
import { collectMobileAssistantTextSelectors } from "../../../lib/assistantCitationSelection";
import { splitMarkdownDetails } from "../../../lib/markdownDetails";
import {
  markdownReferenceDefinitions,
  withReferenceDefinitions,
} from "../../../lib/markdownDocument";
import { useStableCallback } from "../../../lib/useStableCallback";
import {
  SelectableMarkdownText,
  type MarkdownImageRenderer,
  type NativeMarkdownTextStyle,
  type SelectableMarkdownSkill,
} from "../../../native/SelectableMarkdownText";
import { withChipIcon } from "../../../native/useEnrichedLinkVariants";
import { useLiveThreadLinkLabels, useThreadChipIcons } from "../../../state/entities";
import { useModelMentions } from "../../../state/model-mentions";
import { useLinkedEnvironments } from "../../../state/peerLinks";
import {
  createStreamingMarkdownCache,
  splitStreamingMarkdownWithCache,
} from "../streamingMarkdownCache";
import { usePacedStreamingText } from "../streamingTextPacer";
import { ThreadDisclosureChevron } from "../thread-work-log";
import {
  linkedThreadEnvironmentIds,
  type MarkdownLinkHandlers,
  type MarkdownLinkReply,
  type MarkdownStyleSet,
} from "./types";

const ARTIFACT_TEMPLATE_SYMBOL_BY_KIND: Record<
  CodexArtifactTemplate["artifactKind"],
  AppSymbolName
> = {
  document: "doc.text",
  presentation: "chart.bar.xaxis",
  spreadsheet: "chart.bar.xaxis",
  site: "safari",
  "google-docs": "doc.text",
  "google-slides": "chart.bar.xaxis",
  "google-sheets": "chart.bar.xaxis",
  image: "camera",
  email: "text.bubble",
  slack: "text.bubble",
};

function ArtifactTemplateCard(props: {
  readonly template: CodexArtifactTemplate;
  readonly onUse?: ((template: CodexArtifactTemplate) => void) | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const direction = textDirection(props.template.displayName);
  return (
    <View
      className="my-2 min-w-0 flex-row items-center gap-3 rounded-2xl bg-card px-3 py-3"
      style={direction ? { direction } : undefined}
    >
      <View className="h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-subtle">
        <SymbolView
          name={ARTIFACT_TEMPLATE_SYMBOL_BY_KIND[props.template.artifactKind]}
          size={20}
          tintColorClassName="accent-foreground-muted"
          type="monochrome"
        />
      </View>
      <View className="min-w-0 flex-1">
        <Text className="font-t3-semibold text-sm text-foreground" numberOfLines={2}>
          {props.template.displayName}
        </Text>
        <Text className="text-xs text-foreground-muted">
          {codexArtifactTemplatePresentationLabel(props.template.artifactKind, messages)}
        </Text>
      </View>
      {props.onUse ? (
        <Button
          label={gt("Use template")}
          tone="secondary"
          accessibilityLabel={gt("Use {name} template", { name: props.template.displayName })}
          onPress={() => props.onUse?.(props.template)}
        />
      ) : null}
    </View>
  );
}

const AssistantMarkdownTextBlock = memo(function AssistantMarkdownTextBlock(props: {
  readonly markdown: string;
  readonly citationPath: string;
  readonly onCiteText?: ((text: string, path: string) => void) | undefined;
  readonly textStyle: NativeMarkdownTextStyle;
  readonly linkHandlers: MarkdownLinkHandlers;
  readonly renderImage: MarkdownImageRenderer;
  readonly skills?: ReadonlyArray<SelectableMarkdownSkill> | undefined;
  readonly models: ReturnType<typeof useModelMentions>;
}) {
  return (
    <SelectableMarkdownText
      markdown={props.markdown}
      skills={props.skills}
      models={props.models}
      textStyle={{
        ...props.textStyle,
        lineHeight: Math.max(
          props.textStyle.lineHeight,
          Math.round(props.textStyle.fontSize * 1.55),
        ),
      }}
      onCiteText={
        props.onCiteText ? (text) => props.onCiteText?.(text, props.citationPath) : undefined
      }
      {...props.linkHandlers}
      renderImage={props.renderImage}
    />
  );
});

export const AssistantMarkdownContent = memo(function AssistantMarkdownContent(props: {
  readonly markdown: string;
  readonly streaming?: boolean | undefined;
  readonly reduceMotion?: boolean | undefined;
  readonly environmentId: EnvironmentId;
  readonly citationSource?: Pick<AssistantCitation, "threadId" | "messageId">;
  readonly onCiteAssistantText?: (citation: AssistantCitation) => void;
  readonly markdownStyles: MarkdownStyleSet;
  readonly iconSubtleColor: ColorValue;
  readonly linkHandlers: MarkdownLinkHandlers;
  readonly reply?: MarkdownLinkReply | undefined;
  readonly onUseArtifactTemplate?: ((template: CodexArtifactTemplate) => void) | undefined;
  readonly renderImage: MarkdownImageRenderer;
  readonly skills?: ReadonlyArray<SelectableMarkdownSkill> | undefined;
}) {
  const formattingLocale = useFormattingLocale();
  const gt = useGT();
  const resolvedLiveMarkdown = useLiveThreadLinkLabels(
    props.markdown,
    props.environmentId,
    useLinkedEnvironments(
      hasThreadLinks(props.markdown) ? props.environmentId : null,
      linkedThreadEnvironmentIds(props.markdown, props.environmentId),
    ),
  );
  const { text: liveMarkdown, isStreamingOrDraining } = usePacedStreamingText(
    resolvedLiveMarkdown,
    Boolean(props.streaming),
    Boolean(props.reduceMotion),
  );
  const [quoteSelection, setQuoteSelection] = useState<{
    markdown: string;
    selectors: ReturnType<typeof collectMobileAssistantTextSelectors>;
  } | null>(null);
  if (quoteSelection !== null && quoteSelection.markdown !== liveMarkdown) setQuoteSelection(null);
  const quoteChoices = quoteSelection?.selectors ?? [];
  const cite = ({ selector }: (typeof quoteChoices)[number]) => {
    if (!props.citationSource || !props.onCiteAssistantText) return;
    setQuoteSelection(null);
    props.onCiteAssistantText({
      version: 1,
      environmentId: props.environmentId,
      ...props.citationSource,
      ...selector,
    });
  };
  const models = useModelMentions(props.environmentId, props.markdown);
  const threadIcons = useThreadChipIcons(props.environmentId, liveMarkdown);
  const withGallery = useFilePreviewGallery();
  const onImagePress = props.linkHandlers.onImagePress;
  const handleImagePress = useStableCallback((href: string) => {
    onImagePress?.(href, withGallery);
  });
  const handleLinkPress = useStableCallback((href: string) => {
    props.linkHandlers.onLinkPress(href, props.reply);
  });
  const handleFileContextMenuAction = useStableCallback((href: string, actionId: string) => {
    props.linkHandlers.onFileContextMenuAction(href, actionId, props.reply);
  });
  const handleCiteText = useStableCallback((text: string, path: string) => {
    if (!text.trim()) return;
    if (text.length > ASSISTANT_CITATION_MAX_TEXT_LENGTH) {
      Dialog.alert(
        gt("Quote is too long"),
        gt("Select up to {max} characters to cite.", {
          max: ASSISTANT_CITATION_MAX_TEXT_LENGTH.toLocaleString(formattingLocale),
        }),
      );
      return;
    }
    const selectors = collectMobileAssistantTextSelectors(liveMarkdown, path, text);
    if (selectors.length === 0) {
      Dialog.alert(
        gt("Unable to locate quote"),
        gt("Select more surrounding text to cite its source accurately."),
      );
      return;
    }
    if (selectors.length === 1) cite(selectors[0]!);
    else setQuoteSelection({ markdown: liveMarkdown, selectors });
  });
  const linkHandlers: MarkdownLinkHandlers = {
    ...props.linkHandlers,
    ...(onImagePress ? { onImagePress: handleImagePress } : {}),
    onLinkPress: handleLinkPress,
    onFileContextMenuAction: handleFileContextMenuAction,
    linkCustomization:
      threadIcons.size === 0
        ? props.linkHandlers.linkCustomization
        : (href) =>
            withChipIcon(props.linkHandlers.linkCustomization?.(href), threadIcons.get(href)),
  };

  return (
    <>
      <AssistantMarkdownBlocks
        markdown={liveMarkdown}
        streaming={isStreamingOrDraining}
        onCiteText={props.onCiteAssistantText && props.citationSource ? handleCiteText : undefined}
        markdownStyles={props.markdownStyles}
        iconSubtleColor={props.iconSubtleColor}
        linkHandlers={linkHandlers}
        onUseArtifactTemplate={props.onUseArtifactTemplate}
        renderImage={props.renderImage}
        skills={props.skills}
        models={models}
      />
      {quoteChoices.length > 0 && props.onCiteAssistantText ? (
        <Sheet title={gt("Choose quote source")} onClose={() => setQuoteSelection(null)}>
          <ScrollView
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={{ padding: 20 }}
          >
            <ListSection
              title={gt("This text appears more than once. Choose the passage you selected.")}
            >
              {quoteChoices.map((choice) => (
                <ListActionRow
                  key={choice.selector.start}
                  label={gt("Occurrence {index} of {count}", {
                    index: choice.index + 1,
                    count: choice.count,
                  })}
                  description={`${choice.selector.prefix}${choice.selector.text}${choice.selector.suffix}`}
                  onPress={() => cite(choice)}
                />
              ))}
            </ListSection>
          </ScrollView>
        </Sheet>
      ) : null}
    </>
  );
});

// Folds split first, so an artifact card inside a fold stays inside it.
function AssistantMarkdownBlocks(props: {
  readonly markdown: string;
  readonly streaming?: boolean | undefined;
  readonly citationPath?: string;
  readonly onCiteText?: (text: string, path: string) => void;
  /** The reply's reference definitions, passed down by the enclosing fold. */
  readonly definitions?: ReadonlyArray<string> | undefined;
  readonly markdownStyles: MarkdownStyleSet;
  readonly iconSubtleColor: ColorValue;
  readonly linkHandlers: MarkdownLinkHandlers;
  readonly onUseArtifactTemplate?: ((template: CodexArtifactTemplate) => void) | undefined;
  readonly renderImage: MarkdownImageRenderer;
  readonly skills?: ReadonlyArray<SelectableMarkdownSkill> | undefined;
  readonly models: ReturnType<typeof useModelMentions>;
}) {
  const m = useMessages();
  const [streamingCache] = useState(createStreamingMarkdownCache);
  const { blocks, definitions } = useMemo(() => {
    const blocks = splitMarkdownDetails(props.markdown, m).map((block) =>
      block.kind === "details"
        ? block
        : { ...block, segments: splitCodexArtifactTemplateMarkdown(block.markdown) },
    );
    const [first] = blocks;
    // A reply rendered as one document resolves its own references; skip the extra parse.
    const whole = blocks.length === 1 && first?.kind === "markdown" && first.segments.length === 1;
    return {
      blocks,
      definitions: props.definitions ?? (whole ? [] : markdownReferenceDefinitions(props.markdown)),
    };
  }, [m, props.markdown, props.definitions]);
  return blocks.map((block, blockIndex) => {
    if (block.kind === "details") {
      return (
        <MarkdownDetailsFold
          key={`details:${block.sourceOffset}`}
          summary={block.summary}
          initiallyOpen={block.open}
          iconSubtleColor={props.iconSubtleColor}
        >
          <AssistantMarkdownBlocks
            {...props}
            markdown={block.body}
            definitions={definitions}
            citationPath={`${props.citationPath ?? ""}${blockIndex}/`}
          />
        </MarkdownDetailsFold>
      );
    }
    return block.segments.map((segment, segmentIndex) => {
      const offset = block.sourceOffset + segment.sourceOffset;
      if (segment.kind === "artifact-template") {
        return (
          <ArtifactTemplateCard
            key={`artifact-template:${offset}`}
            template={segment.template}
            onUse={props.onUseArtifactTemplate}
          />
        );
      }
      if (segment.markdown.trim().length === 0) return null;
      const citationPath = `${props.citationPath ?? ""}${blockIndex}:${segmentIndex}`;
      if (props.streaming) {
        const split = splitStreamingMarkdownWithCache(
          streamingCache,
          `markdown:${offset}`,
          segment.markdown,
        );
        if (split.stableChunks.length > 0) {
          return (
            <Fragment key={`streaming:${offset}`}>
              {split.stableChunks.map((chunk) => (
                <AssistantMarkdownTextBlock
                  key={`streaming-chunk:${offset}:${chunk.id}`}
                  markdown={renderCodexInlineDirectivesAsMarkdown(
                    withReferenceDefinitions(chunk.markdown, definitions),
                  )}
                  citationPath={citationPath}
                  onCiteText={props.onCiteText}
                  textStyle={props.markdownStyles.nativeTextStyle}
                  linkHandlers={props.linkHandlers}
                  renderImage={props.renderImage}
                  skills={props.skills}
                  models={props.models}
                />
              ))}
              {split.tail.trim().length > 0 ? (
                <AssistantMarkdownTextBlock
                  key={`streaming-tail:${offset}`}
                  markdown={renderCodexInlineDirectivesAsMarkdown(
                    withReferenceDefinitions(split.tail, definitions),
                  )}
                  citationPath={citationPath}
                  onCiteText={props.onCiteText}
                  textStyle={props.markdownStyles.nativeTextStyle}
                  linkHandlers={props.linkHandlers}
                  renderImage={props.renderImage}
                  skills={props.skills}
                  models={props.models}
                />
              ) : null}
            </Fragment>
          );
        }
      }
      return (
        <AssistantMarkdownTextBlock
          key={`markdown:${offset}`}
          markdown={renderCodexInlineDirectivesAsMarkdown(
            withReferenceDefinitions(segment.markdown, definitions),
          )}
          citationPath={citationPath}
          onCiteText={props.onCiteText}
          textStyle={props.markdownStyles.nativeTextStyle}
          linkHandlers={props.linkHandlers}
          renderImage={props.renderImage}
          skills={props.skills}
          models={props.models}
        />
      );
    });
  });
}

function MarkdownDetailsFold(props: {
  readonly summary: string;
  readonly initiallyOpen: boolean;
  readonly iconSubtleColor: ColorValue;
  readonly children: ReactNode;
}) {
  const [expanded, setExpanded] = useState(props.initiallyOpen);
  return (
    <View className="my-1">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.summary}
        accessibilityState={{ expanded }}
        hitSlop={4}
        className="min-h-[44px] flex-row items-center gap-2 py-2 active:opacity-60"
        onPress={() => {
          void Haptics.selectionAsync();
          setExpanded((value) => !value);
        }}
      >
        <ThreadDisclosureChevron
          expanded={expanded}
          collapsedDirection="right"
          size={12}
          tintColor={props.iconSubtleColor}
        />
        <Text className="min-w-0 shrink font-t3-medium text-sm text-foreground">
          {props.summary}
        </Text>
      </Pressable>
      {expanded ? (
        <View className="ml-1.5 border-l border-border pb-2 pl-3">{props.children}</View>
      ) : null}
    </View>
  );
}
