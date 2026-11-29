import type { MessageId } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";

import { SymbolView } from "../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../components/ui/AppText";
import { Sheet } from "../components/ui/Sheet";
import {
  filterConversationOutline,
  type MobileConversationOutlineItem,
} from "./conversationOutline";

export interface ConversationOutlineSheetProps {
  readonly items: ReadonlyArray<MobileConversationOutlineItem>;
  readonly onClose: () => void;
  readonly onSelectMessage: (messageId: MessageId) => void;
}

export function ConversationOutlineSheet(props: ConversationOutlineSheetProps) {
  const [query, setQuery] = useState("");
  const filteredItems = filterConversationOutline(props.items, query);
  const showSearch = props.items.length >= 5;

  const handleSelect = (item: MobileConversationOutlineItem) => {
    void Haptics.selectionAsync();
    props.onSelectMessage(item.messageId);
  };

  return (
    <Sheet title={`对话大纲（${props.items.length}）`} onClose={props.onClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 12,
          paddingBottom: 32,
          gap: 10,
        }}
      >
        {showSearch ? (
          <View
            className="flex-row items-center gap-2 rounded-xl border border-input-border bg-input px-3 py-1.5"
            style={{ borderWidth: StyleSheet.hairlineWidth }}
          >
            <SymbolView name="magnifyingglass" size={14} tintColorClassName="accent-icon-muted" />
            <AppTextInput
              value={query}
              onChangeText={setQuery}
              placeholder="搜索提问关键词或 #序号…"
              placeholderTextColorClassName="accent-placeholder"
              className="min-w-0 flex-1 py-1 text-sm text-foreground"
            />
            {query.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="清空搜索"
                onPress={() => setQuery("")}
                hitSlop={6}
              >
                <SymbolView
                  name="xmark.circle.fill"
                  size={15}
                  tintColorClassName="accent-icon-muted"
                />
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {props.items.length === 0 ? (
          <View className="items-center gap-1.5 rounded-2xl border border-border-subtle bg-card px-5 py-8">
            <AppText textRole="body" className="font-t3-medium text-foreground">
              暂无提问目录
            </AppText>
            <AppText textRole="caption" className="text-center text-foreground-muted">
              发出提问后，这里会自动按轮次生成目录，点击可快速跳回任意位置。
            </AppText>
          </View>
        ) : filteredItems.length === 0 ? (
          <View className="items-center gap-2 rounded-2xl border border-border-subtle bg-card px-5 py-8">
            <AppText textRole="caption" className="text-foreground-muted">
              没有找到匹配的提问
            </AppText>
            <Pressable
              accessibilityRole="button"
              onPress={() => setQuery("")}
              className="rounded-full bg-subtle px-3 py-1 active:opacity-75"
            >
              <AppText textRole="caption" className="font-t3-medium text-foreground">
                清空筛选
              </AppText>
            </Pressable>
          </View>
        ) : (
          <View className="gap-2">
            {filteredItems.map((item) => (
              <Pressable
                key={item.messageId}
                accessibilityRole="button"
                accessibilityLabel={`跳转到第 ${item.index} 轮提问：${item.summary}`}
                onPress={() => handleSelect(item)}
                className="flex-row items-center gap-2.5 rounded-2xl border border-border-subtle bg-card px-3 py-2.5 active:opacity-70"
                style={{ borderWidth: StyleSheet.hairlineWidth }}
              >
                <View className="min-w-[30px] items-center justify-center rounded-lg bg-subtle px-1.5 py-1">
                  <AppText
                    textRole="micro"
                    className="font-t3-semibold tabular-nums text-foreground-muted"
                  >
                    #{item.index}
                  </AppText>
                </View>
                <View className="min-w-0 flex-1 gap-0.5">
                  <AppText
                    textRole="body"
                    numberOfLines={2}
                    className="text-sm leading-5 text-foreground"
                  >
                    {item.summary}
                  </AppText>
                  <View className="flex-row items-center gap-2">
                    {item.timeLabel.length > 0 ? (
                      <AppText textRole="micro" className="tabular-nums text-foreground-secondary">
                        {item.timeLabel}
                      </AppText>
                    ) : null}
                    {item.attachmentCount > 0 ? (
                      <AppText textRole="micro" className="text-foreground-secondary">
                        · {item.attachmentCount} 个附件
                      </AppText>
                    ) : null}
                  </View>
                </View>
                <SymbolView
                  name="chevron.right"
                  size={12}
                  tintColorClassName="accent-icon-subtle"
                />
              </Pressable>
            ))}
          </View>
        )}
      </ScrollView>
    </Sheet>
  );
}
