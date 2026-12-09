import { useLocale } from "gt-react";

import { readUiLocale, type UiLocale } from "~/i18n";
import { isChineseLocale } from "~/i18n/customLocale";
import { platformShortcutText } from "~/lib/platformShortcutText";

const ERGONOMICS_ZH_CN = {
  // Workspace spaces (Code / Chat)
  "Workspace space switcher": "空间模式切换",
  "Code space": "代码",
  "Chat space": "轻聊",
  "Switch to code space": "切换到代码空间（完整项目与分支）",
  "Switch to chat space": "切换到轻聊空间（清爽文件夹对话视图）",
  "New chat": "新建对话",
  "New folder": "新建文件夹",
  "Folder name placeholder": "输入文件夹名称…",
  "Folder name": "文件夹名称",
  Create: "创建",
  Save: "保存",
  Cancel: "取消",
  Rename: "重命名",
  "Rename folder": "重命名文件夹",
  Delete: "删除",
  "Delete folder": "删除文件夹",
  "Confirm delete folder": "确认删除？",
  "Move to folder": "归类到文件夹",
  "Remove from folder": "移出文件夹",
  "No folders yet": "暂无文件夹",
  "No threads in folder": "暂无会话",
  "Uncategorized chats": "未归类会话",
  "No chats yet": "还没有会话，点上方按钮开始轻聊",
  "Untitled chat": "未命名对话",
  "Default folder writing": "写作与论文",
  "Default folder study": "学习研究",
  "Default folder daily": "日常提问",

  // Ghost text suggestions & composer hint
  "Ghost text hint label": "续写建议",
  "Accept with Tab": "Tab 采纳",
  "Accept ghost suggestion": "按 Tab 或点击采纳这条续写建议",
  "Dismiss ghost suggestion": "忽略本次建议",
  "Ghost suggestion pending error": "请结合上面的报错日志定位根因，并给出最小改动修复方案。",
  "Ghost suggestion error reply": "请针对这个报错直接修复并验证是否通过。",
  "Ghost suggestion code change": "帮我跑一下相关测试和类型检查，确认没有回归。",
  "Ghost suggestion plan": "就按你推荐的方案直接落地实现吧。",
  "Ghost suggestion writing": "把这一版再精简自然一点，去掉冗余表达。",
  "Ghost suggestion confirm": "可以，继续按这个思路处理。",
  "Ghost suggestion general": "展开讲讲关键细节，并给出下一步建议。",

  // Assistant selection /btw side chat
  "Side chat ask": "旁白追问",
  "Side chat ask tooltip": "用 /btw 在旁白对话里追问选中内容（Alt+B）",

  // Long code block manual collapse
  "Collapse · {count} lines": "折叠 · {count} 行",
  "Expand all {count} lines": "展开全部 {count} 行",
  "Collapse long code block": "手动折叠这段超长代码（仅预览前 12 行）",
  "Expand full code block": "展开查看全部代码",
  "Expand remaining {count} lines": "展开剩余 {count} 行",

  // Appearance settings card: Ergonomics, dual spaces, performance, wallpaper
  "Ergonomics & visual comfort": "空间、顺手增强与主题安全壁纸",
  "Dual workspace spaces": "代码 / 轻聊双空间",
  "Dual workspace spaces description":
    "开启后在侧栏顶部显示「代码 / 轻聊」切换条；轻聊模式用自定义文件夹收纳对话，隐藏代码项目与分支干扰。",
  "Composer ghost text": "输入框幽灵续写提示",
  "Composer ghost text description":
    "输入框为空时根据上一条助手回复给出轻声下一步建议，按 Tab 一键填入，打字即消失。",
  "Performance preset": "视觉与性能预设",
  "Performance preset description":
    "按使用场景调节毛玻璃、装饰动效与合成层开销，随时可一键切回全效果。",
  "Performance full": "全效果",
  "Performance full detail": "保留全部毛玻璃与原生过渡效果",
  "Performance focus": "专注低干扰",
  "Performance focus detail": "弱化背景粒子与次要装饰，降低毛玻璃强度",
  "Performance quiet": "静音省电",
  "Performance quiet detail": "关闭毛玻璃、粒子与过渡动画，严格 0fps 静止省电",
  "Theme-safe custom wallpaper": "主题安全自定义壁纸",
  "Theme-safe custom wallpaper description":
    "作为全局底层壁纸叠加，不修改任何主题变量，保持原版与自定主题配色和文字对比度完好。",
  "Enable wallpaper": "显示自定义壁纸",
  "Upload wallpaper": "上传本地图片",
  "Replace wallpaper": "更换壁纸",
  "Clear wallpaper": "清除壁纸",
  "Wallpaper ready": "已保存本机壁纸（独立存储，不占用配置备份体积）",
  "Wallpaper empty": "尚未上传图片（支持 PNG / JPG / WebP / GIF / AVIF，不超过 3 MB）",
  "Wallpaper invalid type": "仅支持 PNG、JPEG、WebP、GIF 或 AVIF 格式图片。",
  "Wallpaper too large": "图片大小超过 3 MB 上限，请压缩后再试。",
  "Wallpaper read failed": "无法读取所选图片文件，请重试。",
  "Wallpaper storage full": "浏览器本地存储空间不足，请换一张更小的图片后再试。",
  "Wallpaper opacity": "壁纸不透明度",
  "Wallpaper blur": "背景模糊度",
  "Wallpaper scrim": "主题压暗遮罩",
  "Reset wallpaper tuning": "恢复默认壁纸参数",

  // Build progress card extensions
  "Build artifact pushed to transfer": "产物已推送到中转箱",
  "Build artifact push failed": "推送中转箱失败",
  "Hide error tail": "收起尾部报错",
  "Show error tail": "查看尾部报错",
  "Source thread": "来源会话",
  "Pushing to transfer": "推送中…",
  "Pushed to transfer": "已推中转箱",
  "Push to transfer": "推到中转箱",
  "History ({count})": "历史 ({count})",
  "Recent completed builds ({count})": "最近已完成构建（{count}）",
  "Building in progress": "构建中",
  "Elapsed {duration}": "已耗时 {duration}",
} as const satisfies Record<string, string>;

