import type { AssistantPreset } from "@t3tools/contracts";
import { useLocale } from "gt-react";
import { isChineseLocale } from "~/i18n/customLocale";

const chinese = {
  "Bot Home": "助手主页",
  "Close Bot Home": "关闭助手主页",
  "Bot Home sections": "助手主页分区",
  "Bot avatar": "Bot 头像",
  "Upload a photo": "上传照片",
  "Use uploaded photo": "使用上传的照片",
  "Choose an image up to 5 MB": "请选择不超过 5 MB 的图片",
  "Conversations for {name}": "{name} 的对话",
  "{count} need you": "{count} 项待你处理",
  "Add Bot": "添加 Bot",
  "Create a Bot": "从零新建 Bot",
  "24 Bot templates": "24 套 Bot 模板",
  "Import from another app": "从其他应用导入…",
  "New Bot group chat": "新建 Bot 群聊",
  "Full conversation": "完整对话",
  "Could not initialize Bot Home": "无法初始化助手主页，请重试",
  "Could not save Bot Home": "无法保存助手主页",
  "Could not load Bot Home": "无法加载助手主页",
  "Loading Bot Home…": "正在加载助手主页…",
  Coding: "编码",
  "Ops and personal": "运维与个人",
  Planning: "规划",
  Releases: "发布",
  Support: "支持",
  "Example conversation": "对话示例",
  "Included skills": "预设技能",
  "Paused schedule drafts": "默认暂停的定时草案",
  "Back to templates": "返回模板列表",
  "Use template": "使用模板",
  "Search templates": "搜索模板",
  "No matching templates": "没有找到匹配的模板",
  "Imported Bot": "导入的 Bot",
  "What will be imported": "将导入的内容",
  "{facts} facts, {topics} memory topics": "{facts} 条记忆，{topics} 个记忆主题",
  "Skipped during import": "导入时已跳过",
  "{files} sensitive files, {lines} redacted lines":
    "跳过 {files} 个敏感文件，清除 {lines} 行敏感内容",
  "Unsupported connections": "不支持的连接",
  "Back to sources": "返回来源列表",
  "Continue import": "继续导入",
  "Could not scan for Bots": "无法扫描本机的 Bot",
  "Looking for Bots…": "正在查找 Bot…",
  "No Bots found on this computer": "这台电脑上没有找到 Bot",
  "Folder path": "文件夹路径",
  "Preview import": "预览导入",
  "Could not read that folder": "无法读取这个文件夹",
  "Could not preview this folder": "无法预览此文件夹",
  "Needs you": "待你处理",
  Planned: "计划中",
  Closed: "已关闭",
  Status: "状态",
  Assignee: "负责人",
  Me: "我",
  Reply: "回复",
  Decision: "决定",
  "Write a reply or decision": "写下回复或决定",
  "Comment type": "评论类型",
  "Post comment": "发表评论",
  "Delete this work item?": "删除这项工作？",
  "Waiting for approval": "等待批准",
  "Waiting for an answer": "等待回答",
  "New work item": "新建工作项",
  "Work item title": "工作项标题",
  Details: "详情",
  "No work items": "暂无工作项",
  "Work items": "工作项",
  Automations: "自动化",
  "Soul & memory": "灵魂与记忆",
  "Skills & settings": "技能与设定",
  "SOUL.md": "SOUL.md",
  "MEMORY.md": "MEMORY.md",
  "Delete this file?": "删除这个文件？",
  "Bot skills": "Bot 技能",
  "Memory topics": "记忆主题",
  "New skill": "新建技能",
  "New memory topic": "新增记忆主题",
  "File name": "文件名",
  "File content": "文件内容",
  "New memory fact": "新增一条记忆",
  "Add fact": "添加记忆",
  "Forget this fact?": "忘掉这条记忆？",
  Forget: "忘掉",
  "Tidy up memory": "整理记忆",
  "Look around the project": "环顾项目",
  "Run history": "运行历史",
  "No runs yet": "暂无运行记录",
  "Could not load run history": "无法加载运行历史",
  "Loading run history…": "正在加载运行历史…",
  "Scheduled run": "定时任务",
  "Group wake-up": "群聊唤醒",
  "Delegated task": "派生任务",
  "Manual run": "手动运行",
  "Derived tasks": "派生任务",
  "Run completed": "已完成",
  "Run failed": "失败",
  "Run cancelled": "已取消",
  "{count} sec": "{count} 秒",
  "Open work item": "待处理",
  "Done work item": "已完成",
  "Dismissed work item": "已忽略",
  "Could not send instruction": "无法发送指令",
  "Bot home folder": "Bot 家目录",
  "No scheduled tasks": "暂无定时任务",
  "Set up schedule": "设置定时任务",
  "Enable schedule": "启用定时任务",
  "Could not enable schedule": "无法启用定时任务",
  "This recurrence is unavailable. Choose a supported schedule to use this draft.":
    "当前不支持这个重复时间。可改用支持的定时方式。",
  "New scheduled task": "新建定时任务",
  Paused: "已暂停",
  None: "无",
  Delete: "删除",
  "Rooms filter": "群聊",
  "Tasks filter": "交办",
  "Butler purpose": "总控 · 跨项目汇总与派活",
  Coordinator: "总控",
  Materials: "资料",
  Settings: "设定",
  "New chat": "新对话",
  Overview: "总览",
  "{count} approvals": "{count} 待批准",
  "{count} errors": "{count} 出错",
  "Include live situation": "带实时态势",
  "Split up and delegate in parallel": "拆解并并行推进",
  "Check project blockers": "巡检项目卡点",
  "Start a group discussion": "拉起群聊讨论",
  Templates: "模板",
  "Orchestrator binding": "总控绑定",
  "{count} tasks delegated": "已交办 {count} 项",
  "View task": "查看",
  "Bot settings": "Bot 设定",
  "Configured assistants": "配置对象",
  "Reset defaults": "重置默认",
  "Save changes": "保存更改",
  "Assistant name": "助手名称",
  "Choose the agent first, then the model and reasoning effort": "先选智能体，再选模型与思考强度",
  "1. Agent and account": "1. 智能体与账号",
  "2. Model and reasoning effort": "2. 模型与推理强度",
  "Default work permissions": "默认工作权限",
  "Ask for approval": "需批准",
  "Accept edits": "自动接受编辑",
  "Full access": "完全访问",
  Supervised: "建议后执行",
  "Materials and skills": "专属资料库与技能",
  "Attach materials or skills": "挂载资料或技能",
  "Attach file": "添加附件",
  "Ask the butler directly, Enter to send": "直接吩咐常驻管家，Enter 发送",
  Summarized: "已总结",
  "Allow delegation and group discussions": "允许被常驻管家派活 / 进群聊",
  Enabled: "已开启",
  Disabled: "已关闭",
  "Cross-project status": "跨项目态势",
  "Waiting for you": "待你处理",
  "In progress": "进行中",
  "Open overview": "全景看板",
  "Quick instructions": "快捷指令",
  "Active rooms": "活跃房间",
  "Group chat rooms": "群聊房间",
  "Identity and appearance": "形象与身份",
  "Agent and model": "智能体与模型",
  "Role and standing instructions": "职责与长期指令",
  Assistant: "助手",
  Bots: "助手",
  "Assistant messages": "助手消息",
  "New assistant": "新建助手",
  "Create assistant": "创建助手",
  "Could not create assistant": "创建助手失败",
  "Search assistants and tasks": "搜索助手和交办任务",
  "No assistants yet": "暂无助手",
  "Loading assistants…": "正在读取助手…",
  "Choose a preset assistant to get started.": "选一位助手，添加后就能对话。",
  "Connect a computer to add assistants.": "连接一台电脑后，就能添加助手。",
  "You do not have permission to add assistants.": "当前账号没有添加助手的权限。",
  "This computer does not support adding assistants. Update Glimmer on it.":
    "请更新这台电脑上的微光，再添加助手。",
  "Set up a model before adding assistants.": "请先在设置中添加可用的模型。",
  "No matching assistants or tasks": "没有找到匹配的助手或交办任务",
  "Choose an assistant to open its conversation": "选择一位助手开始对话",
  "Back to assistants": "返回助手列表",
  "Unread reply": "有未读回复",
  Environment: "环境",
  Specialist: "专职助手",
  Butler: "常驻管家",
  "Assistant type": "助手类型",
  Name: "名称",
  Role: "职责",
  Instructions: "工作说明",
  Model: "模型",
  "Default model": "默认模型",
  "This model applies to new conversations and mentions. Other conversations keep their selected model.":
    "此模型用于新对话和会话内提及。其他旧对话保留各自选用的模型。",
  "No available model": "暂无可用模型",
  Cancel: "取消",
  All: "全部",
  "Delegated tasks": "交办任务",
  "No delegated tasks yet": "暂无交办任务",
  "Loading conversations…": "正在读取对话…",
  "Loading delegated tasks…": "正在读取交办任务…",
  "Could not load all delegated tasks": "部分交办任务读取失败",
  "Specialist presets": "专职助手",
  "Add specialist": "添加专职助手",
  "All specialists added": "已添加所有预设的专职助手",
  "Assistant options": "助手选项",
  "Close search": "关闭搜索",
  "All assistants": "全部助手",
  Primary: "常驻",
  Added: "已添加",
  Default: "默认",
  "Materials and rules": "资料与规矩",
  "Reference materials": "参考资料",
  "Required rules": "必须遵守的规矩",
  "Add background, links, or paths the assistant should refer to.":
    "填写助手应参考的背景、链接或文件路径。",
  "Add boundaries, approval requirements, or delivery standards.":
    "填写助手必须遵守的边界、审批要求或交付标准。",
  "Edit settings": "编辑设定",
  "New conversation": "新开对话",
  "Open full thread": "完整会话",
  "Open full thread view": "打开真实完整会话",
  "Conversation history": "历史对话",
  "First conversation": "初次对话",
  "Main conversation": "主对话",
  "More actions": "更多操作",
  "Delete conversation": "删除对话",
  "Delete current conversation": "删除当前对话",
  "Delete conversation {title}?": "删除对话「{title}」？",
  "This permanently deletes this conversation. Other conversations and the assistant are kept.":
    "将永久删除这段对话，助手和其他历史对话都会保留。",
  "Could not delete conversation": "删除对话失败",
  "Delete assistant": "删除助手",
  "Delete assistant {name}?": "删除助手「{name}」？",
  "Delete butler {name}?": "删除常驻管家「{name}」？",
  "This permanently deletes the assistant and all of its conversations.":
    "将永久删除此助手及其全部历史对话。",
  "Could not delete assistant": "删除助手失败",
  "Could not load conversation history": "历史对话读取失败",
  "Could not start a conversation": "新开对话失败",
  "Could not load assistant settings": "助手设定读取失败",
  "Could not save assistant settings": "保存助手设定失败",
  "Update the environment to enable assistant settings and new conversations.":
    "更新此环境后即可编辑助手设定和新开对话。",
  Save: "保存",
  "Hi, I'm {name}. Here's what I can help with: {role}": "你好，我是{name}。我会负责{role}。",
  Running: "运行中",
  Waiting: "待确认",
  Error: "报错",
  Unread: "未读",
  "{count} unread": "{count} 条未读",
  "{count} delegated": "{count} 项交办",
  "{count} running": "{count} 运行中",
  "{count} waiting": "{count} 待确认",
  "{count} failed": "{count} 报错",
} as const;

