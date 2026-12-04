// Match the sidebar gap during a drag, before pointer-up commits its visibility.
// When the desktop activity rail is present, SidebarControl hides its floating toggle (>=906px),
// so only macOS traffic lights need collapsed-sidebar clearance there.
export const COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS =
  "[[data-sidebar-state=collapsed]:not([data-sidebar-drag-state=expanded]):not([data-has-activity-rail=true])_&]:pl-[var(--workspace-titlebar-content-left)] [[data-sidebar-drag-state=collapsed]:not([data-has-activity-rail=true])_&]:pl-[var(--workspace-titlebar-content-left)] [[data-sidebar-state=collapsed]:not([data-sidebar-drag-state=expanded])[data-has-activity-rail=true][data-macos-window-controls-inset]_&]:pl-[calc(var(--desktop-window-controls-inset,90px)-3rem+0.75rem)] [[data-sidebar-drag-state=collapsed][data-has-activity-rail=true][data-macos-window-controls-inset]_&]:pl-[calc(var(--desktop-window-controls-inset,90px)-3rem+0.75rem)] max-md:[[data-sidebar-state=collapsed]:not([data-sidebar-drag-state=expanded])_&]:pl-[var(--workspace-titlebar-content-left)] max-[906px]:[[data-sidebar-state=expanded]_&]:pl-[var(--workspace-titlebar-content-left)] [[data-sidebar-drag-state]_&]:transition-none!";

export const TITLEBAR_LAYOUT_CONTROLS_INSET_CLASS =
  "pr-[calc(var(--workspace-controls-right)+var(--workspace-titlebar-controls-reserve))] wco:pr-[calc(var(--workspace-controls-right)+var(--workspace-titlebar-controls-reserve))]";
