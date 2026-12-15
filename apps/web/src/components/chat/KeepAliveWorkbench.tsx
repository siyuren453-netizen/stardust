import { memo } from "react";

import { SplitWorkbenchHost } from "../../custom/SplitWorkbenchHost";
import { ThreadRouteView } from "../ThreadRouteView";
import type { ThreadRouteTarget } from "../../threadRoutes";

export const KeepAliveWorkbench = memo(function KeepAliveWorkbench({
  target,
  background,
}: {
  readonly target: ThreadRouteTarget;
  readonly background: boolean;
}) {
  return (
    <SplitWorkbenchHost primaryTarget={target} suspended={false} background={background}>
      <ThreadRouteView target={target} background={background} keepAliveHidden={background} />
    </SplitWorkbenchHost>
  );
});
