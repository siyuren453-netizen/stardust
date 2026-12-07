import { useState } from "react";
import { View } from "react-native";
import { useGT } from "gt-react-native";
import { AppText } from "../../components/ui/AppText";
import type { BotHomeClient } from "../../custom/botHomeClient";
import type { BotHomeSummary, BotHomeSnapshot } from "@t3tools/shared/custom/orca-bot-types";
import { BotAction, BotError, BotSection, BotSheet } from "./MobileBotSheetControls";
import { MobileBotWorkItems, useBotHome } from "./MobileBotHomeSheet";
import type { DiscussionRoomMember } from "./room-store";

type Props = {
  botApi: BotHomeClient | null;
  directory: readonly BotHomeSummary[];
  members: readonly DiscussionRoomMember[];
  canOperate: boolean;
  onClose: () => void;
  openThread: (id: string) => void;
};

export function GroupBotWorkItemsSheet(props: Props) {
  const gt = useGT();
  const [selected, setSelected] = useState<string | null>(null);
  const botApi = props.botApi;
  return (
    <BotSheet title={gt("Group work items")} onClose={props.onClose}>
      <View className="flex-row flex-wrap gap-2">
        <BotAction
          label={gt("All members")}
          selected={selected === null}
          onPress={() => setSelected(null)}
        />
        {props.members.map((member) => (
          <BotAction
            key={member.assistantId}
            label={member.name}
            selected={selected === member.assistantId}
            onPress={() => setSelected(member.assistantId)}
          />
        ))}
      </View>
      {botApi ? (
        props.members
          .filter((member) => !selected || member.assistantId === selected)
          .map((member) => (
            <MemberItems
              key={member.assistantId}
              botApi={botApi}
              directory={props.directory}
              member={member}
              canOperate={props.canOperate}
              openThread={props.openThread}
            />
          ))
      ) : (
        <AppText>{gt("Connect to a Glimmer host first.")}</AppText>
      )}
    </BotSheet>
  );
}

function MemberItems(
  props: Pick<Props, "canOperate" | "directory" | "openThread"> & {
    botApi: BotHomeClient;
    member: DiscussionRoomMember;
  },
) {
  const gt = useGT();
  const bot = props.directory.find((entry) => entry.threadId === props.member.assistantId);
  const { home, setHome, error, missing, reload } = useBotHome(
    props.botApi,
    props.member.assistantId,
    bot?.updatedAt,
  );
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const mutate = async (operation: () => Promise<BotHomeSnapshot>) => {
    if (!props.canOperate || busy) return false;
    setBusy(true);
    setFailure(null);
    return Promise.resolve()
      .then(operation)
      .then((home) => {
        setHome(home);
        return true;
      })
      .catch((cause: unknown) => {
        setFailure(cause instanceof Error ? cause.message : String(cause));
        return false;
      })
      .finally(() => setBusy(false));
  };
  return (
    <BotSection title={props.member.name}>
      <BotError error={failure ?? error ?? (missing ? gt("Assistant unavailable") : null)} />
      {home ? (
        <MobileBotWorkItems
          home={home}
          botApi={props.botApi}
          directory={props.directory}
          mutate={mutate}
          disabled={!props.canOperate || busy}
          openThread={props.openThread}
        />
      ) : error || missing ? (
        <BotAction label={gt("Try again")} onPress={reload} />
      ) : (
        <AppText>{gt("Loading…")}</AppText>
      )}
    </BotSection>
  );
}
