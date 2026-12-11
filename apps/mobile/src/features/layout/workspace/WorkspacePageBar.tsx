import type { AppBarAction, AppBarMenu } from "../../../components/ui/AppBar.types";
import { AppBar } from "../../../components/ui/AppBar";

export interface WorkspacePageBarProps {
  readonly title: string;
  readonly subtitle?: string | undefined;
  readonly actions?: readonly AppBarAction[];
  readonly menus?: readonly AppBarMenu[];
  readonly onBack?: (() => void) | undefined;
}

export function WorkspacePageBar(props: WorkspacePageBarProps) {
  return (
    <AppBar
      title={props.title}
      subtitle={props.subtitle}
      actions={props.actions}
      menus={props.menus}
      onBack={props.onBack}
    />
  );
}
