import type {
  PhoneControlActionPayload,
  PhoneControlCapability,
  PhoneControlKeyEvent,
} from "@t3tools/contracts";
import { useLocale } from "gt-react-native";

import { isChineseLocale } from "../codexQuotaPool";

const PHONE_CONTROL_ZH_CN = {
  "On-Device & Phone Control": "本机运行与操控手机",
  "Phone Local": "手机本机",
  "On-Device Local Runtime": "手机本地运行",
  "Run local environment on this phone": "启用「手机本机」离线环境",
  "Chat directly with API models and run phone-control tools offline without a connected PC.":
    "无需连接电脑，直接在手机端通过直连模型聊天并执行本机文件与操控手机工具。",
  "Direct API Providers": "直连模型通道",
  "Add Provider": "添加通道",
  "Edit Provider": "编辑通道",
  "No local API providers configured yet.": "还没有配置直连模型通道。",
  "Add an OpenAI, Anthropic, Gemini, or Ollama endpoint to start chatting offline.":
    "添加 DeepSeek、OpenAI、Anthropic、Gemini 或 Ollama 接口后即可离线对话。",
  "Provider Name": "通道名称",
  Protocol: "接口协议",
  "OpenAI Compatible": "OpenAI 兼容",
  "Anthropic Compatible": "Anthropic 兼容",
  Gemini: "Gemini",
  Ollama: "Ollama",
  "Base URL": "接口地址 (Base URL)",
  "API Key (stored in device keychain)": "API Key（仅存系统安全钥匙串）",
  "Saved in Keychain (leave blank to keep)": "已保存在钥匙串（留空保持不变）",
  "Base URL domain changed. Re-enter API Key for security.":
    "接口域名已变更，出于安全原因不会自动沿用旧密钥，请重新输入 API Key。",
  "Re-enter API Key after changing domain": "域名已变更，请重新输入 API Key",
  "Please re-enter the API Key because the Base URL domain changed.":
    "接口域名已变更，请重新输入 API Key 后再继续。",
  "Model IDs (comma or newline separated)": "模型 ID（逗号或换行分隔）",
  "Scan Models": "获取模型",
  "Fetch Models": "获取模型",
  "Fetching…": "获取中…",
  Models: "可用模型",
  "Search models…": "搜索模型 ID…",
  "Clear search": "清空搜索",
  "Selected models ({count})": "已选模型（{count}）",
  "{selected} selected / {total} available": "已选 {selected} / 共 {total} 个对话模型",
  "Select All": "全选",
  Clear: "清空",
  "Add custom model ID (e.g. deepseek-reasoner)": "手动添加自定义模型 ID（如 deepseek-reasoner）",
  Add: "添加",
  "No models selected yet. Tap Fetch Models above or add a model ID below.":
    "还没有选中模型。点上方「获取模型」自动扫描，或在下方手动添加。",
  "No models match your search.": "没有找到匹配的模型。",
  "Show {count} more models": "展开其余 {count} 个模型",
  "Found {count} chat models": "已获取 {count} 个可用对话模型",
  "Found {count} chat models (filtered {filtered} non-chat)":
    "已获取 {count} 个可用对话模型（已过滤 {filtered} 个非对话模型）",
  "No chat models were returned by the endpoint. You can add a model ID manually below.":
    "接口未返回可用对话模型，可在下方手动添加模型 ID。",
  "Remove {model}": "移除 {model}",
  "Test Connection": "测试连通",
  Save: "保存",
  Cancel: "取消",
  Delete: "删除",
  Edit: "编辑",
  Enabled: "已启用",
  Disabled: "已停用",
  "Key Saved": "已存密钥",
  "No Key": "无密钥",
  "{count} models": "{count} 个模型",
  "Connection succeeded ({latencyMs}ms)": "连通成功（{latencyMs}ms）",
  "Connection failed: {error}": "连通失败：{error}",
  "Found {count} models": "已获取 {count} 个模型",
  "Scan failed: {error}": "获取失败：{error}",
  "Delete this provider?": "确定删除此模型通道？",
  "The provider configuration and its saved API key will be removed from this phone.":
    "将同时删除此通道配置及钥匙串中保存的 API Key。",
  "Phone Control Capabilities": "操控手机能力",
  "Control Mode": "操控通道",
  "Android Accessibility": "Android 无障碍服务",
  "iOS CoreDevice Bridge": "iOS CoreDevice 本机通道",
  "iOS WDA Bridge": "iOS 全屏 WDA 桥接",
  "iOS Native System Tools": "iOS 本机系统工具",
  "iOS Shortcuts Only": "兼容模式（快捷指令与应用跳转）",
  Unavailable: "暂不可用",
  Ready: "已就绪",
  "Needs Setup": "需配置",
  "Open System Accessibility Settings": "打开系统无障碍设置",
  "WDA Bridge URL": "WDA 桥接地址",
  "Default http://127.0.0.1:8100, or reuse a WDA/DDI bridge already mounted on your computer (LAN/Tailscale). Newer iPhone models should not use outdated third-party DDI images.":
    "默认 http://127.0.0.1:8100，或填写电脑端已挂载的 WDA 桥接地址。",
  "Run Diagnostics": "运行诊断体检",
  "Test WDA Connection": "测试 WDA 连接",
  "Checking…": "检查中…",
  "Testing…": "测试中…",
  "Supported Capabilities": "当前支持能力",
  "Read Screen": "读取屏幕",
  "Tap Screen": "点击屏幕",
  "Swipe Screen": "滑动屏幕",
  "Keyboard Input": "输入文字",
  "System Keys": "系统按键",
  "Open Apps": "打开应用",
  "List Apps": "查看应用",
  Screenshot: "屏幕截图",
  "Run Shortcuts": "运行快捷指令",
  Diagnostics: "状态检测",
  Back: "返回",
  Home: "主屏幕",
  Recents: "多任务",
  Notifications: "通知栏",
  Lock: "锁屏",
  Enter: "回车",
  "Volume Up": "音量加",
  "Volume Down": "音量减",
  Issues: "发现的问题",
  Guidance: "操作指引",
  "Tap Run Diagnostics to inspect permissions and bridge connectivity.":
    "点按「运行诊断体检」检查无障碍权限或桥接连通状态。",
  "Safety Guard & PC Remote Control": "安全护栏与电脑远控",
  "Confirmation Policy": "操作确认方式",
  "Always Ask": "每次操作确认",
  "Sensitive Only": "仅敏感操作确认",
  Trusted: "免确认",
  "Every tap, swipe, typing, or app launch will ask for your confirmation first.":
    "每次点击、滑动、输入文字或打开应用前，都会先弹窗问你同意。",
  "Routine browsing runs automatically; payments, transfers, deletions, passwords, verification codes, app launches, and system settings still ask first.":
    "普通浏览和点击自动执行；遇到支付、转账、删除、密码、验证码、提醒/日历/联系人/短信、打开应用或系统设置时先弹窗确认。",
  "All phone-control actions run without popups. Tap Emergency Stop below anytime to block everything immediately.":
    "自动执行所有操控指令不再弹窗；随时可点下方「紧急停止」立刻拦下全部操作。",
  "Financial & sensitive protection": "敏感金融/支付默认保护",
  "By default, payment apps, bank transfers, passwords, verification codes, deletions, and system settings require your confirmation.":
    "默认对支付宝、微信支付、银行转账、密码框、验证码、删除、系统设置，以及提醒/日历/联系人/短信草稿启用弹窗保护。",
  "Always Ask prompts on every tap, swipe, type, or app launch. Sensitive Only prompts for payment, delete, password, and system settings. Trusted skips prompts unless Emergency Stop is active.":
    "「每次操作确认」对所有交互操作弹窗；「仅敏感操作确认」拦截支付、删除、密码、验证码、提醒/日历/联系人/短信、打开应用与系统设置；「免确认」仅在紧急停止时拦截。",
  "Allow PC Glimmer Agent to Control Phone": "允许电脑端微光智能体远程操控本机",
  "Stream commands from connected desktop hosts to this phone over your authenticated connection.":
    "开启后，已连接的电脑端微光智能体可通过加密通道向本机发送操控指令（仍受上方安全护栏保护）。",
  "Remote Bridge Status": "电脑远控连接状态",
  Off: "未开启",
  "Stopped by Emergency Stop": "已因紧急停止暂停",
  "Waiting for connected PC": "等待已连接的电脑主机",
  "Connected to {count} PC host(s)": "已接入 {count} 台电脑主机",
  "Device Display Name": "本机显示名称",
  "Emergency Stop": "紧急停止",
  "Resume Phone Control": "恢复操控",
  "Emergency Stop Active": "紧急停止已激活",
  "All local and remote phone-control actions are blocked immediately until resumed.":
    "所有本机与电脑远程操控指令均已被立即拦截，点击「恢复操控」后才会重新放行。",
  "Phone Control Confirmation": "操控手机确认",
  "Sensitive Action": "高危操作",
  "Action Request": "操作请求",
  Caller: "发起方",
  "Foreground App": "当前前台应用",
  "Screen Element": "屏幕真实控件",
  Action: "操作内容",
  Target: "目标详情",
  Purpose: "说明原因",
  "Screen verification note": "安全核验提示",
  "Unknown error": "未知错误",
  "My Phone": "我的手机",
  "Allow Once": "允许一次",
  "Allow for This Task (30 min)": "本会话免确认（30 分钟）",
  "Task grant active · {minutes} min left · Sensitive & privacy actions still ask":
    "当前会话免确认剩余 {minutes} 分钟 · 敏感与隐私操作仍会确认",
  "Task grant active · <1 min left · Sensitive & privacy actions still ask":
    "当前会话免确认剩余不足 1 分钟 · 敏感与隐私操作仍会确认",
  "Revoke Now": "立即撤销",
  Deny: "拒绝",
  "+{count} more pending": "还有 {count} 条待确认",
  "On-Device Agent": "手机本机智能体",
  "Desktop Agent": "电脑端微光智能体",
  "Quick Setup": "一键就绪总览",
  "1. On-Device Model": "1. 手机本机模型",
  "Not connected yet": "还未接入模型",
  "Add model IDs or enable a provider": "请补充模型 ID 或启用通道",
  "Ready · {providers} provider(s) · {models} model(s)":
    "已就绪 · {providers} 通道 · {models} 模型",
  "Quick Connect Model": "一键接入模型",
  "Start Local Chat": "开始本机对话",
  "2. Phone Control Permission": "2. 操控手机权限",
  "Checking accessibility status…": "正在检测无障碍状态…",
  "Accessibility not enabled": "未开启无障碍",
  "Enable Accessibility": "一键开启无障碍",
  "Accessibility ready · {count} capabilities": "无障碍已就绪 · {count} 项能力",
  "WDA connected · All capabilities ready": "全屏操控已就绪（WDA 已连接）",
  "Full-screen control ready (WDA connected)": "全屏操控已就绪（WDA 已连接）",
  "Basic control ready (Shortcuts & app launch)": "基础操控已就绪（快捷指令与应用跳转）",
  "Shortcuts ready (available now)": "基础操控已就绪（快捷指令与应用跳转）",
  "Shortcuts app not detected": "未检测到快捷指令应用",
  "Test Shortcuts": "测试快捷指令",
  Recheck: "复检",
  "3. PC Remote Control": "3. 电脑远程操控本机",
  "On · Waiting for connected PC": "已开启 · 等待电脑连接",
  "One-Tap Import from Connected PC": "从已连电脑一键导入",
  "Auto-fills endpoint and models; just paste your API Key.":
    "自动填入接口地址与模型，仅需粘贴 API Key。",
  "Imported from {source}. Paste your API Key and tap Verify & Save.":
    "已从「{source}」导入配置，粘贴 API Key 后点「验证并保存」即可。",
  "Popular Presets": "常用预设一键填入",
  OpenAI: "OpenAI",
  Claude: "Claude",
  Anthropic: "Anthropic",
  DeepSeek: "DeepSeek",
  OpenRouter: "OpenRouter",
  "Custom Relay": "自定义中转",
  "Optional for local Ollama": "本地 Ollama 可留空",
  "Leave blank to auto-scan models when saving": "留空将在保存时自动扫描模型",
  "Verify & Save": "验证并保存",
  "Verifying…": "验证并保存中…",
  "Test Only": "仅测试",
  "Enter a full http:// or https:// Base URL first.":
    "请先填写完整的 http:// 或 https:// 接口地址。",
  "Base URL cannot include embedded username or password.":
    "接口地址不能包含内嵌账号或密码，请删除地址中的凭据信息。",
  "Base URL cannot include query parameters (?...).":
    "接口地址不能包含查询参数（?...），请仅填写接口根地址。",
  "Base URL cannot include URL fragments (#...).":
    "接口地址不能包含片段标识（#...），请仅填写接口根地址。",
  "Endpoint changed. Cleared the typed API Key to prevent cross-site leaks; please enter the key for the new endpoint.":
    "接口地址已变更，为防止跨站点密钥泄漏已清空输入框中的 API Key，请为新地址重新输入。",
  "This PC provider uses the Responses API. On-device direct mode connects via OpenAI-compatible chat; make sure your endpoint supports /chat/completions.":
    "该电脑通道使用 Responses 接口，手机直连将通过 OpenAI 兼容聊天接口访问，请确认接口支持 /chat/completions。",
  "Please enter an API Key before verifying and saving.":
    "请先填写 API Key，再点击「验证并保存」。",
  "Could not read the saved API Key from device keychain: {error}":
    "无法从系统钥匙串读取已保存的 API Key：{error}",
  "Saved API Key is unavailable. Please re-enter the API Key.":
    "未能读取到已保存的 API Key，请重新输入。",
  "Authentication failed ({error}). Provider was not saved; please check your API Key.":
    "鉴权失败（{error}），未保存该通道，请检查 API Key 是否正确。",
  'Saved "{name}" · Connected ({latencyMs}ms) · {count} models':
    "已保存「{name}」· 连通正常（{latencyMs}ms）· {count} 个模型",
  'Saved "{name}" · {count} models (Check note: {warning})':
    "已保存「{name}」· {count} 个模型（连通提示：{warning}）",
  'Saved "{name}", but connection check did not pass ({warning}). Check network or settings before chatting.':
    "已保存「{name}」，但连通验证未通过（{warning}），请检查网络或配置后再开始对话。",
  'Saved "{name}", but no models were detected ({warning}). Edit to add model IDs.':
    "已保存「{name}」，但未扫描到模型（{warning}），可点编辑手动添加模型 ID。",
  "Verified · Chat Now": "已验通 · 开始本机对话",
  "Chat Now": "开始本机对话",
  "Advanced: iOS Full-Screen WDA Bridge (Optional)": "高级：iOS 全屏 WDA 桥接（可选）",
  "WDA Connected": "WDA 已连接",
  "Basic Ready": "基础已就绪",
  "Optional · Shortcuts Ready": "基础已就绪",
  "No local WDA service detected at {url}. Shortcuts and app launches still work normally.":
    "当前未检测到 WDA 服务（{url}），快捷指令与应用跳转仍可正常使用。",
  "WDA bridge connected ({url}).": "WDA 桥接已连接（{url}）。",
  "New iPhone Pairing & Image Guide": "新机型配对与镜像说明",
  "Basic shortcuts and app launches work immediately without configuring WDA.":
    "平时运行快捷指令和打开应用无需配置 WDA，开箱即用。",
  "Only set up WDA when you need full-screen UI inspection, tap/swipe gestures, or screenshots.":
    "仅在需要读取全屏控件、点击滑动或截屏时，才需开启开发者模式并连接 WDA。",
  "For newer iPhones, use the latest Xcode developer image or a computer-mounted WDA URL; local 127.0.0.1 loopback requires USB pairing and LocalDevVPN.":
    "新款 iPhone 请使用新版 Xcode 开发者镜像或电脑端挂载好的 WDA 地址；使用本机回环地址需先完成配对并开启 LocalDevVPN。",
  "Shortcuts work out of the box. Only configure WDA if you need full-screen UI tree inspection, tap/swipe, or screenshots. New iPhones (such as 0x8160) should use the latest Xcode DDI or a computer-mounted bridge rather than outdated 0x8150 images; iloader SideStore installs require exporting .mobiledevicepairing over USB first.":
    "平时运行快捷指令和打开应用无需配置 WDA，仅在需要全屏读取、点击滑动或截屏时再配置。",
  "Diagnostics Details": "诊断与能力详情",
  "Could not open Apple Shortcuts. Make sure the Shortcuts app is installed.":
    "未能打开系统「快捷指令」应用，请确认未卸载快捷指令。",
  "Opened Apple Shortcuts. Return to Glimmer to refresh status.":
    "已拉起系统「快捷指令」，切回微光后将自动刷新状态。",
  "Safety Guard & Device Settings": "安全护栏与本机设置",
  "Recent Activity": "最近操作记录",
  "{count} items": "{count} 条",
  "Clear History": "清空记录",
  "No phone-control actions yet this session. Actions stay in memory only, and screen contents or passwords are never recorded.":
    "本次启动后暂无操控记录。记录仅保存在内存中，绝不记录屏幕内容或密码文字。",
  Succeeded: "成功",
  Denied: "已拒绝",
  Blocked: "已拦截",
  Failed: "失败",
  Local: "手机本机",
  "Remote PC": "电脑远程",
  "No on-device model configured yet": "还没有配置本机模型",
  "Add a DeepSeek, OpenAI, or other API key to chat directly on this phone without a PC.":
    "添加 DeepSeek、OpenAI 等 API 密钥后，不连电脑也能直接在手机上对话",
  "Add On-Device Model": "去添加本机模型",
  "Switch Environment": "切换环境",
  "Protected input": "受保护输入区",
  "Input field": "输入区域",
  "The target input field is no longer on screen. Read the screen again.":
    "界面已变化，目标输入框已不存在，请重新读取屏幕。",
  "Swipe up": "向上滑动",
  "Swipe down": "向下滑动",
  "Swipe left": "向左滑动",
  "Swipe right": "向右滑动",
  Dismiss: "关闭",
  Reminders: "提醒事项",
  Calendar: "日历",
  Contacts: "联系人",
  "SMS Draft": "短信草稿",
  "Map Navigation": "地图导航",
  "Image OCR": "识图读字",
  "Read reminders": "查看提醒事项",
  "Create reminder": "新建提醒事项",
  "Complete reminder": "完成提醒事项",
  "Read calendar events": "查看日历日程",
  "Create calendar event": "新建日历日程",
  "Search contacts": "查询联系人",
  "Draft SMS message": "生成短信草稿",
  "Start map navigation": "发起地图导航",
  "Recognize text in image": "识别图片文字",
  "List: {name}": "列表：{name}",
  "All reminder lists": "全部提醒列表",
  "Reminder item": "指定提醒事项",
  "Upcoming events": "近期日程",
  "Query: {query}": "关键词：{query}",
  "No recipient specified": "未指定收件人",
  "To {recipients}: {body}": "收件人：{recipients} · 内容：{body}",
  "To {recipients}": "收件人：{recipients}",
  Driving: "驾车",
  Walking: "步行",
  Transit: "公交",
  "On-device image OCR": "本机图片文字识别",
  "Keyword ({count} chars)": "关键词（{count} 字）",
  "{count} recipient(s)": "{count} 位收件人",
  "Full-screen reading & tapping ready": "全屏读屏与点按已就绪",
  "Native tools + cross-app screen reading ready": "本机工具 + 跨应用读屏已就绪",
  "Native system tools ready (Reminders / Contacts / SMS / Maps)":
    "本机系统工具已就绪（提醒/联系人/短信/导航）",
  "Enable Screen Read": "开启跨应用读屏",
  "iOS Phone Control": "iOS 操控本机",
  "Built-in System Tools (Ready Out of the Box)": "本机系统工具（开箱即用）",
  "Ready to Use": "开箱即用",
  "No pairing needed. Ask directly in chat, and every action still asks for your confirmation first.":
    "无需配对，直接对话即可调用；提醒、日历、联系人与短信默认遵循上方安全护栏保护。",
  "Cross-App Screen Reading & Control (CoreDevice)":
    "跨应用读屏与操控（CoreDevice 本机开发者通道）",
  "Full Control Ready": "全屏操控已就绪",
  "CoreDevice Connected": "本机通道已连通",
  "Pairing Needed": "待导入配对",
  "Tunnel Offline": "待连隧道",
  "1. Pairing File (.mobiledevicepairing)": "1. 配对文件（.mobiledevicepairing）",
  "Imported · {device}": "已导入 · {device}",
  Imported: "已导入",
  "Not imported yet": "未导入",
  "Import Pairing File": "导入配对文件",
  "Importing…": "导入中…",
  "Re-import": "重新导入",
  Remove: "清除",
  "Remove pairing file?": "确定清除已导入的配对文件？",
  "Cross-app screen reading will pause until you import a pairing file again.":
    "清除后跨应用读屏会暂停，重新导入配对文件即可恢复。",
  "Pairing file imported ({device}).": "配对文件导入成功（{device}）。",
  "Pairing file imported.": "配对文件导入成功。",
  "Failed to import pairing file: {error}": "导入配对文件失败：{error}",
  "Pairing file removed.": "已清除配对文件。",
  "Failed to remove pairing file.": "清除配对文件失败，请重试。",
  "Selected file is empty.": "所选文件为空，请重新选择 .mobiledevicepairing 文件。",
  "2. Local Developer Tunnel (LocalDevVPN)": "2. 本机开发者隧道（LocalDevVPN）",
  Connected: "已连通",
  "Not connected": "未连通",
  "Tunnel Address": "隧道地址",
  "Check Connection": "检查连接",
  "Test Screen Read": "测试读屏",
  "Reading…": "读屏中…",
  "CoreDevice tunnel connected ({address}).": "CoreDevice 隧道已连通（{address}）。",
  "CoreDevice tunnel not reachable at {address}. Open LocalDevVPN and try again.":
    "未连通 CoreDevice 隧道（{address}），请打开 LocalDevVPN 后重试。",
  "Read {count} screen text item(s) successfully.": "读屏成功，共识别出 {count} 条屏幕文字。",
  "Screen read succeeded (0 text elements on current view).":
    "读屏成功，当前界面未发现可读文字元素。",
  "Screen read failed: {error}": "测试读屏失败：{error}",
  "3-Step Pairing Guide": "3 步开启跨应用读屏",
  "Enable Developer Mode in iPhone Settings > Privacy & Security.":
    "在 iPhone「设置 > 隐私与安全性」中开启开发者模式。",
  "Export .mobiledevicepairing from your computer and import it here.":
    "用电脑导出 .mobiledevicepairing 配对文件并导入这里。",
  "Turn on LocalDevVPN, then tap Check Connection above.":
    "打开 LocalDevVPN，再点上方「检查连接」。",
  "Advanced: Tap Engine & Compatibility (Optional)": "进阶：点按引擎与兼容项（可选）",
  "3. Tap Engine (XCTest / WDA)": "3. 点按引擎（XCTest / WDA）",
  "Not connected (optional)": "未连接（可选）",
  "No local WDA service detected at {url}. Built-in tools and CoreDevice still work normally.":
    "当前未检测到 WDA 服务（{url}），本机系统工具与 CoreDevice 读屏仍可正常使用。",
  "Apple Shortcuts (Compatibility)": "苹果快捷指令（兼容项）",
} as const satisfies Record<string, string>;

