import { useLocale } from "gt-react";

import { readUiLocale, type UiLocale } from "~/i18n";
import { isChineseLocale } from "~/i18n/customLocale";

const PET_ZH_CN = {
  // Stage & settings popover
  "Pixel pet stage": "像素小宠物舞台",
  "Pixel pet settings": "像素小宠物设置",
  "Pet stage mode": "运行模式",
  "Mode vivid": "灵动完整",
  "Mode vivid hint": "动作与互动按像素节拍流畅播放，静止自动休眠",
  "Mode quiet": "静谧低耗",
  "Mode quiet hint": "仅在状态变化或点击时按需重绘，零后台循环",
  "Mode off": "彻底关闭",
  "Mode off hint": "隐藏全部宠物并停止渲染（零消耗）",
  "Reduced motion active": "已检测到系统减少动态效果，自动切为按需静谧重绘",
  "Active companions": "上场伙伴（1~4 只）",
  "On duty": "当班",
  "Keep at least one pet": "至少保留 1 只宠物，想隐藏请选「彻底关闭」",
  "Quick treats": "随手投喂",
  "Feed donut": "喂甜甜圈",
  "Feed coffee": "喂热咖啡",
  "Open stage settings": "打开舞台设置",
  "Pet controls hint": "轻点戳一戳 · 长按摸头 · 拖拽可叠 4 层 · 右键投喂",
  "Pet action aria": "{name}（{faction}），点击互动、长按摸头、拖拽叠叠乐或右键投喂",
  "Show pixel pets": "展开像素小宠物设置",

  // Pet names & factions
  "Pet crab name": "暖橙小蟹",
  "Pet crab faction": "Claude",
  "Pet cat name": "紫星小猫",
  "Pet cat faction": "Gemini",
  "Pet dragon name": "银白小龙",
  "Pet dragon faction": "Codex / GPT",
  "Pet whale name": "沧蓝小鲸",
  "Pet whale faction": "DeepSeek / 自定义",

  // Session & handoff bubbles
  "Bubble handoff": "{name}来当班！",
  "Bubble approval": "等你确认一下~",
  "Bubble celebrate": "大功告成！",
  "Bubble error": "呜，出错啦…",

  // Poke reactions (1..4+)
  "Bubble poke 1 crab": "咔嚓！找我呀？",
  "Bubble poke 1 cat": "喵？在叫我吗~",
  "Bubble poke 1 dragon": "呼？怎么啦！",
  "Bubble poke 1 whale": "噗通！我在呢~",
  "Bubble poke 2": "痒痒的别闹啦~",
  "Bubble poke 3": "再戳我可要生气咯！",
  "Bubble poke angry": "哼！要投喂才哄得好！",

  // Petted / treat / stack bubbles
  "Bubble petted": "呼噜噜~ 好舒服",
  "Bubble calmed": "好吧，原谅你啦~",
  "Bubble donut": "甜甜圈超好吃！",
  "Bubble coffee": "热咖啡续命成功！",
  "Bubble stack": "叠叠乐 x{count}！",
  "Bubble stack full": "4 层到顶啦，站旁边~",
} as const satisfies Record<string, string>;

export type PetCopyKey = keyof typeof PET_ZH_CN;

