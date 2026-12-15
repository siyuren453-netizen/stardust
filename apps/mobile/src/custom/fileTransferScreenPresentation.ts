import type { EnvironmentId } from "@t3tools/contracts";
import { type ViewStyle } from "react-native";
import { type AppSymbolName } from "../components/ui/AppSymbol";
import { type GlimmerDepthTokens } from "../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../lib/mobileTheme";
import type { CustomServerConnection } from "./customHttp";
import { type DownloadedMobileFile } from "./downloadedFiles";
import {
  MOBILE_HOST_FS_DEFAULT_PAGE_SIZE,
  type HostFsRoot,
  type HostFsBreadcrumb,
  type HostFsEntry,
  type HostFsSort,
  type FileTransferSourceClient,
} from "./fileTransfer";

export const HOST_SEARCH_DEBOUNCE_MS = 220;

export const FILE_TRANSFER_LIST_PAGE_SIZE = MOBILE_HOST_FS_DEFAULT_PAGE_SIZE;

export type ActiveTab = "host-fs" | "dropbox" | "downloads";

export interface FileTransferEnvironmentOption {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly connected: boolean;
}

export interface FileTransferScreenProps {
  readonly connection: CustomServerConnection | null;
  readonly environmentLabel?: string | null | undefined;
  readonly environments?: ReadonlyArray<FileTransferEnvironmentOption> | undefined;
  readonly selectedEnvironmentId?: EnvironmentId | null | undefined;
  readonly onSelectEnvironment?: ((environmentId: EnvironmentId) => void) | undefined;
  readonly appearance: MobileThemeAppearance;
  readonly isRainyWindow?: boolean | undefined;
  readonly onBack?: (() => void) | undefined;
}

export function resolveFileTransferConnectionStatus({
  connection,
  environments,
  selectedEnvironmentId,
}: Pick<FileTransferScreenProps, "connection" | "environments" | "selectedEnvironmentId">) {
  if (connection) return "connected";
  if (selectedEnvironmentId) {
    return environments?.some(
      (host) => host.environmentId === selectedEnvironmentId && host.connected,
    )
      ? "connecting"
      : "offline";
  }
  return environments?.some((host) => host.connected) ? "select-computer" : "offline";
}

export interface StatusBanner {
  readonly tone: "default" | "danger";
  readonly message: string;
}

export interface TextPreviewPayload {
  readonly id: string;
  readonly name: string;
  readonly content: string;
  readonly sizeBytes: number;
  readonly sourceLabel: string;
}

export interface HostFsState {
  readonly connectionKey: string;
  readonly roots: ReadonlyArray<HostFsRoot>;
  readonly rootsError: string | null;
  readonly currentPath: string;
  readonly parentPath: string | null;
  readonly breadcrumbs: ReadonlyArray<HostFsBreadcrumb>;
  readonly entries: ReadonlyArray<HostFsEntry>;
  readonly nextCursor?: string | undefined;
  readonly effectiveSort?: HostFsSort | undefined;
  readonly totalCount: number;
  readonly skippedCount: number;
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  readonly loadMoreError: string | null;
  readonly listLoading: boolean;
  readonly listError: string | null;
}

export function resolveFileTransferUploadDestination(
  tab: ActiveTab,
  directory: Pick<HostFsState, "currentPath" | "listLoading" | "listError"> | null,
) {
  if (tab === "dropbox") return { scope: "dropbox" } as const;
  if (
    tab === "host-fs" &&
    directory?.currentPath &&
    !directory.listLoading &&
    !directory.listError
  ) {
    return { scope: "host-fs", path: directory.currentPath } as const;
  }
  return null;
}

export function mergeHostFsEntries(
  existing: ReadonlyArray<HostFsEntry>,
  incoming: ReadonlyArray<HostFsEntry>,
): ReadonlyArray<HostFsEntry> {
  if (incoming.length === 0) return existing;
  if (existing.length === 0) return incoming;
  const seen = new Set(existing.map((entry) => entry.path));
  const merged = [...existing];
  for (const entry of incoming) {
    if (seen.has(entry.path)) continue;
    seen.add(entry.path);
    merged.push(entry);
  }
  return merged;
}