export type ErgonomicsCopyKey = keyof typeof ERGONOMICS_ZH_CN;

const ERGONOMICS_EN_OVERRIDES: Partial<Record<ErgonomicsCopyKey, string>> = {
  "Code space": "Code",
  "Chat space": "Chat",
  "Switch to code space": "Switch to Code space (full projects & branches)",
  "Switch to chat space": "Switch to Chat space (clean folder view)",
  "Folder name placeholder": "Folder name...",
  "Confirm delete folder": "Delete folder?",
  "No chats yet": "No chats yet. Start a new one above.",
  "Default folder writing": "Writing & Papers",
  "Default folder study": "Study & Research",
  "Default folder daily": "Daily Q&A",
  "Ghost text hint label": "Suggested next step",
  "Accept with Tab": "Tab to accept",
  "Accept ghost suggestion": "Press Tab or click to fill this suggestion",
  "Dismiss ghost suggestion": "Dismiss suggestion",
  "Ghost suggestion pending error":
    "Trace the root cause from the error above and suggest a minimal fix.",
  "Ghost suggestion error reply": "Fix this error directly and verify the check passes.",
  "Ghost suggestion code change":
    "Run the relevant tests and typecheck to verify there are no regressions.",
  "Ghost suggestion plan": "Go ahead and implement the recommended approach.",
  "Ghost suggestion writing": "Tighten this draft so it reads more naturally and concisely.",
  "Ghost suggestion confirm": "Yes, please go ahead with that.",
  "Ghost suggestion general": "Expand on the key details and suggest the next step.",
  "Side chat ask": "Ask in side chat",
  "Side chat ask tooltip": "Ask about selection in /btw side chat (Alt+B)",
  "Collapse long code block": "Collapse long code block to a 12-line preview",
  "Expand full code block": "Expand full code block",
  "Dual workspace spaces description":
    "Show a compact Code / Chat switcher at the top of the sidebar. Chat space organizes threads into folders without repository or branch clutter.",
  "Composer ghost text description":
    "Show a quiet follow-up suggestion when the composer is empty. Press Tab to accept; typing hides it immediately.",
  "Performance preset description":
    "Tune blur, decorative effects, and animation cost for your workflow. Switch back to Full anytime.",
  "Performance full": "Full",
  "Performance full detail": "Keep full glass blur and native transitions",
  "Performance focus": "Focus",
  "Performance focus detail": "Soften ambient particles and reduce glass blur",
  "Performance quiet": "Quiet",
  "Performance quiet detail": "Disable blur, particles, and transitions for 0fps idle",
  "Theme-safe custom wallpaper description":
    "Renders behind the workspace without modifying theme CSS variables, preserving contrast across every theme.",
  "Wallpaper ready": "Saved locally (stored separately from config backups)",
  "Wallpaper empty": "No image uploaded yet (PNG, JPG, WebP, GIF, or AVIF up to 3 MB)",
  "Wallpaper invalid type": "Only PNG, JPEG, WebP, GIF, or AVIF images are supported.",
  "Wallpaper too large": "Image exceeds the 3 MB limit. Please choose a smaller file.",
  "Wallpaper read failed": "Could not read the selected image file.",
  "Wallpaper storage full": "Browser local storage is full. Try a smaller image.",
  "Build artifact pushed to transfer": "Build artifact pushed to transfer box",
  "Build artifact push failed": "Failed to push artifact to transfer box",
  "Pushing to transfer": "Pushing…",
  "Pushed to transfer": "Pushed",
  "Building in progress": "Building",
};

function interpolate(template: string, values?: Readonly<Record<string, unknown>>): string {
  if (!values) return template;
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (placeholder, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : placeholder,
  );
}

export const GHOST_TEXT_REPLY_PATTERNS = Object.freeze({
  errorReply:
    /(error|exception|failed|traceback|stack trace|报错|失败|异常|未通过|编译错误|类型错误)/i,
  codeChange:
    /(```|diff --git|修改了|已更新|新增了|已修复|重构了|implemented|updated|changed|refactored|patched|fixed)/i,
  planAnalysis:
    /(方案|建议|对比|权衡|步骤|计划|推荐|option\s*[12ab]|plan|proposal|trade-?off|recommend)/i,
  writingPolish:
    /(润色|改写|段落|摘要|总结|翻译|论文|文案|草稿|rewrite|polish|summary|translate|draft)/i,
  confirmQuestion:
    /([?？]\s*$|是否需要|要不要|需要我|可以继续|would you like|shall i|should i|want me to)/i,
});

export function ergonomicsText(
  key: ErgonomicsCopyKey,
  values?: Readonly<Record<string, unknown>>,
  locale: UiLocale = readUiLocale(),
): string {
  const template =
    locale === "zh-CN" ? ERGONOMICS_ZH_CN[key] : (ERGONOMICS_EN_OVERRIDES[key] ?? key);
  return platformShortcutText(interpolate(template, values));
}

export function useErgonomicsText() {
  const requestedLocale = useLocale();
  const locale: UiLocale = isChineseLocale(requestedLocale) ? "zh-CN" : "en";
  return {
    locale,
    t: (key: ErgonomicsCopyKey, values?: Readonly<Record<string, unknown>>) =>
      ergonomicsText(key, values, locale),
  };
}
