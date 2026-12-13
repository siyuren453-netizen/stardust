import { withoutWebhookUrlToken } from "../scheduledTasks/webhookUrlToken.ts";

// Match a rendered link's label, never its destination. Withhold webhook secrets
// before truncating, tokenizing or taking a snippet that might split the URL.
const MARKDOWN_LINK = /!?\[([^\]\n]*)\]\([^)\s]*\)/g;
export const searchableText = (text: string) =>
  withoutWebhookUrlToken(text.replace(MARKDOWN_LINK, "$1"));
