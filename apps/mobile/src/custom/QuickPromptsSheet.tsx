import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import { preferredMac } from "@t3tools/contracts";
/* oxlint-disable t3code/no-untranslated-copy -- custom mobile quick prompts sheet intentionally renders concise Chinese UI copy */
import { isPhoneLocalEnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Haptics from "expo-haptics";
import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { SymbolView } from "../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../components/ui/AppText";
import * as Dialog from "../components/ui/Dialog";
import { Sheet } from "../components/ui/Sheet";
import { NativeScrollView } from "../native/NativeScrollViewMarker";
import { cn } from "../lib/cn";
import { appAtomRegistry } from "../state/atom-registry";
import { useEnvironments } from "../state/environments";
import { environmentSession, usePreparedConnection } from "../state/session";
import { resolveCustomServerConnectionFromPrepared } from "./customHttp";
import {
  pushMobileQuickPromptsToServer,
  syncMobileQuickPromptsWithServer,
} from "./personalSyncClient";
import {
  addMobileQuickPrompt,
  getMobileQuickPromptsSnapshot,
  removeMobileQuickPrompt,
  resetMobileQuickPrompts,
  updateMobileQuickPrompt,
  useMobileQuickPrompts,
  type MobileQuickPrompt,
} from "./quickPrompts";

export interface QuickPromptsSheetProps {
  readonly onClose: () => void;
  readonly onSelectPrompt: (content: string) => void;
}

export function QuickPromptsSheet(props: QuickPromptsSheetProps) {
  const prompts = useMobileQuickPrompts();
  const { environments } = useEnvironments();
  const hostEnvironments = environments.filter(
    (entry) => !isPhoneLocalEnvironmentId(entry.environmentId),
  );
  const connected = hostEnvironments.filter((entry) => entry.connection.phase === "connected");
  const syncEnvironment =
    preferredMac(connected) ??
    connected[0] ??
    preferredMac(hostEnvironments) ??
    hostEnvironments[0] ??
    null;
  const syncEnvironmentId = syncEnvironment?.environmentId ?? null;
  const preparedOption = usePreparedConnection(syncEnvironmentId);
  const syncConnectionKey = Option.match(preparedOption, {
    onNone: () => null,
    onSome: (prepared) =>
      `${prepared.httpBaseUrl}\0${
        prepared.httpAuthorization?._tag === "Dpop"
          ? prepared.httpAuthorization.accessToken
          : prepared.httpAuthorization?._tag === "Bearer"
            ? prepared.httpAuthorization.token
            : ""
      }`,
  });

  const listRef = useRef<LegendListRef | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [tag, setTag] = useState("");
  const [content, setContent] = useState("");

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pulls cross-device quick prompts from /api/custom/personal-sync when the sheet opens while connected
  useEffect(() => {
    if (!syncEnvironmentId || !syncConnectionKey) return;
    const prepared = Option.getOrNull(
      appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(syncEnvironmentId)),
    );
    const connection = resolveCustomServerConnectionFromPrepared(prepared);
    if (!connection) return;
    const controller = new AbortController();
    void syncMobileQuickPromptsWithServer({
      connection,
      signal: controller.signal,
    });
    return () => {
      controller.abort();
    };
  }, [syncConnectionKey, syncEnvironmentId]);

  const pushLatestPrompts = () => {
    if (!syncEnvironmentId) return;
    const prepared = Option.getOrNull(
      appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(syncEnvironmentId)),
    );
    const connection = resolveCustomServerConnectionFromPrepared(prepared);
    if (!connection) return;
    void pushMobileQuickPromptsToServer({
      connection,
      prompts: getMobileQuickPromptsSnapshot(),
    });
  };

  const isEditing = editingId !== null;
  const canSave = title.trim().length > 0 && content.trim().length > 0;
  const toggleActionAccessibilityLabel = editorOpen
    ? isEditing
      ? "取消编辑快捷词"
      : "取消新增快捷词"
    : "新增快捷词";
  const formHeading = isEditing ? "编辑快捷词" : "新增快捷词";
  const saveButtonLabel = isEditing ? "保存修改" : "保存模板";

  const closeEditor = () => {
    setEditorOpen(false);
    setEditingId(null);
    setTitle("");
    setTag("");
    setContent("");
  };

  const handleToggleEditor = () => {
    if (editorOpen) {
      closeEditor();
      return;
    }
    setEditingId(null);
    setTitle("");
    setTag("");
    setContent("");
    setEditorOpen(true);
  };

  const handleStartEdit = (item: MobileQuickPrompt) => {
    void Haptics.selectionAsync();
    setEditingId(item.id);
    setTitle(item.title);
    setTag(item.tag);
    setContent(item.content);
    setEditorOpen(true);
    void listRef.current?.scrollToOffset({ offset: 0, animated: true });
  };

  const handleSave = () => {
    const saved =
      editingId !== null
        ? updateMobileQuickPrompt(editingId, { title, tag, prompt: content })
        : addMobileQuickPrompt({ title, tag, content });
    if (!saved) return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    pushLatestPrompts();
    closeEditor();
  };

  const handleSelect = (item: MobileQuickPrompt) => {
    void Haptics.selectionAsync();
    props.onSelectPrompt(item.content);
  };

  const handleDelete = (item: MobileQuickPrompt) => {
    void Haptics.selectionAsync();
    Dialog.alert(
      "删除快捷词",
      `确定删除「${item.title}」吗？删除后无法撤销。`,
      [
        { text: "取消", style: "cancel" },
        {
          text: "删除",
          style: "destructive",
          onPress: () => {
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
            removeMobileQuickPrompt(item.id);
            pushLatestPrompts();
            if (editingId === item.id) {
              closeEditor();
            }
          },
        },
      ],
      { cancelable: true },
    );
  };

  const handleReset = () => {
    void Haptics.selectionAsync();
    Dialog.alert(
      "恢复默认快捷词",
      "将恢复为内置的 6 条默认快捷词，你新增或修改过的内容会被覆盖，确定继续吗？",
      [
        { text: "取消", style: "cancel" },
        {
          text: "恢复默认",
          style: "destructive",
          onPress: () => {
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            resetMobileQuickPrompts();
            pushLatestPrompts();
            closeEditor();
          },
        },
      ],
      { cancelable: true },
    );
  };

  return (
    <Sheet title="快捷提示词" onClose={props.onClose}>
      <LegendList
        ref={listRef}
        renderScrollComponent={NativeScrollView}
        data={prompts}
        keyExtractor={(item) => item.id}
        estimatedItemSize={86}
        extraData={{ editingId, editorOpen, title, tag, content, count: prompts.length }}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 12,
          paddingBottom: 32,
        }}
        ListHeaderComponent={
          <View className="mb-3 gap-3">
            <View className="flex-row items-center justify-between gap-2">
              <AppText textRole="caption" className="text-foreground-muted">
                点一下直接填入输入框（共 {prompts.length} 条）
              </AppText>
              <View className="flex-row items-center gap-2">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="恢复默认快捷词"
                  onPress={handleReset}
                  hitSlop={6}
                  className="flex-row items-center gap-1 rounded-full border border-border-subtle bg-card px-2.5 py-1 active:opacity-70"
                >
                  <SymbolView
                    name="arrow.clockwise"
                    size={12}
                    tintColorClassName="accent-icon-muted"
                  />
                  <AppText textRole="micro" className="font-t3-medium text-foreground-muted">
                    恢复默认
                  </AppText>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={toggleActionAccessibilityLabel}
                  onPress={handleToggleEditor}
                  hitSlop={6}
                  className={cn(
                    "flex-row items-center gap-1 rounded-full px-2.5 py-1 active:opacity-75",
                    editorOpen ? "border border-border-subtle bg-card" : "bg-primary",
                  )}
                >
                  <SymbolView
                    name={editorOpen ? "xmark" : "plus"}
                    size={12}
                    tintColorClassName={
                      editorOpen ? "accent-icon-muted" : "accent-primary-foreground"
                    }
                  />
                  <AppText
                    textRole="micro"
                    className={cn(
                      "font-t3-medium",
                      editorOpen ? "text-foreground-muted" : "text-primary-foreground",
                    )}
                  >
                    {editorOpen ? "取消" : "新增"}
                  </AppText>
                </Pressable>
              </View>
            </View>

            {editorOpen ? (
              <View
                className="gap-2.5 rounded-2xl border border-border bg-card p-3.5"
                style={{ borderWidth: StyleSheet.hairlineWidth }}
              >
                <View className="flex-row items-center justify-between gap-2">
                  <AppText textRole="micro" className="font-t3-semibold text-foreground-muted">
                    {formHeading}
                  </AppText>
                  {isEditing ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="退出编辑"
                      onPress={closeEditor}
                      hitSlop={6}
                      className="active:opacity-65"
                    >
                      <AppText textRole="micro" className="text-foreground-muted">
                        取消编辑
                      </AppText>
                    </Pressable>
                  ) : null}
                </View>
                <View className="flex-row items-center gap-2">
                  <AppTextInput
                    value={title}
                    onChangeText={setTitle}
                    placeholder="标题，如：代码走查"
                    placeholderTextColorClassName="accent-placeholder"
                    className="min-w-0 flex-1 rounded-xl border border-input-border bg-input px-3 py-2 text-sm text-foreground"
                  />
                  <AppTextInput
                    value={tag}
                    onChangeText={setTag}
                    placeholder="标签"
                    placeholderTextColorClassName="accent-placeholder"
                    className="w-20 rounded-xl border border-input-border bg-input px-2.5 py-2 text-sm text-foreground"
                  />
                </View>
                <AppTextInput
                  value={content}
                  onChangeText={setContent}
                  multiline
                  textAlignVertical="top"
                  placeholder="输入点击后填入输入框的提示词正文…"
                  placeholderTextColorClassName="accent-placeholder"
                  className="min-h-[84px] rounded-xl border border-input-border bg-input px-3 py-2 text-sm text-foreground"
                />
                <View className="flex-row justify-end">
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={saveButtonLabel}
                    disabled={!canSave}
                    onPress={handleSave}
                    className={cn(
                      "flex-row items-center gap-1.5 rounded-xl px-3.5 py-2 active:opacity-75",
                      canSave ? "bg-primary" : "bg-subtle opacity-50",
                    )}
                  >
                    <SymbolView
                      name="checkmark"
                      size={13}
                      tintColorClassName={
                        canSave ? "accent-primary-foreground" : "accent-icon-muted"
                      }
                    />
                    <AppText
                      textRole="caption"
                      className={cn(
                        "font-t3-medium",
                        canSave ? "text-primary-foreground" : "text-foreground-muted",
                      )}
                    >
                      {saveButtonLabel}
                    </AppText>
                  </Pressable>
                </View>
              </View>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          <View className="items-center gap-2.5 rounded-2xl border border-border-subtle bg-card px-5 py-8">
            <AppText textRole="caption" className="text-foreground-muted">
              当前还没有快捷提示词
            </AppText>
            <Pressable
              accessibilityRole="button"
              onPress={handleReset}
              className="rounded-full border border-border bg-subtle px-3.5 py-1.5 active:opacity-75"
            >
              <AppText textRole="caption" className="font-t3-medium text-foreground">
                恢复内置 6 条快捷词
              </AppText>
            </Pressable>
          </View>
        }
        renderItem={({ item }) => {
          const isItemEditing = item.id === editingId;
          return (
            <View
              className={cn(
                "mb-2 flex-row items-start gap-2 rounded-2xl border bg-card p-3",
                isItemEditing ? "border-primary/60" : "border-border-subtle",
              )}
              style={{ borderWidth: StyleSheet.hairlineWidth }}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`填入快捷词：${item.title}`}
                onPress={() => handleSelect(item)}
                className="min-w-0 flex-1 gap-1 active:opacity-70"
              >
                <View className="flex-row items-center gap-1.5">
                  <AppText
                    textRole="body"
                    numberOfLines={1}
                    className="min-w-0 shrink font-t3-semibold text-sm text-foreground"
                  >
                    {item.title}
                  </AppText>
                  {item.tag.length > 0 ? (
                    <View className="rounded-full bg-subtle px-2 py-0.5">
                      <AppText textRole="micro" className="font-t3-medium text-foreground-muted">
                        {item.tag}
                      </AppText>
                    </View>
                  ) : null}
                </View>
                <AppText
                  textRole="caption"
                  numberOfLines={2}
                  className="leading-5 text-foreground-secondary"
                >
                  {item.content}
                </AppText>
              </Pressable>
              <View className="shrink-0 flex-row items-center gap-0.5">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`编辑快捷词：${item.title}`}
                  onPress={() => handleStartEdit(item)}
                  hitSlop={6}
                  className="size-8 shrink-0 items-center justify-center rounded-full active:bg-subtle"
                >
                  <SymbolView
                    name="pencil"
                    size={14}
                    tintColorClassName={isItemEditing ? "accent-primary" : "accent-icon-muted"}
                  />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`删除快捷词：${item.title}`}
                  onPress={() => handleDelete(item)}
                  hitSlop={6}
                  className="size-8 shrink-0 items-center justify-center rounded-full active:bg-subtle"
                >
                  <SymbolView name="trash" size={14} tintColorClassName="accent-icon-muted" />
                </Pressable>
              </View>
            </View>
          );
        }}
      />
    </Sheet>
  );
}
