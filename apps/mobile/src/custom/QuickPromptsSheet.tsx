import * as Haptics from "expo-haptics";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";

import { SymbolView } from "../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../components/ui/AppText";
import { Sheet } from "../components/ui/Sheet";
import { cn } from "../lib/cn";
import {
  addMobileQuickPrompt,
  removeMobileQuickPrompt,
  resetMobileQuickPrompts,
  useMobileQuickPrompts,
  type MobileQuickPrompt,
} from "./quickPrompts";

export interface QuickPromptsSheetProps {
  readonly onClose: () => void;
  readonly onSelectPrompt: (content: string) => void;
}

export function QuickPromptsSheet(props: QuickPromptsSheetProps) {
  const prompts = useMobileQuickPrompts();
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState("");
  const [tag, setTag] = useState("");
  const [content, setContent] = useState("");

  const canSave = title.trim().length > 0 && content.trim().length > 0;

  const handleSave = () => {
    const created = addMobileQuickPrompt({ title, tag, content });
    if (!created) return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setTitle("");
    setTag("");
    setContent("");
    setCreating(false);
  };

  const handleSelect = (item: MobileQuickPrompt) => {
    void Haptics.selectionAsync();
    props.onSelectPrompt(item.content);
  };

  const handleDelete = (item: MobileQuickPrompt) => {
    void Haptics.selectionAsync();
    removeMobileQuickPrompt(item.id);
  };

  const handleReset = () => {
    void Haptics.selectionAsync();
    resetMobileQuickPrompts();
    setCreating(false);
  };

  return (
    <Sheet title="快捷提示词" onClose={props.onClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 12,
          paddingBottom: 32,
          gap: 12,
        }}
      >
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
              <SymbolView name="arrow.clockwise" size={12} tintColorClassName="accent-icon-muted" />
              <AppText textRole="micro" className="font-t3-medium text-foreground-muted">
                恢复默认
              </AppText>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={creating ? "取消新增快捷词" : "新增快捷词"}
              onPress={() => setCreating((open) => !open)}
              hitSlop={6}
              className={cn(
                "flex-row items-center gap-1 rounded-full px-2.5 py-1 active:opacity-75",
                creating ? "border border-border-subtle bg-card" : "bg-primary",
              )}
            >
              <SymbolView
                name={creating ? "xmark" : "plus"}
                size={12}
                tintColorClassName={creating ? "accent-icon-muted" : "accent-primary-foreground"}
              />
              <AppText
                textRole="micro"
                className={cn(
                  "font-t3-medium",
                  creating ? "text-foreground-muted" : "text-primary-foreground",
                )}
              >
                {creating ? "取消" : "新增"}
              </AppText>
            </Pressable>
          </View>
        </View>

        {creating ? (
          <View
            className="gap-2.5 rounded-2xl border border-border bg-card p-3.5"
            style={{ borderWidth: StyleSheet.hairlineWidth }}
          >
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
                accessibilityLabel="保存快捷提示词"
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
                  tintColorClassName={canSave ? "accent-primary-foreground" : "accent-icon-muted"}
                />
                <AppText
                  textRole="caption"
                  className={cn(
                    "font-t3-medium",
                    canSave ? "text-primary-foreground" : "text-foreground-muted",
                  )}
                >
                  保存模板
                </AppText>
              </Pressable>
            </View>
          </View>
        ) : null}

        {prompts.length === 0 ? (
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
        ) : (
          <View className="gap-2">
            {prompts.map((item) => (
              <View
                key={item.id}
                className="flex-row items-start gap-2 rounded-2xl border border-border-subtle bg-card p-3"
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
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`删除快捷词：${item.title}`}
                  onPress={() => handleDelete(item)}
                  hitSlop={8}
                  className="size-8 shrink-0 items-center justify-center rounded-full active:bg-subtle"
                >
                  <SymbolView name="trash" size={14} tintColorClassName="accent-icon-muted" />
                </Pressable>
              </View>
            ))}
          </View>
        )}
      </ScrollView>
    </Sheet>
  );
}
