import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import { canForkProjectedAssistantItem } from "@t3tools/client-runtime/state/thread-workflows";
import {
  type EnvironmentId,
  type OrchestrationV2ProjectedTurnItem,
  ThreadId,
} from "@t3tools/contracts";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import type { RunFooterMetric } from "./types";
import { PROMPT_LINK_MAX_PROMPT_LENGTH } from "@t3tools/shared/promptLinks";
import * as Haptics from "expo-haptics";
import { msg, T, useGT, useMessages } from "gt-react-native";
import { useState, type ReactElement } from "react";
import { type ColorValue, Pressable, Share, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import * as Dialog from "../../../components/ui/Dialog";
import { Menu } from "../../../components/ui/Menu";
import { uuidv4 } from "../../../lib/uuid";
import { useEnvironmentPresentation } from "../../../state/presentation";
import { threadEnvironment } from "../../../state/threads";
import { useAtomCommand } from "../../../state/use-atom-command";
import { useV2ItemSupport } from "../../../state/v2-item-support";
import { useSelectWorkspaceDetail } from "../../layout/workspace/useSelectWorkspaceDetail";
import { copyPromptLink } from "../../prompt-links/prompt-link-actions";
import { CopyTextButton } from "../CopyTextButton";
import { waitForThreadShell } from "../threadForkNavigation";
import { useOpenLinkedThread } from "../useOpenLinkedThread";

const USER_MESSAGE_COPY_MENU_ACTIONS = [
  { id: "copy-prompt-link", title: msg("Copy prompt link"), image: "link" },
];

export function UserMessageCopyButton(props: {
  readonly text: string;
  readonly onCopy: (() => Promise<void>) | undefined;
  readonly tintColor: ColorValue;
}) {
  const gt = useGT();
  const m = useMessages();
  const button = (
    <CopyTextButton
      accessibilityLabel={gt("Copy message")}
      text={props.text}
      onCopy={props.onCopy}
      tintColor={props.tintColor}
      buttonSize={28}
      iconSize={13}
    />
  );
  const linkText = replaceComposerContextReferences(props.text, (reference) => reference.label);
  if (linkText.length > PROMPT_LINK_MAX_PROMPT_LENGTH) return button;
  return (
    <Menu
      actions={USER_MESSAGE_COPY_MENU_ACTIONS.map((action) => ({
        ...action,
        title: m(action.title),
      }))}
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event === "copy-prompt-link") void copyPromptLink(linkText);
      }}
      shouldOpenOnLongPress
    >
      {button}
    </Menu>
  );
}

interface ReplyFork {
  readonly environmentId: EnvironmentId;
  readonly projectedItem: OrchestrationV2ProjectedTurnItem;
  readonly sourceTitle: string;
}

function AssistantForkMenu(props: ReplyFork & { readonly children: ReactElement }) {
  const support = useV2ItemSupport({
    environmentId: props.environmentId,
    sourceThreadId: props.projectedItem.sourceThreadId,
    sourceItemId: props.projectedItem.sourceItemId,
  });
  const gt = useGT();
  const forkFromRun = useAtomCommand(threadEnvironment.forkFromRun, "fork from response");
  const selectDetail = useSelectWorkspaceDetail();
  const [busy, setBusy] = useState(false);
  const canFork = canForkProjectedAssistantItem({
    projectedItem: props.projectedItem,
    capabilities: support.providerSession?.capabilities,
  });
  const runId = props.projectedItem.item.runId;

  if (!canFork || runId === null) return props.children;

  return (
    <Menu
      shouldOpenOnLongPress
      actions={[
        {
          id: "fork",
          title: gt("Fork from this response"),
          image: "arrow.triangle.branch",
          attributes: { disabled: busy },
        },
      ]}
      onPressAction={() => {
        const targetThreadId = ThreadId.make(uuidv4());
        setBusy(true);
        void Haptics.selectionAsync();
        void forkFromRun({
          environmentId: props.environmentId,
          input: {
            sourceThreadId: props.projectedItem.sourceThreadId,
            targetThreadId,
            runId,
            title: `${props.sourceTitle} fork`,
            creationSource: "mobile",
          },
        })
          .then(async (result) => {
            if (isAtomCommandInterrupted(result)) return;
            if (result._tag !== "Success") {
              Dialog.alert(
                gt("Could not confirm fork"),
                gt("Reconnect and check the thread list before trying again."),
              );
              return;
            }
            const targetThreadReady = await waitForThreadShell(
              scopeThreadRef(props.environmentId, targetThreadId),
            );
            if (!targetThreadReady) {
              Dialog.alert(
                gt("Fork created"),
                gt(
                  "Its thread data did not reach this client. Reconnect and try opening it from the thread list.",
                ),
              );
              return;
            }
            selectDetail({
              name: "Thread",
              params: { environmentId: props.environmentId, threadId: targetThreadId },
            });
          })
          .finally(() => setBusy(false));
      }}
    >
      {props.children}
    </Menu>
  );
}

