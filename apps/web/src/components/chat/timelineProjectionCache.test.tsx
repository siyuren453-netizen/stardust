// @effect-diagnostics nodeBuiltinImport:off - The retention test forces garbage collection in Node.
import * as NodeV8 from "node:v8";
import * as NodeVM from "node:vm";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";

import { useIncrementalTimelineEntries } from "../../hooks/useIncrementalTimelineEntries";
import { makeStreamingTimelineFixture } from "../../test-fixtures";
import { useIncrementalTimelineRows } from "./useTimelineRows";

vi.mock("gt-react", async (original) => ({
  ...(await original<typeof import("gt-react")>()),
  useLocale: () => "en",
  useMessages: () => (message: string) => message,
}));

function projectThread(key: string) {
  const { visibleTurnItems } = makeStreamingTimelineFixture(key);
  const turnDiffSummaries: never[] = [];
  function Timeline() {
    const timelineEntries = useIncrementalTimelineEntries(key, {
      visibleTurnItems,
      optimisticMessages: [],
    });
    const rows = useIncrementalTimelineRows(key, {
      timelineEntries,
      turnDiffSummaries,
      isWorking: false,
      supportsConversationRollback: false,
    });
    return rows.length;
  }
  renderToStaticMarkup(<Timeline />);
  return {
    entriesInput: new WeakRef(visibleTurnItems),
    rowsInput: new WeakRef(turnDiffSummaries),
  };
}

it("lets both timeline caches release closed threads without waiting for other threads to open", async () => {
  NodeV8.setFlagsFromString("--expose-gc");
  const gc = NodeVM.runInNewContext("gc") as () => void;
  const closed = Array.from({ length: 16 }, (_, index) => projectThread(`thread-${index}`));
  await vi.waitFor(() => {
    gc();
    expect({
      entries: closed.filter(({ entriesInput }) => entriesInput.deref()).length,
      rows: closed.filter(({ rowsInput }) => rowsInput.deref()).length,
    }).toEqual({ entries: 0, rows: 0 });
  });
});
