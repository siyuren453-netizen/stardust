import { createFileRoute } from "@tanstack/react-router";

import { GroupChatRoomsPage } from "../custom/GroupChatRoomsPage";

export const Route = createFileRoute("/_chat/rooms")({
  component: GroupChatRoomsPage,
});