export type PhoneControlCopyKey = keyof typeof PHONE_CONTROL_ZH_CN;

export const PHONE_CONTROL_CAPABILITY_COPY_KEYS: Readonly<
  Record<PhoneControlCapability, PhoneControlCopyKey>
> = {
  ui_tree: "Read Screen",
  tap: "Tap Screen",
  swipe: "Swipe Screen",
  type: "Keyboard Input",
  keyevent: "System Keys",
  open_app: "Open Apps",
  list_apps: "List Apps",
  screenshot: "Screenshot",
  reminders: "Reminders",
  calendar: "Calendar",
  contacts: "Contacts",
  sms_draft: "SMS Draft",
  navigation: "Map Navigation",
  ocr: "Image OCR",
  ios_shortcut: "Run Shortcuts",
  diagnostics: "Diagnostics",
};

export const PHONE_CONTROL_ACTION_COPY_KEYS: Readonly<
  Record<PhoneControlActionPayload["action"], PhoneControlCopyKey>
> = {
  ui_tree: "Read Screen",
  tap: "Tap Screen",
  swipe: "Swipe Screen",
  type: "Keyboard Input",
  keyevent: "System Keys",
  open_app: "Open Apps",
  list_apps: "List Apps",
  screenshot: "Screenshot",
  reminders_list: "Read reminders",
  reminders_create: "Create reminder",
  reminders_complete: "Complete reminder",
  calendar_list: "Read calendar events",
  calendar_create: "Create calendar event",
  contacts_search: "Search contacts",
  sms_draft: "Draft SMS message",
  open_navigation: "Start map navigation",
  ocr_image: "Recognize text in image",
  ios_shortcut: "Run Shortcuts",
  diagnostics: "Diagnostics",
};

export const PHONE_CONTROL_KEY_EVENT_COPY_KEYS: Readonly<
  Record<PhoneControlKeyEvent, PhoneControlCopyKey>
> = {
  back: "Back",
  home: "Home",
  recents: "Recents",
  notifications: "Notifications",
  lock: "Lock",
  enter: "Enter",
  volume_up: "Volume Up",
  volume_down: "Volume Down",
};

export type PhoneControlTranslator = (
  key: PhoneControlCopyKey,
  values?: Readonly<Record<string, unknown>>,
) => string;

function interpolate(template: string, values?: Readonly<Record<string, unknown>>): string {
  if (!values) return template;
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (match, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : match,
  );
}

export function phoneControlText(
  key: PhoneControlCopyKey,
  values?: Readonly<Record<string, unknown>>,
  locale = "zh-CN",
): string {
  const template = isChineseLocale(locale) ? PHONE_CONTROL_ZH_CN[key] : key;
  return interpolate(template, values);
}

export function usePhoneControlCopy(): PhoneControlTranslator {
  const locale = useLocale();
  const zh = isChineseLocale(locale);
  return (key, values) => phoneControlText(key, values, zh ? "zh-CN" : "en");
}
