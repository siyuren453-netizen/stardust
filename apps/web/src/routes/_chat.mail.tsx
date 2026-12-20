import { createFileRoute } from "@tanstack/react-router";

import { MailPage } from "../custom/MailPage";

export const Route = createFileRoute("/_chat/mail")({ component: MailPage });
