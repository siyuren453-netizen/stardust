import type { fileTransferScreenHeaderContent } from "./FileTransferScreenHeader";
/* oxlint-disable t3code/no-untranslated-copy -- custom mobile file transfer screen intentionally renders concise Chinese UI copy */

import { View, StyleSheet, Pressable } from "react-native";
import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { GlimmerLampDot } from "../components/ui/GlimmerLampDot";
import { Notice } from "../components/ui/Notice";
import { cn } from "../lib/cn";
import { GLIMMER_TABULAR_NUM_STYLE } from "../lib/glimmerDepthSurface";
import { formatFileTransferSize } from "./fileTransfer";
import type { useFileTransferScreenData } from "./useFileTransferScreenData";
import type { createFileTransferScreenActions } from "./createFileTransferScreenActions";

export function fileTransferDropboxSectionContent({
  tokens,
  sharedTopHeader,
  maxFileBytes,
  retentionDays,
  transferBusy,
  handleTakePhoto,
  surface,
  handlePickMedia,
  handlePickDocuments,
  textDraft,
  sendingText,
  setTextDraft,
  handlePasteText,
  handleSendText,
  currentSync,
  items,
  props,
  initialLoading,
}: Pick<
  ReturnType<typeof useFileTransferScreenData>,
  | "maxFileBytes"
  | "retentionDays"
  | "transferBusy"
  | "surface"
  | "textDraft"
  | "sendingText"
  | "setTextDraft"
  | "currentSync"
  | "items"
  | "props"
  | "initialLoading"
> &
  Pick<
    ReturnType<typeof createFileTransferScreenActions>,
    | "tokens"
    | "handleTakePhoto"
    | "handlePickMedia"
    | "handlePickDocuments"
    | "handlePasteText"
    | "handleSendText"
  > & {
    readonly sharedTopHeader: ReturnType<typeof fileTransferScreenHeaderContent>["sharedTopHeader"];
  }) {
  const dropboxHeaderElement = (
    <View className={cn("gap-3", !tokens && "pb-3")}>
      {sharedTopHeader}

      {/* Existing v1 Dropbox ("中转箱") */}
      <View
        className={cn("gap-3.5", !tokens && "rounded-2xl border border-border-subtle bg-card p-4")}
        style={
          tokens
            ? {
                paddingHorizontal: 20,
                paddingTop: 12,
                paddingBottom: 16,
                borderBottomWidth: 1,
                borderBottomColor: tokens.line,
              }
            : { borderWidth: StyleSheet.hairlineWidth }
        }
      >
        <View className="flex-row items-center justify-between gap-2">
          <AppText
            textRole="caption"
            className={cn("font-t3-semibold", !tokens && "text-foreground")}
            style={
              tokens
                ? { fontSize: 13, lineHeight: 18, fontWeight: "600", color: tokens.t2 }
                : undefined
            }
          >
            发送到电脑 / 其他设备
          </AppText>
          <AppText
            textRole="micro"
            className={cn("tabular-nums", !tokens && "text-foreground-tertiary")}
            style={
              tokens ? [GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12, color: tokens.t3 }] : undefined
            }
          >
            上限 {formatFileTransferSize(maxFileBytes)} · 保留 {retentionDays} 天
          </AppText>
        </View>

        <View className="flex-row gap-2.5">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="直接拍照上传"
            disabled={transferBusy}
            onPress={() => void handleTakePhoto()}
            className={cn(
              "flex-1 items-center gap-1.5 px-2 py-2.5 active:opacity-70",
              !tokens && "rounded-xl border border-border-subtle bg-subtle",
              transferBusy && "opacity-55",
            )}
            style={tokens ? surface.panelStyle : { borderWidth: StyleSheet.hairlineWidth }}
          >
            <View
              className={cn(
                "h-8 w-8 shrink-0 items-center justify-center rounded-full",
                !tokens && "rounded-xl bg-primary",
              )}
              style={tokens ? surface.invertedButtonStyle : undefined}
            >
              <SymbolView
                name="camera"
                size={15}
                tintColor={tokens?.invInk}
                tintColorClassName={tokens ? undefined : "accent-primary-foreground"}
              />
            </View>
            <AppText
              textRole="footnote"
              numberOfLines={1}
              className={cn("font-t3-semibold", !tokens && "text-foreground")}
              style={tokens ? { fontSize: 13, fontWeight: "500", color: tokens.t1 } : undefined}
            >
              直接拍照
            </AppText>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="从相册选择照片或视频上传"
            disabled={transferBusy}
            onPress={() => void handlePickMedia()}
            className={cn(
              "flex-1 items-center gap-1.5 px-2 py-2.5 active:opacity-70",
              !tokens && "rounded-xl border border-border-subtle bg-subtle",
              transferBusy && "opacity-55",
            )}
            style={tokens ? surface.panelStyle : { borderWidth: StyleSheet.hairlineWidth }}
          >
            <View
              className={cn(
                "h-8 w-8 shrink-0 items-center justify-center rounded-full",
                !tokens && "rounded-xl bg-primary",
              )}
              style={tokens ? surface.invertedButtonStyle : undefined}
            >
              <SymbolView
                name="photo"
                size={15}
                tintColor={tokens?.invInk}
                tintColorClassName={tokens ? undefined : "accent-primary-foreground"}
              />
            </View>
            <AppText
              textRole="footnote"
              numberOfLines={1}
              className={cn("font-t3-semibold", !tokens && "text-foreground")}
              style={tokens ? { fontSize: 13, fontWeight: "500", color: tokens.t1 } : undefined}
            >
              选相册
            </AppText>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="选择任意文件上传"
            disabled={transferBusy}
            onPress={() => void handlePickDocuments()}
            className={cn(
              "flex-1 items-center gap-1.5 px-2 py-2.5 active:opacity-70",
              !tokens && "rounded-xl border border-border-subtle bg-subtle",
              transferBusy && "opacity-55",
            )}
            style={tokens ? surface.panelStyle : { borderWidth: StyleSheet.hairlineWidth }}
          >
            <View
              className={cn(
                "h-8 w-8 shrink-0 items-center justify-center rounded-full",
                !tokens && "rounded-xl bg-primary",
              )}
              style={tokens ? surface.invertedButtonStyle : undefined}
            >
              <SymbolView
                name="folder"
                size={15}
                tintColor={tokens?.invInk}
                tintColorClassName={tokens ? undefined : "accent-primary-foreground"}
              />
            </View>
            <AppText
              textRole="footnote"
              numberOfLines={1}
              className={cn("font-t3-semibold", !tokens && "text-foreground")}
              style={tokens ? { fontSize: 13, fontWeight: "500", color: tokens.t1 } : undefined}
            >
              选文件
            </AppText>
          </Pressable>
        </View>

        <View
          className={cn("gap-2.5 pt-3", !tokens && "border-t border-border-subtle")}
          style={
            tokens
              ? {
                  borderTopWidth: 1,
                  borderTopColor: tokens.line,
                }
              : undefined
          }
        >
          <View className="flex-row items-center justify-between gap-2">
            <AppText
              textRole="caption"
              className={cn("font-t3-medium", !tokens && "text-foreground-muted")}
              style={tokens ? { fontSize: 13, color: tokens.t2 } : undefined}
            >
              发文字 / 链接
            </AppText>
            <View className="flex-row items-center gap-2">
              {textDraft.length > 0 ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="清空文字输入"
                  disabled={sendingText}
                  onPress={() => setTextDraft("")}
                  hitSlop={8}
                  className="rounded-lg px-2 py-1 active:opacity-65"
                >
                  <AppText
                    textRole="micro"
                    className={cn("font-t3-medium", !tokens && "text-foreground-muted")}
                    style={tokens ? { color: tokens.t3 } : undefined}
                  >
                    清空
                  </AppText>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="从剪贴板粘贴文字"
                disabled={sendingText}
                onPress={() => void handlePasteText()}
                hitSlop={8}
                className={cn(
                  "flex-row items-center gap-1 rounded-full px-2.5 py-1 active:opacity-70",
                  !tokens && "rounded-lg bg-subtle",
                )}
                style={tokens ? surface.pillStyle : undefined}
              >
                <SymbolView
                  name="doc.on.doc"
                  size={12}
                  tintColor={tokens?.t2}
                  tintColorClassName={tokens ? undefined : "accent-primary"}
                />
                <AppText
                  textRole="micro"
                  className={cn("font-t3-medium", !tokens && "text-primary-text")}
                  style={tokens ? { color: tokens.t1 } : undefined}
                >
                  粘贴
                </AppText>
              </Pressable>
            </View>
          </View>

          <AppTextInput
            accessibilityLabel="文件互传文字输入框"
            value={textDraft}
            onChangeText={setTextDraft}
            placeholder="输入或粘贴文字、网址、验证码，跨端立即可见…"
            multiline
            textAlignVertical="top"
            style={[{ minHeight: 74, maxHeight: 160, paddingTop: 10 }, surface.inputStyle]}
          />

          <View className="flex-row items-center justify-end">
            {tokens ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="发送文字"
                disabled={sendingText || textDraft.trim().length === 0}
                onPress={() => void handleSendText()}
                className={cn(
                  "flex-row items-center gap-1.5 rounded-full px-4 py-2 active:opacity-75",
                  (sendingText || textDraft.trim().length === 0) && "opacity-45",
                )}
                style={surface.invertedButtonStyle}
              >
                {sendingText ? (
                  <AppActivityIndicator size="small" color={tokens.invInk} />
                ) : (
                  <SymbolView name="arrow.up.circle" size={14} tintColor={tokens.invInk} />
                )}
                <AppText
                  style={{
                    fontSize: 13,
                    lineHeight: 18,
                    fontWeight: "600",
                    color: tokens.invInk,
                  }}
                >
                  发送文字
                </AppText>
              </Pressable>
            ) : (
              <Button
                label="发送文字"
                icon="arrow.up.circle"
                tone="primary"
                size="compact"
                loading={sendingText}
                disabled={sendingText || textDraft.trim().length === 0}
                onPress={() => void handleSendText()}
              />
            )}
          </View>
        </View>
      </View>

      {currentSync?.error ? (
        <View style={tokens ? { paddingHorizontal: 16 } : undefined}>
          <Notice message={currentSync.error} tone="danger" icon="exclamationmark.triangle" />
        </View>
      ) : null}

      <View
        className="flex-row items-center justify-between"
        style={
          tokens
            ? { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 4 }
            : { paddingHorizontal: 4 }
        }
      >
        <AppText
          textRole="caption"
          className={cn("font-t3-semibold", !tokens && "text-foreground-muted")}
          style={
            tokens
              ? [GLIMMER_TABULAR_NUM_STYLE, { fontSize: 13, fontWeight: "600", color: tokens.t2 }]
              : undefined
          }
        >
          最近互传（{items.length}）
        </AppText>
        <View className="flex-row items-center gap-2">
          {tokens ? (
            <GlimmerLampDot appearance={props.appearance} size="sm" />
          ) : (
            <View className="h-1.5 w-1.5 rounded-full bg-primary" />
          )}
          <AppText
            textRole="micro"
            className={cn(!tokens && "text-foreground-tertiary")}
            style={tokens ? { fontSize: 12, color: tokens.lampText } : undefined}
          >
            实时同步中
          </AppText>
        </View>
      </View>
    </View>
  );

  const dropboxEmptyElement = initialLoading ? (
    <View className="items-center justify-center py-10">
      <AppActivityIndicator
        color={tokens?.lampText}
        colorClassName={tokens ? undefined : "accent-primary"}
      />
    </View>
  ) : (
    <View
      className={cn(
        "items-center gap-2 px-5 py-10",
        !tokens && "rounded-2xl border border-border-subtle bg-card",
      )}
      style={!tokens ? { borderWidth: StyleSheet.hairlineWidth } : undefined}
    >
      <SymbolView
        name="arrow.left.arrow.right"
        size={24}
        tintColor={tokens?.t3}
        tintColorClassName={tokens ? undefined : "accent-icon-muted"}
      />
      <AppText
        textRole="footnote"
        className={cn("font-t3-semibold", !tokens && "text-foreground")}
        style={tokens ? { fontSize: 15, color: tokens.t1 } : undefined}
      >
        还没有互传记录
      </AppText>
      <AppText
        textRole="caption"
        className={cn("text-center leading-5", !tokens && "text-foreground-muted")}
        style={tokens ? { color: tokens.t3 } : undefined}
      >
        在上方选择文件、照片或发送文字，电脑和手机两端会实时同步显示。
      </AppText>
    </View>
  );

  return { dropboxHeaderElement, dropboxEmptyElement };
}
