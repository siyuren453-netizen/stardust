import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useMemo } from "react";
import { ThreadId, type EnvironmentId } from "@t3tools/contracts";
import * as Clipboard from "expo-clipboard";
import * as Option from "effect/Option";
import { useGT } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { MailScreen } from "../../custom/MailScreen";
import { containsClaude } from "../../custom/MailDetailView";
import {
  formatMailReference,
  readableTextFromDetail,
  type MailDetail,
} from "../../custom/mailButlerClient";
import { findMailButlerThreadId, formatMailButlerDraft } from "../../custom/mailButlerHelpers";
import { resolveMobileCustomApiConnection } from "../../custom/customApiClient";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useThreadShells } from "../../state/entities";
import { usePreparedConnection } from "../../state/session";
import { setComposerDraftText } from "../../state/use-composer-drafts";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useRequestedToolHost, useToolHostSelection } from "../layout/workspace/ToolHost";
import { startOpeningDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useTabScreenActive } from "../../lib/useTabScreenActive";

export type MailRouteParams = { readonly environmentId?: string | string[] };

export function MailRouteScreen({ route }: StaticScreenProps<MailRouteParams | undefined>) {
  const navigation = useNavigation();
  return <MailTool requested={route.params?.environmentId} onBack={() => navigation.goBack()} />;
}

export function MailTool(props: {
  readonly requested?: string | string[] | undefined;
  readonly onBack?: (() => void) | undefined;
  readonly active?: boolean | undefined;
}) {
  const requested = useRequestedToolHost(props.requested);
  return <MailHostSelection key={requested} initial={requested} {...props} />;
}

function MailHostSelection(props: {
  readonly initial: EnvironmentId | null;
  readonly onBack?: (() => void) | undefined;
  readonly active?: boolean | undefined;
}) {
  const gt = useGT();
  const { selected, choices, select } = useToolHostSelection(props.initial);
  const prepared = Option.getOrNull(
    usePreparedConnection(
      selected?.connection.phase === "connected" ? selected.environmentId : null,
    ),
  );
  const connection = useMemo(() => resolveMobileCustomApiConnection(prepared), [prepared]);
  const { themeAppearance } = useAppearancePreferences();
  const navigation = useNavigation();
  const screenActive = useTabScreenActive();
  const threads = useThreadShells();
  const onOpenButlerThread = (environmentId: EnvironmentId, threadId: string) => {
    const params = { environmentId: String(environmentId), threadId };
    startOpeningDetail({ name: "Thread", params });
    navigation.dispatch(StackActions.push("Thread", params));
  };
  const onHandToButler = (detail: MailDetail) => {
    const environmentId = selected?.environmentId ?? null;
    if (!environmentId) return;
    const threadId = findMailButlerThreadId(threads, environmentId);
    if (!threadId) {
      void Clipboard.setStringAsync(formatMailReference(detail)).catch(() => undefined);
      Dialog.alert(
        gt("No butler thread found"),
        gt(
          "Copied the email reference. Create a Mail Butler or persistent butler assistant on this computer first.",
        ),
      );
      return;
    }
    const draftText = formatMailButlerDraft(detail, readableTextFromDetail(detail), {
      claudeRiskWarning: containsClaude(detail),
    });
    setComposerDraftText(scopedThreadKey(environmentId, ThreadId.make(threadId)), draftText);
    onOpenButlerThread(environmentId, threadId);
  };
  return (
    <MailScreen
      key={selected?.environmentId}
      selectedEnvironmentId={selected?.environmentId ?? null}
      environmentLabel={selected?.label}
      environments={choices}
      onSelectEnvironment={select}
      onBack={props.onBack}
      onOpenButlerThread={onOpenButlerThread}
      onHandToButler={onHandToButler}
      appearance={themeAppearance}
      connection={connection}
      active={props.active !== false && screenActive}
    />
  );
}
