import { formatComposerModelMention } from "@t3tools/client-runtime/composer-model-mentions";
import type { EnvironmentId } from "@t3tools/contracts";
import { serializeComposerFileLink } from "@t3tools/shared/composerTrigger";
import { threadContextRecord } from "@t3tools/shared/composerContextReferences";
import { USAGE_LIMITS_COMMAND } from "@t3tools/shared/usageLimits";
import type { Dispatch, RefObject, SetStateAction } from "react";
import {
  environmentContextRecord,
  environmentContextReference,
  reviewCommentContextReference,
  threadContextReference,
} from "~/lib/composerContextRecords";
import { formatInlineContextReference } from "~/lib/composerContextReferences";
import { readThreadShell } from "~/state/entities";
import {
  type ComposerTrigger,
  collapseExpandedComposerCursor,
  detectComposerTrigger,
  extendReplacementRangeForTrailingSpace,
  isPathSuggestionCurrent,
} from "../../../composer-logic";
import { type ComposerThreadTarget, useComposerDraftStore } from "../../../composerDraftStore";
import { useStableCallback } from "../../../hooks/useStableCallback";
import type { AssistantCitationSourceAnchor } from "../../../lib/assistantTextSelection";
import type { ComposerCitationCommentRequest } from "../../ComposerPromptEditorTiptap";
import { buildPullRequestReferenceContext } from "../../pullRequest/pullRequestDetail.logic";
import type { ComposerCommandItem } from "../ComposerCommandMenu";

export type ApplyPromptReplacementFn = (
  rangeStart: number,
  rangeEnd: number,
  replacement: string,
  options?: {
    expectedText?: string;
    expandedCursorAfterReplace?: number;
    focusEditorAfterReplace?: boolean;
    citationComment?: {
      start: number;
      sourceAnchor: AssistantCitationSourceAnchor;
      insertedSpaces: ComposerCitationCommentRequest["insertedSpaces"];
    };
  },
) => boolean;

export type ReadComposerSnapshotFn = () => {
  value: string;
  cursor: number;
  expandedCursor: number;
  contextIds: string[];
};

