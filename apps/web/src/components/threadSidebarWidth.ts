// v4: unified single-column Direction A left sidebar (236 @ 906 / 252 @ 1280 / 288 @ 1920).
export const THREAD_SIDEBAR_WIDTH_STORAGE_KEY = "chat_thread_sidebar_width_v4";
const THREAD_SIDEBAR_DEFAULT_WIDTH = 252;
const THREAD_SIDEBAR_NARROW_WIDTH = 236;
const THREAD_SIDEBAR_WIDE_WIDTH = 288;
const THREAD_SIDEBAR_MIN_WIDTH = 208;
export const THREAD_MAIN_CONTENT_MIN_WIDTH = 560;

export function resolveDefaultThreadSidebarWidth(viewportWidth: number): number {
  if (viewportWidth <= 1080) return THREAD_SIDEBAR_NARROW_WIDTH;
  if (viewportWidth >= 1600) return THREAD_SIDEBAR_WIDE_WIDTH;
  return THREAD_SIDEBAR_DEFAULT_WIDTH;
}

export function resolveThreadSidebarMinimumWidth(brandWidth: number): number {
  return Math.max(THREAD_SIDEBAR_MIN_WIDTH, Math.ceil(brandWidth));
}

export function resolveThreadSidebarMaximumWidth(
  viewportWidth: number,
  minimumWidth = THREAD_SIDEBAR_MIN_WIDTH,
): number {
  return Math.max(minimumWidth, Math.floor(viewportWidth) - THREAD_MAIN_CONTENT_MIN_WIDTH);
}

export function clampThreadSidebarWidth(
  width: number,
  minimumWidth: number,
  maximumWidth: number,
): number {
  return Math.min(maximumWidth, Math.max(minimumWidth, width));
}

export function resolveInitialThreadSidebarWidth(
  storedWidth: number | null,
  viewportWidth?: number,
): number {
  const defaultWidth =
    viewportWidth === undefined
      ? THREAD_SIDEBAR_DEFAULT_WIDTH
      : resolveDefaultThreadSidebarWidth(viewportWidth);
  return storedWidth === null ? defaultWidth : Math.max(THREAD_SIDEBAR_MIN_WIDTH, storedWidth);
}
