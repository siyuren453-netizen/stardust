// Match the sidebar gap during a drag, before pointer-up commits its visibility.
export const COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS =
  "[[data-sidebar-state=collapsed]:not([data-sidebar-drag-state=expanded]):not([data-utility-topbar=true])_&]:pl-[var(--workspace-titlebar-content-left)] [[data-sidebar-drag-state=collapsed]:not([data-utility-topbar=true])_&]:pl-[var(--workspace-titlebar-content-left)] max-md:[[data-sidebar-state=expanded]:not([data-utility-topbar=true])_&]:pl-[var(--workspace-titlebar-content-left)] [[data-sidebar-drag-state]_&]:transition-none!";

export const TITLEBAR_LAYOUT_CONTROLS_INSET_CLASS =
  "pr-[calc(var(--workspace-controls-right)+var(--workspace-titlebar-controls-reserve))] wco:pr-[calc(var(--workspace-controls-right)+var(--workspace-titlebar-controls-reserve))]";
