import { createFileRoute } from "@tanstack/react-router";

import { FileTransferPage } from "../custom/FileTransferPage";

export const Route = createFileRoute("/_chat/transfer")({
  validateSearch: (raw: Record<string, unknown>): { place?: string | undefined } => {
    const candidate = typeof raw.place === "string" ? raw.place.trim() : "";
    return candidate.length > 0 && candidate.length <= 64 && /^[a-zA-Z0-9_-]+$/.test(candidate)
      ? { place: candidate }
      : {};
  },
  component: FileTransferPage,
});
