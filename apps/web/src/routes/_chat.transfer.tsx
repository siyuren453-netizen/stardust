import { createFileRoute } from "@tanstack/react-router";

import { FileTransferPage } from "../custom/FileTransferPage";

export const Route = createFileRoute("/_chat/transfer")({
  validateSearch: (raw: Record<string, unknown>): { place?: string | undefined } => {
    const place = [
      "computer",
      "releases",
      "mobile-releases",
      "downloads",
      "documents",
      "workspace",
    ].find((place) => place === raw.place);
    return place ? { place } : {};
  },
  component: FileTransferPage,
});
