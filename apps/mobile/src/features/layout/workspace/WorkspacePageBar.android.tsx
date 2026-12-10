import { NavigationContext } from "@react-navigation/native";
import { use } from "react";
import { V3PageTopBar } from "./WorkspaceDrawerContext";
import type { WorkspacePageBarProps } from "./WorkspacePageBar";

export function WorkspacePageBar(props: WorkspacePageBarProps) {
  const navigation = use(NavigationContext);
  const handleBack =
    props.onBack ?? (navigation?.canGoBack() ? () => navigation.goBack() : undefined);
  return <V3PageTopBar {...props} onBack={handleBack} />;
}