const PET_EN_OVERRIDES: Partial<Record<PetCopyKey, string>> = {
  "Mode vivid": "Vivid",
  "Mode vivid hint": "Pixel-beat motion during activity, auto-sleeps when idle",
  "Mode quiet": "Quiet low-power",
  "Mode quiet hint": "Redraws only on state change or interaction, zero loop",
  "Mode off": "Off",
  "Mode off hint": "Hide all pets and stop rendering (0fps)",
  "Reduced motion active": "Reduced motion enabled; using on-demand quiet redraws",
  "Active companions": "Companions (1-4)",
  "Keep at least one pet": "Keep at least 1 pet enabled, or choose Off to hide",
  "Pet controls hint": "Tap to poke, hold to pet, drag to stack (up to 4), right-click to feed",
  "Pet action aria":
    "{name} ({faction}): click to poke, hold to pet, drag to stack, right-click to feed",
  "Pet crab name": "Coral Crab",
  "Pet crab faction": "Claude",
  "Pet cat name": "Starlight Cat",
  "Pet cat faction": "Gemini",
  "Pet dragon name": "Frost Dragon",
  "Pet dragon faction": "Codex / GPT",
  "Pet whale name": "Azure Whale",
  "Pet whale faction": "DeepSeek / Custom",
  "Bubble handoff": "{name} on duty!",
  "Bubble approval": "Needs your input!",
  "Bubble celebrate": "All done!",
  "Bubble error": "Oops, hit a snag...",
  "Bubble poke 1 crab": "Snip! Need a hand?",
  "Bubble poke 1 cat": "Meow? Calling me?",
  "Bubble poke 1 dragon": "Huff? What is up!",
  "Bubble poke 1 whale": "Splash! Right here!",
  "Bubble poke 2": "Hehe, that tickles!",
  "Bubble poke 3": "Hey, one more poke and I pout!",
  "Bubble poke angry": "Hmph! Treats only!",
  "Bubble petted": "Purr~ feels nice",
  "Bubble calmed": "Okay, forgiven~",
  "Bubble donut": "Yum, glazed donut!",
  "Bubble coffee": "Warm coffee boost!",
  "Bubble stack": "Stack x{count}!",
  "Bubble stack full": "Max 4 stack, hopping beside!",
};

function interpolate(template: string, values?: Readonly<Record<string, unknown>>): string {
  if (!values) return template;
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (placeholder, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : placeholder,
  );
}

function petText(
  key: PetCopyKey,
  values?: Readonly<Record<string, unknown>>,
  locale: UiLocale = readUiLocale(),
): string {
  const template = locale === "zh-CN" ? PET_ZH_CN[key] : (PET_EN_OVERRIDES[key] ?? key);
  return interpolate(template, values);
}

export function usePetText() {
  const requestedLocale = useLocale();
  const locale: UiLocale = isChineseLocale(requestedLocale) ? "zh-CN" : "en";
  return (key: PetCopyKey, values?: Readonly<Record<string, unknown>>) =>
    petText(key, values, locale);
}

export const PET_NAME_COPY_KEY = {
  crab: "Pet crab name",
  cat: "Pet cat name",
  dragon: "Pet dragon name",
  whale: "Pet whale name",
} as const satisfies Record<"crab" | "cat" | "dragon" | "whale", PetCopyKey>;

export const PET_FACTION_COPY_KEY = {
  crab: "Pet crab faction",
  cat: "Pet cat faction",
  dragon: "Pet dragon faction",
  whale: "Pet whale faction",
} as const satisfies Record<"crab" | "cat" | "dragon" | "whale", PetCopyKey>;

export const PET_POKE_ONE_COPY_KEY = {
  crab: "Bubble poke 1 crab",
  cat: "Bubble poke 1 cat",
  dragon: "Bubble poke 1 dragon",
  whale: "Bubble poke 1 whale",
} as const satisfies Record<"crab" | "cat" | "dragon" | "whale", PetCopyKey>;

export const PET_MODE_IDS = ["vivid", "quiet", "off"] as const;

export const PET_MODE_LABEL_KEY = {
  vivid: "Mode vivid",
  quiet: "Mode quiet",
  off: "Mode off",
} as const satisfies Record<(typeof PET_MODE_IDS)[number], PetCopyKey>;

export const PET_MODE_HINT_KEY = {
  vivid: "Mode vivid hint",
  quiet: "Mode quiet hint",
  off: "Mode off hint",
} as const satisfies Record<(typeof PET_MODE_IDS)[number], PetCopyKey>;
