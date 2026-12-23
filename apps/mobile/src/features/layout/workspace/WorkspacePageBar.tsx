import type { AppBarAction, AppBarMenu } from "../../../components/ui/AppBar.types";
import type { ReactNode } from "react";
import { AppBar } from "../../../components/ui/AppBar";

export interface WorkspacePageBarProps {
  readonly title: string;
  readonly subtitle?: string | undefined;
  readonly actions?: readonly AppBarAction[];
  readonly menus?: readonly AppBarMenu[];
  readonly onBack?: (() => void) | undefined;
  readonly guardBack?: boolean | undefined;
  readonly iosTitleContent?: ReactNode;
  readonly titleContent?: ReactNode;
  readonly optionsVersion?: unknown;
}

export function WorkspacePageBar(props: WorkspacePageBarProps) {
  return (
    <AppBar
      title={props.title}
      subtitle={props.iosTitleContent || props.titleContent ? undefined : props.subtitle}
      actions={props.actions}
      menus={props.menus}
      onBack={props.onBack}
      guardBack={props.guardBack}
      iosTitleContent={props.iosTitleContent ?? props.titleContent}
      optionsVersion={props.optionsVersion}
    />
  );
}