function AssistantShareButton(props: {
  readonly fork?: ReplyFork | undefined;
  readonly text: string;
  readonly iconColor: ColorValue;
  readonly buttonSize: number;
  readonly iconSize: number;
}) {
  const gt = useGT();
  if (props.text.trim().length === 0) return null;
  const button = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt("Share")}
      onPress={() => {
        void Haptics.selectionAsync();
        void Share.share({ message: props.text }).catch(() => undefined);
      }}
      style={({ pressed }) => ({
        width: props.buttonSize,
        height: props.buttonSize,
        alignItems: "center",
        justifyContent: "center",
        opacity: pressed ? 0.52 : 1,
      })}
    >
      <SymbolView
        name="square.and.arrow.up"
        size={props.iconSize}
        tintColor={props.iconColor}
        type="monochrome"
      />
    </Pressable>
  );
  return props.fork ? <AssistantForkMenu {...props.fork}>{button}</AssistantForkMenu> : button;
}

function AssistantRetryButton(props: {
  readonly busy: boolean;
  readonly iconColor: ColorValue;
  readonly buttonSize: number;
  readonly iconSize: number;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt("Regenerate response")}
      disabled={props.busy}
      accessibilityState={{ busy: props.busy, disabled: props.busy }}
      onPress={() => {
        void Haptics.selectionAsync();
        props.onRetry();
      }}
      style={({ pressed }) => ({
        width: props.buttonSize,
        height: props.buttonSize,
        alignItems: "center",
        justifyContent: "center",
        opacity: props.busy ? 0.4 : pressed ? 0.52 : 1,
      })}
    >
      {props.busy ? (
        <AppActivityIndicator size="small" />
      ) : (
        <SymbolView
          name="arrow.clockwise"
          size={props.iconSize}
          tintColor={props.iconColor}
          type="monochrome"
        />
      )}
    </Pressable>
  );
}

export function ReplyActions(props: {
  readonly text: string;
  readonly iconColor: ColorValue;
  readonly buttonSize: number;
  readonly iconSize: number;
  readonly busy?: boolean;
  readonly fork?: ReplyFork | undefined;
  readonly metric?: Pick<RunFooterMetric, "durationMs" | "stepCount"> | undefined;
  readonly onOpen?: (() => void) | undefined;
  readonly onRetry?: (() => void) | undefined;
  readonly onInteractiveTouch?: (() => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const elapsed = props.metric?.durationMs ?? 0;
  const minutes = Math.floor(elapsed / 60000);
  const duration =
    minutes >= 60 && minutes % 60
      ? gt("{hours}h {minutes}min", { hours: Math.floor(minutes / 60), minutes: minutes % 60 })
      : minutes >= 60
        ? gt("{hours}h", { hours: minutes / 60 })
        : minutes > 0
          ? gt("{minutes}m", { minutes })
          : elapsed > 0
            ? formatDuration(elapsed, m)
            : null;
  const count = props.metric?.stepCount ?? 0;
  const label = duration
    ? count > 0
      ? gt("Took {duration}, {count, plural, one {{count} step} other {{count} steps}}", {
          duration,
          count,
        })
      : gt("Took {duration}", { duration })
    : count > 0
      ? gt("{count} steps", { count })
      : null;
  const summary = label ? (
    <Text className="shrink text-xs tabular-nums text-foreground-secondary">{label}</Text>
  ) : null;
  return (
    <View onTouchStart={props.onInteractiveTouch} className="mt-2 flex-row items-center">
      {label && props.onOpen ? (
        <Pressable
          accessibilityRole="button"
          onPress={props.onOpen}
          className="min-h-12 min-w-0 flex-1 flex-row items-center gap-1 active:opacity-60"
        >
          {summary}
          <SymbolView
            name="chevron.right"
            size={13}
            tintColor={props.iconColor}
            type="monochrome"
          />
        </Pressable>
      ) : (
        <View className="min-w-0 flex-1">{summary}</View>
      )}
      {props.text.trim() ? (
        <>
          <CopyTextButton
            accessibilityLabel={gt("Copy message")}
            text={props.text}
            tintColor={props.iconColor}
            buttonSize={props.buttonSize}
            iconSize={props.iconSize}
          />
          <AssistantShareButton
            text={props.text}
            iconColor={props.iconColor}
            buttonSize={props.buttonSize}
            iconSize={props.iconSize}
            fork={props.fork}
          />
        </>
      ) : null}
      {props.onRetry ? (
        <AssistantRetryButton
          busy={props.busy ?? false}
          iconColor={props.iconColor}
          buttonSize={props.buttonSize}
          iconSize={props.iconSize}
          onRetry={props.onRetry}
        />
      ) : null}
    </View>
  );
}

export function OpenSenderThreadButton(props: {
  readonly environmentId: EnvironmentId;
  readonly senderThreadId: ThreadId;
  /** In a linked environment, shown only when this client is connected to it. */
  readonly linked?: boolean;
}) {
  const openLinkedThread = useOpenLinkedThread();
  const linkedEnvironment = useEnvironmentPresentation(props.linked ? props.environmentId : null);
  if (props.linked && linkedEnvironment.presentation === null) return null;
  return (
    <Pressable
      accessibilityRole="link"
      hitSlop={6}
      onPress={() =>
        openLinkedThread({
          environmentId: String(props.environmentId),
          threadId: String(props.senderThreadId),
        })
      }
    >
      <Text className="font-t3-medium text-xs text-foreground-secondary">
        <T>Open thread</T>
      </Text>
    </Pressable>
  );
}
