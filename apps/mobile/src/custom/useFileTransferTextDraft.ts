import { useCallback, useRef, useState, type SetStateAction } from "react";

export function useFileTransferHostState<Value>(hostKey: string | null, initial: Value) {
  const [byHost, setByHost] = useState<ReadonlyMap<string | null, Value>>(() => new Map());
  const setForHost = useCallback(
    (key: string | null, update: SetStateAction<Value>) =>
      setByHost((current) => {
        const previous = current.has(key) ? current.get(key)! : initial;
        const next =
          typeof update === "function" ? (update as (value: Value) => Value)(previous) : update;
        if (Object.is(previous, next)) return current;
        const updated = new Map(current);
        if (Object.is(initial, next)) updated.delete(key);
        else updated.set(key, next);
        return updated;
      }),
    [initial],
  );
  const setCurrent = (update: SetStateAction<Value>) => setForHost(hostKey, update);
  return [byHost.has(hostKey) ? byHost.get(hostKey)! : initial, setCurrent, setForHost] as const;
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
      setTextDraft((current) => (current.length === 0 ? failedDraft : current));
    }
  };

  return { textDraft, setTextDraft, sendingText, beginSend, finishSend };
}
