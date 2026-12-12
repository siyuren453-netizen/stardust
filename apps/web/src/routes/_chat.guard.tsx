import { createFileRoute } from "@tanstack/react-router";
import { AiGuardPage } from "../custom/AiGuardPage";

export const Route = createFileRoute("/_chat/guard")({ component: AiGuardPage });