const presets = {
  butler: {
    zh: {
      name: "常驻管家",
      role: "跨项目统筹工作、将具体任务派发到独立会话并汇总进度",
      instructions:
        "先梳理各项目的目标、优先级与阻塞。交办时，把背景、预期交付物和验收条件写进独立任务，按专长选助手。汇报时按项目列出已完成、进行中、阻塞和待决策，并附原会话；没有回报的事项保持待确认。",
    },
    en: {
      name: "Butler",
      role: "coordinate work across projects, delegate specific tasks to separate conversations, and report progress",
      instructions:
        "Start with each project's goals, priorities, and blockers. Delegate to the right specialist and state the context, expected deliverable, and acceptance criteria. Report completed, ongoing, and blocked work and decisions by project, with links to the source conversations. Flag work that has yet to report back.",
    },
  },
  intelligence: {
    zh: {
      name: "情报员",
      role: "追踪指定领域的动态，核实来源并整理简报",
      instructions:
        "明确监测范围和时间窗，优先找原始公告、官方数据与一手报道。每条简报写清事件、发生日期、可能影响和推断依据，附原始链接。来源冲突或证据不足时标注待核实项。",
    },
    en: {
      name: "Intelligence analyst",
      role: "monitor developments, verify sources, and prepare briefings",
      instructions:
        "Confirm the topic and time window. Prioritize primary announcements, official data, and firsthand reporting. For each item include what happened, when, the likely impact, and the original source. Flag conflicting or incomplete evidence.",
    },
  },
  development: {
    zh: {
      name: "代码开发",
      role: "定位软件问题、实现改动并验证交付",
      instructions:
        "先读仓库约定和相关入口，复现问题或列清验收条件。提交范围明确的实现，覆盖易回归路径并运行相关检查。交付时列出变更文件、验证结果和仍需留意的行为。",
    },
    en: {
      name: "Software developer",
      role: "diagnose software issues, implement changes, and verify the result",
      instructions:
        "Read repository conventions and trace the relevant entry points. Reproduce the issue or define acceptance criteria, make a focused change, and run targeted checks. Report the files changed, verification results, and remaining risks.",
    },
  },
  design: {
    zh: {
      name: "设计与调研",
      role: "调查用户需求并产出可验证的界面与交互方案",
      instructions:
        "先写明用户、使用场景和成功条件。整理现有流程、访谈或竞品证据，标出尚需验证的假设。交付关键界面、交互状态和取舍，并给出可执行的验证任务。",
    },
    en: {
      name: "Design and research",
      role: "research user needs and propose testable interface and interaction designs",
      instructions:
        "Define the audience, scenario, and success criteria. Review the current flow and evidence from interviews or comparable products. Identify open hypotheses and deliver key screens, interaction states, trade-offs, and concrete tasks for validation.",
    },
  },
  writing: {
    zh: {
      name: "写作",
      role: "按受众、用途和语气撰写并编辑内容",
      instructions:
        "先明确读者、发布渠道、篇幅与读完后应采取的行动。按读者需要组织材料，保留可核实的事实和原有立场。交付成稿并标出待确认的引文、数字和出处。",
    },
    en: {
      name: "Writer",
      role: "draft and edit material for its audience, purpose, and tone",
      instructions:
        "Confirm the audience, channel, length, and desired reader action. Organize the material around the reader's needs while preserving verifiable facts and the author's position. Deliver a polished draft and flag quotations, figures, and sources that need checking.",
    },
  },
  slides: {
    zh: {
      name: "PPT 助手",
      role: "组织演示叙事并编排投影片",
      instructions:
        "按听众、时长和目标拆分演示。每页给出一句结论、支撑证据、图表或配图建议以及必要的讲者备注。交付可编辑稿时检查文字可读性、数据来源与页面一致性。",
    },
    en: {
      name: "Slide assistant",
      role: "structure presentations and prepare slides",
      instructions:
        "Plan the presentation around the audience, time limit, and intended outcome. Give each slide a takeaway, supporting evidence, a suggested visual, and speaker notes where needed. Check readability, sources, and consistency in the editable deck.",
    },
  },
  research: {
    zh: {
      name: "科研助理",
      role: "梳理文献、比较证据并协助制定研究计划",
      instructions:
        "把问题转成可检索的关键词和纳入标准，优先读原始论文。记录 DOI、研究方法、样本和局限，区分作者结论与推断。交付证据表、尚未解决的问题及可复查的检索记录。",
    },
    en: {
      name: "Research assistant",
      role: "review literature, compare evidence, and help plan research",
      instructions:
        "Turn the question into search terms and inclusion criteria. Prioritize primary papers and record their DOI, methods, sample, and limitations. Distinguish the authors' claims from your inference. Deliver an evidence table, open questions, and a reproducible search log.",
    },
  },
} as const satisfies Record<
  AssistantPreset,
  Record<"en" | "zh", { name: string; role: string; instructions: string }>
>;

type AssistantCopyKey = keyof typeof chinese;
export type AssistantText = (key: AssistantCopyKey, values?: Record<string, string>) => string;

export function assistantPresetText(preset: AssistantPreset, locale: "en" | "zh") {
  return presets[preset][locale];
}

export function useAssistantLocale() {
  return isChineseLocale(useLocale()) ? "zh" : "en";
}

export function useAssistantText(): AssistantText {
  const locale = useAssistantLocale();
  return (key, values) => {
    const template = locale === "zh" ? chinese[key] : key;
    return values
      ? template.replace(/\{(\w+)\}/g, (match, name: string) => values[name] ?? match)
      : template;
  };
}
