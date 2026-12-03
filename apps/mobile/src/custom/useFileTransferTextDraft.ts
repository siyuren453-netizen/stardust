import {
  hostStateFor,
  writeHostState,
  restoreTextDraftAfterFailedSend,
} from "@t3tools/client-runtime/file-transfer/state";
import { useCallback, useRef, useState, type SetStateAction } from "react";

export function useFileTransferHostState<Value>(hostKey: string | null, initial: Value) {
  const [byHost, setByHost] = useState<ReadonlyMap<string | null, Value>>(() => new Map());
  const setForHost = useCallback(
    (key: string | null, update: SetStateAction<Value>) =>
      setByHost((current) =>
        writeHostState(
          current,
          key,
          initial,
          typeof update === "function" ? (update as (value: Value) => Value) : () => update,
        ),
      ),
    [initial],
  );
  const setCurrent = (update: SetStateAction<Value>) => setForHost(hostKey, update);
  return [hostStateFor(byHost, hostKey, initial), setCurrent, setForHost] as const;
}

export function useFileTransferTextDraft(hostKey: string | null) {
  const [textDraft, setTextDraft] = useFileTransferHostState(hostKey, "");
  const [sendingText, setSendingText] = useFileTransferHostState(hostKey, false);
  const sendingHostsRef = useRef(new Set<string | null>());

  const beginSend = () => {
    if (sendingHostsRef.current.has(hostKey) || textDraft.trim().length === 0) return null;
    sendingHostsRef.current.add(hostKey);
    setSendingText(true);
    setTextDraft("");
    return textDraft;
  };

  const finishSend = (failedDraft: string | null) => {
    sendingHostsRef.current.delete(hostKey);
    setSendingText(false);
    if (failedDraft !== null) {
      setTextDraft((current) => restoreTextDraftAfterFailedSend(current, failedDraft));
    }
  };

  return { textDraft, setTextDraft, sendingText, beginSend, finishSend };
}
