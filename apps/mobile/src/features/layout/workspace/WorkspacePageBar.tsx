import type { ReactElement } from "react";
import type { AppBarAction } from "../../../components/ui/AppBar.types";
import { AppBar } from "../../../components/ui/AppBar";
import { Toolbar } from "../../../components/ui/Toolbar";
import { NativeStackScreenOptions } from "../../../native/StackHeader";

export interface WorkspacePageBarProps {
  readonly title: string;
  readonly subtitle?: string | undefined;
  readonly actions?: readonly AppBarAction[];
  readonly trailing?: ReactElement;
  readonly onBack?: (() => void) | undefined;
}

export function WorkspacePageBar({
  title,
  subtitle,
  trailing,
  actions,
  onBack,
}: WorkspacePageBarProps) {
  return (
    <>
      <NativeStackScreenOptions options={{ headerTransparent: false }} />
      <AppBar
        title={title}
        actions={actions}
        subtitle={subtitle}
        onBack={onBack}
        trailing={trailing ? <Toolbar.Custom>{trailing}</Toolbar.Custom> : undefined}
      />
    </>
  );
}
