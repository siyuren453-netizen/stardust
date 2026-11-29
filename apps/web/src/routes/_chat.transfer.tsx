import { createFileRoute } from "@tanstack/react-router";

import { FileTransferPage } from "../custom/FileTransferPage";

export const Route = createFileRoute("/_chat/transfer")({
  component: FileTransferPage,
});
