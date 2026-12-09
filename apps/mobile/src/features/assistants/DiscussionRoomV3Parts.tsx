import * as Haptics from "expo-haptics";
import { msg, useGT, useMessages } from "gt-react-native";
import { Pressable, StyleSheet, View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";

import { ProviderIcon, resolveAgentProductName } from "../../components/ProviderIcon";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { getGlimmerDepthTokens, GLIMMER_TABULAR_NUM_STYLE } from "../../lib/glimmerDepthSurface";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

export interface DiscussionStarterTemplate {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly prompt: string;
}

export const DISCUSSION_STARTER_TEMPLATES: readonly DiscussionStarterTemplate[] = [
  {
    id: "cross-review",
    title: msg("Cross-model plan review"),
    description: msg("Critique architecture, edge cases, and risks independently, then converge"),
    prompt: msg(
      "Please cross-review the current plan independently from architecture complexity, edge cases, and change risk.",
    ),
  },
  {
    id: "root-cause",
    title: msg("Parallel error root-cause triage"),
    description: msg("Read code and logs in parallel to converge on the real cause"),
    prompt: msg(
      "Please inspect the recent changes and error logs independently, identify the likeliest root cause, and list verification steps.",
    ),
  },
  {
    id: "paper-audit",
    title: msg("Paper logic and consistency review"),
    description: msg("Check argument gaps, numeric consistency, and section flow"),
    prompt: msg(
      "Please review this chapter for argument logic, data consistency, and alignment between figures and conclusions.",
    ),
  },
] as const;

export interface DiscussionMemberChipModel {
  readonly key: string;
  readonly provider: string;
  readonly productName: string;
  readonly stateLabel: string;
  readonly mentionText: string;
}

export function resolveDiscussionMemberProvider(input: {
  readonly provider?: string | null | undefined;
  readonly name?: string | null | undefined;
  readonly model?: string | null | undefined;
}): string {
  const hint = `${input.provider ?? ""} ${input.name ?? ""} ${input.model ?? ""}`.toLowerCase();
  if (hint.includes("claude") || hint.includes("anthropic")) return "claudeAgent";
  if (hint.includes("gemini") || hint.includes("antigravity") || hint.includes("neon")) {
    return "antigravity";
  }
  if (hint.includes("devin")) return "acpRegistry_devin";
  if (hint.includes("codex") || hint.includes("openai") || hint.includes("gpt")) return "codex";
  return input.provider ?? "codex";
}

export function DiscussionMembersHeaderButton(props: {
  readonly onPress: () => void;
  readonly accessibilityLabel: string;
}) {
  const { themeAppearance } = useAppearancePreferences();
  const tokens = getGlimmerDepthTokens(themeAppearance);
  return (
    <Pressable
      testID="discussion-members-button"
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      onPress={() => {
        void Haptics.selectionAsync();
        props.onPress();
      }}
      style={({ pressed }) => ({
        width: 44,
        height: 44,
        borderRadius: 9999,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: tokens.pillBg,
        borderWidth: 1,
        borderColor: tokens.line,
        opacity: pressed ? 0.78 : 1,
        ...tokens.cardShadow,
      })}
    >
      <Svg width={18} height={18} viewBox="0 0 20 20" fill="none">
        <Circle cx={7.5} cy={7.2} r={2.7} stroke={tokens.t1} strokeWidth={1.55} />
        <Path
          d="M2.8 15.8a4.7 4.7 0 0 1 9.4 0M14.8 7.5v5M12.3 10h5"
          stroke={tokens.t1}
          strokeWidth={1.55}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
    </Pressable>
  );
}

/**
 * 3-column member pill strip matching 手机-09-群聊.html (m-room-strip / m-member-chip).
 */
export function DiscussionMemberStrip(props: {
  readonly members: readonly DiscussionMemberChipModel[];
  readonly onMention: (mentionText: string) => void;
}) {
  const { themeAppearance } = useAppearancePreferences();
  const tokens = getGlimmerDepthTokens(themeAppearance);

  return (
    <View
      testID="discussion-member-strip"
      style={{
        paddingHorizontal: 16,
        paddingTop: 4,
        paddingBottom: 8,
        flexDirection: "row",
        flexWrap: props.members.length > 3 ? "wrap" : "nowrap",
        gap: 6,
      }}
    >
      {props.members.map((member) => (
        <Pressable
          key={member.key}
          testID={`discussion-member-chip-${member.key}`}
          accessibilityRole="button"
          accessibilityLabel={`${member.productName} ${member.stateLabel}`}
          hitSlop={{ top: 6, bottom: 6, left: 2, right: 2 }}
          onPress={() => {
            void Haptics.selectionAsync();
            props.onMention(member.mentionText);
          }}
          style={({ pressed }) => ({
            flex: props.members.length >= 2 && props.members.length <= 3 ? 1 : undefined,
            minWidth: 0,
            minHeight: 32,
            paddingHorizontal: props.members.length === 1 ? 12 : 8,
            paddingVertical: 5,
            borderRadius: 9999,
            backgroundColor: tokens.surfaceCard,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: 4,
            opacity: pressed ? 0.78 : 1,
          })}
        >
          <ProviderIcon provider={member.provider} size={14} />
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={1.25}
            style={{ fontSize: 12.5, color: tokens.t1, fontWeight: "400", flexShrink: 1 }}
          >
            {member.productName}
          </Text>
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={1.25}
            style={{ fontSize: 12, color: tokens.t3 }}
          >
            {member.stateLabel}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

/**
 * Starter empty stage matching 手机-09-群聊.html (m-room-hero + m-tpl-sec + m-tpl-card).
 */
export function DiscussionStarterTemplatesBody(props: {
  readonly memberProviders: readonly string[];
  readonly onSelectTemplate: (promptText: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { themeAppearance } = useAppearancePreferences();
  const tokens = getGlimmerDepthTokens(themeAppearance);
  const castProviders =
    props.memberProviders.length > 0
      ? [...new Set(props.memberProviders)].slice(0, 4)
      : (["claudeAgent", "codex", "antigravity"] as const);

  return (
    <View
      style={{
        flexGrow: 1,
        justifyContent: "center",
        paddingHorizontal: 16,
        paddingTop: 14,
        paddingBottom: 10,
        gap: 18,
      }}
    >
      <View style={{ alignItems: "center", gap: 12 }}>
        <View
          testID="discussion-cast-pill"
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 12,
            paddingVertical: 10,
            paddingHorizontal: 18,
            borderRadius: 9999,
            backgroundColor: tokens.surfaceCard,
          }}
        >
          {castProviders.map((provider) => (
            <ProviderIcon key={provider} provider={provider} size={22} />
          ))}
        </View>
        <Text
          style={{
            fontSize: 18,
            fontWeight: "600",
            lineHeight: 24,
            letterSpacing: -0.27,
            color: tokens.t1,
            textAlign: "center",
          }}
        >
          {gt("Pick a template to start, or send a topic")}
        </Text>
      </View>

      <View style={{ gap: 7 }}>
        <Text style={{ paddingHorizontal: 4, fontSize: 12.5, color: tokens.t3 }}>
          {gt("Common discussion templates")}
        </Text>
        <View
          testID="discussion-templates-card"
          style={{
            backgroundColor: tokens.surfaceCard,
            borderRadius: 18,
            paddingVertical: 2,
            paddingHorizontal: 14,
          }}
        >
          {DISCUSSION_STARTER_TEMPLATES.map((template, index) => (
            <Pressable
              key={template.id}
              testID={`discussion-template-${template.id}`}
              accessibilityRole="button"
              onPress={() => {
                void Haptics.selectionAsync();
                props.onSelectTemplate(m(template.prompt));
              }}
              style={({ pressed }) => ({
                minHeight: 62,
                paddingVertical: 12,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                borderTopWidth: index > 0 ? StyleSheet.hairlineWidth : 0,
                borderTopColor: tokens.line,
                opacity: pressed ? 0.72 : 1,
              })}
            >
              <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                <Text style={{ fontSize: 15, fontWeight: "500", color: tokens.t1, lineHeight: 20 }}>
                  {m(template.title)}
                </Text>
                <Text style={{ fontSize: 13, color: tokens.t2, lineHeight: 18 }}>
                  {m(template.description)}
                </Text>
              </View>
              <Svg width={15} height={15} viewBox="0 0 16 16" fill="none">
                <Path
                  d="m6 4 4 4-4 4"
                  stroke={tokens.t3}
                  strokeWidth={1.5}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </Svg>
            </Pressable>
          ))}
        </View>
      </View>
    </View>
  );
}

/**
 * Floating rounded composer pill matching 手机-09-群聊.html (bottom-dock / composer-pill).
 */
export function DiscussionComposerPill(props: {
  readonly value: string;
  readonly onChangeText: (text: string) => void;
  readonly onSend: () => void;
  readonly onStop?: (() => void) | undefined;
  readonly onPlusPress: () => void;
  readonly canSend: boolean;
  readonly canStop: boolean;
  readonly stopping?: boolean | undefined;
  readonly bottomMargin: number;
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const tokens = getGlimmerDepthTokens(themeAppearance);

  return (
    <View style={{ paddingHorizontal: 12, paddingTop: 6, paddingBottom: props.bottomMargin }}>
      <View
        style={{
          minHeight: 52,
          borderRadius: 28,
          backgroundColor: tokens.surfaceCard,
          paddingLeft: 8,
          paddingRight: 6,
          paddingVertical: 6,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          ...tokens.cardShadow,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Group options")}
          hitSlop={6}
          onPress={() => {
            void Haptics.selectionAsync();
            props.onPlusPress();
          }}
          style={({ pressed }) => ({
            width: 36,
            height: 36,
            borderRadius: 9999,
            alignItems: "center",
            justifyContent: "center",
            opacity: pressed ? 0.65 : 1,
          })}
        >
          <Svg width={20} height={20} viewBox="0 0 20 20" fill="none">
            <Path
              d="M10 4.5v11M4.5 10h11"
              stroke={tokens.t2}
              strokeWidth={1.65}
              strokeLinecap="round"
            />
          </Svg>
        </Pressable>

        <AppTextInput
          testID="discussion-composer-input"
          accessibilityLabel={gt("Enter discussion topic")}
          placeholder={gt("Enter a topic, or tap a member to address…")}
          value={props.value}
          onChangeText={props.onChangeText}
          multiline
          className="min-h-0 border-0 bg-transparent px-0 py-0"
          style={{
            flex: 1,
            maxHeight: 112,
            fontSize: 15,
            lineHeight: 20,
            color: tokens.t1,
            paddingVertical: 6,
            borderWidth: 0,
            backgroundColor: "transparent",
          }}
        />

        {props.canStop && props.onStop ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Stop running members")}
            hitSlop={6}
            disabled={props.stopping}
            onPress={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
              props.onStop?.();
            }}
            style={({ pressed }) => ({
              width: 36,
              height: 36,
              borderRadius: 9999,
              backgroundColor: tokens.paceOver,
              alignItems: "center",
              justifyContent: "center",
              opacity: props.stopping ? 0.5 : pressed ? 0.8 : 1,
            })}
          >
            <View
              style={{ width: 12, height: 12, borderRadius: 2.5, backgroundColor: "#FFFFFF" }}
            />
          </Pressable>
        ) : (
          <Pressable
            testID="discussion-send-button"
            accessibilityRole="button"
            accessibilityLabel={gt("Send topic")}
            hitSlop={6}
            disabled={!props.canSend}
            onPress={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
              props.onSend();
            }}
            style={({ pressed }) => ({
              width: 36,
              height: 36,
              borderRadius: 9999,
              backgroundColor: props.canSend ? tokens.accent : tokens.surfaceSubtle,
              alignItems: "center",
              justifyContent: "center",
              opacity: pressed ? 0.8 : 1,
            })}
          >
            <Svg width={16} height={16} viewBox="0 0 16 16" fill="none">
              <Path
                d="M8 12.5V3.5M4.2 7.2 8 3.5l3.8 3.7"
                stroke={props.canSend ? "#FFFFFF" : tokens.t3}
                strokeWidth={1.85}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </Svg>
          </Pressable>
        )}
      </View>
    </View>
  );
}

export function formatDiscussionProductLabel(input: {
  readonly provider?: string | null | undefined;
  readonly name?: string | null | undefined;
}): string {
  const provider = resolveDiscussionMemberProvider(input);
  const product = resolveAgentProductName({ provider });
  if (product === "Claude" || product === "Codex" || product === "Gemini" || product === "Devin") {
    return product;
  }
  return input.name?.trim() || product;
}

export const DISCUSSION_SUBTITLE_STYLE = GLIMMER_TABULAR_NUM_STYLE;