export function useComposerSelectionAndMenu({
  promptRef,
  composerSelectLockRef,
  composerMenuItemsRef,
  ...input
}: {
  readonly environmentId: EnvironmentId;
  readonly gitCwd: string | null;
  readonly composerDraftTarget: ComposerThreadTarget;
  readonly attachmentDraftTarget: ComposerThreadTarget;
  readonly isLiteralPendingAnswer: boolean;
  readonly knownSlashCommandNames: ReadonlySet<string>;
  readonly composerMenuItems: ReadonlyArray<ComposerCommandItem>;
  readonly composerHighlightedItemId: string | null;
  readonly composerMenuSearchKey: string | null;
  readonly sideChatDisabledReason: string | null | undefined;
  readonly onFreshSession: (() => void) | undefined;
  readonly onUsageLimitsCommand: (() => void) | undefined;
  readonly setComposerCursor: Dispatch<SetStateAction<number>>;
  readonly setComposerTrigger: (trigger: ComposerTrigger | null) => void;
  readonly resolveComposerTrigger: (trigger: ComposerTrigger | null) => ComposerTrigger | null;
  readonly setComposerHighlightedItemId: Dispatch<SetStateAction<string | null>>;
  readonly setComposerHighlightedSearchKey: Dispatch<SetStateAction<string | null>>;
  readonly setIsComposerModelPickerOpen: Dispatch<SetStateAction<boolean>>;
  readonly scheduleComposerFocus: () => void;
  readonly readComposerSnapshot: ReadComposerSnapshotFn;
  readonly applyPromptReplacement: ApplyPromptReplacementFn;
  readonly promptRef: RefObject<string>;
  readonly composerSelectLockRef: RefObject<boolean>;
  readonly composerMenuItemsRef: RefObject<ComposerCommandItem[]>;
}) {
  const getComposerDraft = useComposerDraftStore((store) => store.getComposerDraft);
  const setComposerDraftPrompt = useComposerDraftStore((store) => store.setPrompt);
  const addComposerDraftReviewComment = useComposerDraftStore((store) => store.addReviewComment);
  const addComposerDraftThreadContexts = useComposerDraftStore((store) => store.addThreadContexts);
  const addComposerDraftEnvironmentContexts = useComposerDraftStore(
    (store) => store.addEnvironmentContexts,
  );

  const editPromptFromTraits = (edit: (prompt: string) => string) => {
    const currentPrompt = getComposerDraft(input.composerDraftTarget)?.prompt ?? "";
    const nextPrompt = edit(currentPrompt);
    if (nextPrompt === currentPrompt) return;
    if (nextPrompt === promptRef.current) {
      input.scheduleComposerFocus();
      return;
    }
    promptRef.current = nextPrompt;
    setComposerDraftPrompt(input.composerDraftTarget, nextPrompt);
    const nextCursor = collapseExpandedComposerCursor(nextPrompt, nextPrompt.length);
    input.setComposerCursor(nextCursor);
    input.setComposerTrigger(
      detectComposerTrigger(nextPrompt, nextPrompt.length, input.knownSlashCommandNames),
    );
    input.scheduleComposerFocus();
  };
  const editPromptFromTraitsStable = useStableCallback(editPromptFromTraits);

  const resolveActiveComposerTrigger = (): {
    snapshot: { value: string; cursor: number; expandedCursor: number };
    trigger: ComposerTrigger | null;
  } => {
    const snapshot = input.readComposerSnapshot();
    return {
      snapshot,
      trigger: input.isLiteralPendingAnswer
        ? null
        : input.resolveComposerTrigger(
            detectComposerTrigger(
              snapshot.value,
              snapshot.expandedCursor,
              input.knownSlashCommandNames,
            ),
          ),
    };
  };

  const onSelectComposerItem = (item: ComposerCommandItem) => {
    if (composerSelectLockRef.current) return;
    composerSelectLockRef.current = true;
    window.requestAnimationFrame(() => {
      composerSelectLockRef.current = false;
    });
    const { snapshot, trigger } = resolveActiveComposerTrigger();
    if (!trigger) return;
    if (item.type === "path") {
      if (!isPathSuggestionCurrent(item.searchTarget, trigger, input.environmentId, input.gitCwd)) {
        return;
      }
      const replacement = `${serializeComposerFileLink(item.path)} `;
      const replacementRangeEnd = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        trigger.rangeEnd,
        replacement,
      );
      const applied = input.applyPromptReplacement(
        trigger.rangeStart,
        replacementRangeEnd,
        replacement,
        {
          expectedText: snapshot.value.slice(trigger.rangeStart, replacementRangeEnd),
        },
      );
      if (applied) {
        input.setComposerHighlightedItemId(null);
      }
      return;
    }
    if (item.type === "slash-command") {
      if (item.command === "model") {
        const applied = input.applyPromptReplacement(trigger.rangeStart, trigger.rangeEnd, "", {
          expectedText: snapshot.value.slice(trigger.rangeStart, trigger.rangeEnd),
          focusEditorAfterReplace: false,
        });
        if (applied) {
          input.setComposerHighlightedItemId(null);
          input.setIsComposerModelPickerOpen(true);
        }
        return;
      }
      if (item.command === "clear") {
        const applied = input.applyPromptReplacement(trigger.rangeStart, trigger.rangeEnd, "", {
          expectedText: snapshot.value.slice(trigger.rangeStart, trigger.rangeEnd),
        });
        if (applied) {
          input.setComposerHighlightedItemId(null);
          input.onFreshSession?.();
        }
        return;
      }
      if (item.command === "side" || item.command === "btw") {
        if (input.sideChatDisabledReason) return;
        const applied = input.applyPromptReplacement(
          trigger.rangeStart,
          trigger.rangeEnd,
          `/${item.command} `,
          { expectedText: snapshot.value.slice(trigger.rangeStart, trigger.rangeEnd) },
        );
        if (applied) input.setComposerHighlightedItemId(null);
        return;
      }
      return;
    }
    if (item.type === "provider-slash-command") {
      if (item.command.name === USAGE_LIMITS_COMMAND.name && input.onUsageLimitsCommand) {
        const applied = input.applyPromptReplacement(trigger.rangeStart, trigger.rangeEnd, "", {
          expectedText: snapshot.value.slice(trigger.rangeStart, trigger.rangeEnd),
          focusEditorAfterReplace: false,
        });
        if (applied) {
          input.setComposerHighlightedItemId(null);
          input.onUsageLimitsCommand();
        }
        return;
      }
      const replacement = `/${item.command.name} `;
      const replacementRangeEnd = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        trigger.rangeEnd,
        replacement,
      );
      const applied = input.applyPromptReplacement(
        trigger.rangeStart,
        replacementRangeEnd,
        replacement,
        {
          expectedText: snapshot.value.slice(trigger.rangeStart, replacementRangeEnd),
        },
      );
      if (applied) {
        input.setComposerHighlightedItemId(null);
      }
      return;
    }
    if (item.type === "skill") {
      const replacement = `$${item.skill.name} `;
      const replacementRangeEnd = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        trigger.rangeEnd,
        replacement,
      );
      const applied = input.applyPromptReplacement(
        trigger.rangeStart,
        replacementRangeEnd,
        replacement,
        {
          expectedText: snapshot.value.slice(trigger.rangeStart, replacementRangeEnd),
        },
      );
      if (applied) {
        input.setComposerHighlightedItemId(null);
      }
      return;
    }
    if (item.type === "pull-request") {
      if (
        trigger.kind !== "pull-request" ||
        !composerMenuItemsRef.current.some((candidate) => candidate.id === item.id)
      ) {
        return;
      }
      const comment = buildPullRequestReferenceContext(item.pullRequest);
      const replacement = `${formatInlineContextReference(
        reviewCommentContextReference(comment),
      )} `;
      const replacementRangeEnd = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        trigger.rangeEnd,
        replacement,
      );
      const applied = input.applyPromptReplacement(
        trigger.rangeStart,
        replacementRangeEnd,
        replacement,
        {
          expectedText: snapshot.value.slice(trigger.rangeStart, replacementRangeEnd),
        },
      );
      if (applied) {
        addComposerDraftReviewComment(input.composerDraftTarget, comment, {
          appendReference: false,
        });
        input.setComposerHighlightedItemId(null);
      }
      return;
    }
    if (item.type === "assistant") {
      if (trigger.kind !== "path" || snapshot.value.slice(0, trigger.rangeStart).trim() !== "") {
        return;
      }
      const replacement = `@bot:${item.threadId} `;
      const end = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        trigger.rangeEnd,
        replacement,
      );
      if (
        input.applyPromptReplacement(trigger.rangeStart, end, replacement, {
          expectedText: snapshot.value.slice(trigger.rangeStart, end),
        })
      ) {
        input.setComposerHighlightedItemId(null);
      }
      return;
    }
    if (item.type === "thread") {
      if (trigger.kind !== "path") return;
      const shell = readThreadShell(item.thread);
      if (!shell) return;
      const record = threadContextRecord(item.thread, shell.title);
      const replacement = `${formatInlineContextReference(threadContextReference(record))} `;
      const replacementRangeEnd = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        trigger.rangeEnd,
        replacement,
      );
      const applied = input.applyPromptReplacement(
        trigger.rangeStart,
        replacementRangeEnd,
        replacement,
        {
          expectedText: snapshot.value.slice(trigger.rangeStart, replacementRangeEnd),
        },
      );
      if (applied) {
        addComposerDraftThreadContexts(input.attachmentDraftTarget, [record], {
          appendReference: false,
        });
        input.setComposerHighlightedItemId(null);
      }
      return;
    }
    if (item.type === "model") {
      if (trigger.kind !== "path") return;
      const replacement = `${formatComposerModelMention(item.instanceId, item.model)} `;
      const replacementRangeEnd = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        trigger.rangeEnd,
        replacement,
      );
      const applied = input.applyPromptReplacement(
        trigger.rangeStart,
        replacementRangeEnd,
        replacement,
        {
          expectedText: snapshot.value.slice(trigger.rangeStart, replacementRangeEnd),
        },
      );
      if (applied) {
        input.setComposerHighlightedItemId(null);
      }
      return;
    }
    if (item.type === "environment") {
      if (trigger.kind !== "path") return;
      const record = environmentContextRecord(item.environmentId, item.label);
      const replacement = `${formatInlineContextReference(environmentContextReference(record))} `;
      const replacementRangeEnd = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        trigger.rangeEnd,
        replacement,
      );
      const applied = input.applyPromptReplacement(
        trigger.rangeStart,
        replacementRangeEnd,
        replacement,
        {
          expectedText: snapshot.value.slice(trigger.rangeStart, replacementRangeEnd),
        },
      );
      if (applied) {
        addComposerDraftEnvironmentContexts(input.composerDraftTarget, [record], {
          appendReference: false,
        });
        input.setComposerHighlightedItemId(null);
      }
    }
  };
  const onSelectComposerItemStable = useStableCallback(onSelectComposerItem);

  const onComposerMenuItemHighlighted = (itemId: string | null) => {
    input.setComposerHighlightedItemId(itemId);
    input.setComposerHighlightedSearchKey(input.composerMenuSearchKey);
  };
  const onComposerMenuItemHighlightedStable = useStableCallback(onComposerMenuItemHighlighted);

  const nudgeComposerMenuHighlight = (key: "ArrowDown" | "ArrowUp") => {
    if (input.composerMenuItems.length === 0) return;
    const highlightedIndex = input.composerMenuItems.findIndex(
      (item) => item.id === input.composerHighlightedItemId,
    );
    const normalizedIndex = highlightedIndex >= 0 ? highlightedIndex : key === "ArrowDown" ? -1 : 0;
    const offset = key === "ArrowDown" ? 1 : -1;
    const nextIndex =
      (normalizedIndex + offset + input.composerMenuItems.length) % input.composerMenuItems.length;
    const nextItem = input.composerMenuItems[nextIndex];
    input.setComposerHighlightedItemId(nextItem?.id ?? null);
  };

  return {
    editPromptFromTraitsStable,
    resolveActiveComposerTrigger,
    onSelectComposerItem,
    onSelectComposerItemStable,
    onComposerMenuItemHighlightedStable,
    nudgeComposerMenuHighlight,
  };
}
