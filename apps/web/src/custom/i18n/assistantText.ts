import { useLocale } from "gt-react";
import { isChineseLocale } from "~/i18n/customLocale";

const chinese = {
  Assistant: "??",
  "Assistant messages": "助手消息",
  "New assistant": "新建助手",
  "Create assistant": "创建助手",
  "Could not create assistant": "创建助手失败",
  "Search assistants": "搜索助手",
  "No assistants yet": "暂无助手",
  "No matching assistants": "没有找到匹配的助手",
  "Choose an assistant to open its conversation": "选择一位助手开始对话",
  "Back to assistants": "返回助手列表",
  "No messages yet": "暂无回复",
  "Unread reply": "有未读回复",
  Environment: "环境",
  Specialist: "专职助手",
  Butler: "常驻管家",
  "Assistant type": "助手类型",
  "Coordinate tasks and summarize results": "协调任务并汇总结果",
  Name: "名称",
  Role: "职责",
  Instructions: "人设与指令",
  Model: "模型",
  "No available model": "暂无可用模型",
  Cancel: "取消",
} as const;

export function useAssistantText() {
  const chineseLocale = isChineseLocale(useLocale());
  return (key: keyof typeof chinese) => (chineseLocale ? chinese[key] : key);
}
