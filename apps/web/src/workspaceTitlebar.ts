// Match the sidebar gap during a drag, before pointer-up commits its visibility.
// Desktop layouts with PrimaryActivityRail omit the floating SidebarControl button,
// reserving inset only on mobile, non-rail shells, or macOS traffic lights when collapsed.
export const COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS =
  "[[data-sidebar-state=collapsed]:not([data-sidebar-drag-state=expanded]):not([data-has-activity-rail=true])_&]:pl-[var(--workspace-titlebar-content-left)] [[data-sidebar-drag-state=collapsed]:not([data-has-activity-rail=true])_&]:pl-[var(--workspace-titlebar-content-left)] max-md:[[data-sidebar-state=collapsed]:not([data-sidebar-drag-state=expanded])_&]:pl-[var(--workspace-titlebar-content-left)] max-md:[[data-sidebar-state=expanded]_&]:pl-[var(--workspace-titlebar-content-left)] md:[[data-has-activity-rail=true][data-macos-window-controls-inset][data-sidebar-state=collapsed]:not([data-sidebar-drag-state=expanded])_&]:pl-[calc(var(--desktop-window-controls-inset,90px)-3rem+0.5rem)] [[data-sidebar-drag-state]_&]:transition-none!";

export const TITLEBAR_LAYOUT_CONTROLS_INSET_CLASS =
  "pr-[calc(var(--workspace-controls-right)+var(--workspace-titlebar-controls-reserve))] wco:pr-[calc(var(--workspace-controls-right)+var(--workspace-titlebar-controls-reserve))]";
