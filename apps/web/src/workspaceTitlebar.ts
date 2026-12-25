// Narrow windows keep the sidebar trigger in the page header, including while its sheet closes.
export const COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS =
  "max-[906px]:[[data-sidebar-state]_&]:pl-(--workspace-titlebar-content-left)";

export const TITLEBAR_LAYOUT_CONTROLS_INSET_CLASS =
  "pr-[calc(var(--workspace-controls-right)+var(--workspace-titlebar-controls-reserve))] wco:pr-[calc(var(--workspace-controls-right)+var(--workspace-titlebar-controls-reserve))]";