export interface SurfacePalette {
  readonly tokens: GlimmerDepthTokens | null;
  readonly panelStyle: ViewStyle | undefined;
  readonly pillStyle: ViewStyle | undefined;
  readonly inputStyle: ViewStyle | undefined;
  readonly invertedButtonStyle: ViewStyle | undefined;
  readonly trackBg: string | undefined;
}

export function resolveSurfacePalette(
  _isRainyWindow: boolean,
  _appearance: MobileThemeAppearance,
): SurfacePalette {
  return {
    tokens: null,
    panelStyle: undefined,
    pillStyle: undefined,
    inputStyle: undefined,
    invertedButtonStyle: undefined,
    trackBg: undefined,
  };
}

export function normalizePathForCompare(rawPath: string): string {
  const unified = rawPath.replaceAll("/", "\\").trim();
  if (/^[A-Za-z]:\\?$/u.test(unified)) {
    return `${unified.slice(0, 2).toLowerCase()}\\`;
  }
  return unified.replace(/\\+$/u, "").toLowerCase();
}

export function sourceIconName(sourceClient: FileTransferSourceClient): AppSymbolName {
  switch (sourceClient) {
    case "windows-desktop":
    case "desktop":
      return "desktopcomputer";
    case "ios":
    case "android":
      return "iphone";
    case "web":
      return "globe";
    default:
      return "arrow.left.arrow.right";
  }
}

export function hostRootIconName(root: HostFsRoot): AppSymbolName {
  if (root.kind === "drive") return "internaldrive";
  switch (root.id) {
    case "downloads":
      return "tray.and.arrow.down";
    case "desktop":
      return "desktopcomputer";
    case "documents":
      return "doc.text";
    case "home":
      return "house";
    default:
      return "folder";
  }
}

export function hostEntryIconName(entry: HostFsEntry): AppSymbolName {
  if (entry.kind === "directory") return "folder.fill";
  if (entry.isImage) return "photo";
  const lower = entry.name.toLowerCase();
  if (/\.(ipa|apk|aab|exe|msi|dmg|pkg)$/i.test(lower)) return "cube";
  if (/\.(zip|tar|gz|tgz|rar|7z|bz2|xz)$/i.test(lower)) return "archivebox";
  if (/\.(txt|md|json|pdf|doc|docx|csv|log|ts|tsx|js|py)$/i.test(lower)) return "doc.text";
  return "doc";
}

export function downloadedFileIconName(file: DownloadedMobileFile): AppSymbolName {
  if (file.isImage) return "photo";
  if (file.category === "installer") return "cube";
  const lower = file.fileName.toLowerCase();
  if (/\.(zip|tar|gz|tgz|rar|7z|bz2|xz)$/i.test(lower)) return "archivebox";
  if (file.category === "document") return "doc.text";
  return "doc";
}

export function buildFileTransferStatusHeader(input: {
  readonly environmentLabel?: string | null | undefined;
  readonly isConnected: boolean;
  readonly activeTab: ActiveTab;
  readonly onlineLabel: string;
  readonly offlineLabel: string;
  readonly maxSizeLabel: string;
  readonly retentionLabel: string;
  readonly liveSyncLabel: string;
}): {
  readonly connectionLine: string;
  readonly policyLine: string;
  readonly liveSyncBadge: string | null;
} {
  const statusLabel = (input.isConnected ? input.onlineLabel : input.offlineLabel).trim();
  const envLabel = input.environmentLabel?.trim();
  const connectionLine = [envLabel, statusLabel].filter(Boolean).join(" · ");
  const policyLine = [input.maxSizeLabel.trim(), input.retentionLabel.trim()]
    .filter(Boolean)
    .join(" · ");
  const liveSyncBadge =
    input.isConnected && input.activeTab === "dropbox" ? input.liveSyncLabel.trim() || null : null;
  return {
    connectionLine,
    policyLine,
    liveSyncBadge,
  };
}
