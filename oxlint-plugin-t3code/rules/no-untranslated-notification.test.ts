import { assert, describe } from "@effect/vitest";

import { createOxlintRuleHarness } from "../test/utils.ts";

const rule = createOxlintRuleHarness("t3code/no-untranslated-notification", {
  filename: "apps/web/src/components/NotificationExample.tsx",
});

describe("t3code/no-untranslated-notification", () => {
  rule.invalid(
    "reports untranslated titles, descriptions and buttons",
    `
    toastManager.add({
      title: "Waiting for background tasks",
      description: "Try again",
      actionProps: { children: "Open thread" },
    });
  `,
    (output) => {
      assert.equal(output.match(/t3code\(no-untranslated-notification\)/g)?.length, 3);
    },
  );

  rule.invalid(
    "checks constant titles and conditional branches in wrapped toasts",
    `
    const title = request ? "Guest request" : "Input needed";
    const action = { children: "Open thread" };
    toastManager.add(stackedThreadToast({ title, actionProps: { ...action } }));
  `,
  );

  rule.invalid(
    "checks a system notification body",
    `
    new Notification(m(msg("Thread completed")), { body: "Open the thread to see the result." });
  `,
  );

  rule.invalid(
    "checks copy in native dialogs and mobile toasts",
    `
    electronDialog.showMessageBox({ title: m(msg("Drafts are not saved")), buttons: ["Keep open"] });
    Dialog.alert(gt("Example alert"), "Choose an action.");
    const notice = <Toast message="Changes are ready to review." />;
  `,
    (output) => {
      assert.equal(output.match(/t3code\(no-untranslated-notification\)/g)?.length, 3);
    },
  );

  rule.valid(
    "allows translated text, user content and internal IDs",
    `
    const title = m(msg("Waiting for background tasks"));
    toastManager.add({
      title,
      type: "info",
      description: thread.title,
      actionProps: { children: uiText("Open thread") },
    });
    registration.showNotification(title, { body: thread.title, tag: "thread-123" });
  `,
  );
});
