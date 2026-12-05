export type RecentPhotoPermissionState =
  | "granted"
  | "limited"
  | "denied"
  | "undetermined"
  | "unavailable";

export interface RecentPhotoItem {
  readonly id: string;
  readonly previewUri: string;
  readonly filename: string | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly creationTime: number | null;
}

export interface RecentPhotosSnapshot {
  readonly permission: RecentPhotoPermissionState;
  readonly canAskAgain: boolean;
  readonly items: ReadonlyArray<RecentPhotoItem>;
}

export interface ResolvedRecentPhotoFile {
  readonly uri: string;
  readonly fileName: string | null;
  readonly mimeType: string | null;
  readonly width: number | null;
  readonly height: number | null;
}

const DEFAULT_RECENT_PHOTO_LIMIT = 24;

type ExpoMediaLibraryModule = typeof import("expo-media-library");

async function loadMediaLibrary(): Promise<ExpoMediaLibraryModule | null> {
  try {
    return await import("expo-media-library");
  } catch {
    return null;
  }
}

export function classifyRecentPhotoPermission(response: {
  readonly granted?: boolean;
  readonly status?: string;
  readonly accessPrivileges?: "all" | "limited" | "none";
}): RecentPhotoPermissionState {
  if (response.accessPrivileges === "limited") {
    return "limited";
  }
  if (response.granted === true || response.accessPrivileges === "all") {
    return "granted";
  }
  if (response.status === "undetermined") {
    return "undetermined";
  }
  return "denied";
}

export function toggleRecentPhotoSelection(
  selectedIds: ReadonlyArray<string>,
  id: string,
  maxSelection: number,
): ReadonlyArray<string> {
  if (selectedIds.includes(id)) {
    return selectedIds.filter((entry) => entry !== id);
  }
  if (maxSelection <= 0 || selectedIds.length >= maxSelection) {
    return selectedIds;
  }
  return [...selectedIds, id];
}

function guessImageMimeType(name: string | null | undefined, uri: string): string | null {
  const candidate = (name?.trim() || uri.split("?")[0] || "").toLowerCase();
  if (candidate.endsWith(".png")) return "image/png";
  if (candidate.endsWith(".jpg") || candidate.endsWith(".jpeg")) return "image/jpeg";
  if (candidate.endsWith(".gif")) return "image/gif";
  if (candidate.endsWith(".webp")) return "image/webp";
  if (candidate.endsWith(".heic") || candidate.endsWith(".heif")) return "image/heic";
  return null;
}

export async function loadRecentPhotos(input?: {
  readonly limit?: number;
  readonly requestPermission?: boolean;
}): Promise<RecentPhotosSnapshot> {
  const mediaLibrary = await loadMediaLibrary();
  if (!mediaLibrary || typeof mediaLibrary.getPermissionsAsync !== "function") {
    return { permission: "unavailable", canAskAgain: false, items: [] };
  }

  try {
    let response = await mediaLibrary.getPermissionsAsync(false, ["photo"]);
    let permission = classifyRecentPhotoPermission(response);
    if (
      permission === "undetermined" &&
      input?.requestPermission === true &&
      typeof mediaLibrary.requestPermissionsAsync === "function"
    ) {
      response = await mediaLibrary.requestPermissionsAsync(false, ["photo"]);
      permission = classifyRecentPhotoPermission(response);
    }

    if (permission !== "granted" && permission !== "limited") {
      return {
        permission,
        canAskAgain: response.canAskAgain !== false,
        items: [],
      };
    }

    const limit = Math.max(1, input?.limit ?? DEFAULT_RECENT_PHOTO_LIMIT);
    const metadata = await new mediaLibrary.Query()
      .eq(mediaLibrary.AssetField.MEDIA_TYPE, mediaLibrary.MediaType.IMAGE)
      .orderBy({ key: mediaLibrary.AssetField.CREATION_TIME, ascending: false })
      .limit(limit)
      .exeForMetadata();

    const items: RecentPhotoItem[] = metadata
      .filter((entry) => typeof entry.id === "string" && entry.id.length > 0)
      .map((entry) => ({
        id: entry.id,
        previewUri: entry.id,
        filename: entry.filename ?? null,
        width: entry.width ?? null,
        height: entry.height ?? null,
        creationTime: entry.creationTime ?? null,
      }));

    return {
      permission,
      canAskAgain: response.canAskAgain !== false,
      items,
    };
  } catch {
    return { permission: "unavailable", canAskAgain: false, items: [] };
  }
}

export async function requestRecentPhotoPermission(): Promise<RecentPhotoPermissionState> {
  const mediaLibrary = await loadMediaLibrary();
  if (!mediaLibrary || typeof mediaLibrary.requestPermissionsAsync !== "function") {
    return "unavailable";
  }
  try {
    const response = await mediaLibrary.requestPermissionsAsync(false, ["photo"]);
    return classifyRecentPhotoPermission(response);
  } catch {
    return "unavailable";
  }
}

export async function openLimitedPhotosPicker(): Promise<boolean> {
  const mediaLibrary = await loadMediaLibrary();
  if (!mediaLibrary || typeof mediaLibrary.presentPermissionsPicker !== "function") {
    return false;
  }
  try {
    await mediaLibrary.presentPermissionsPicker(["photo"]);
    return true;
  } catch {
    return false;
  }
}

export async function resolveRecentPhotoFiles(
  items: ReadonlyArray<RecentPhotoItem>,
): Promise<ReadonlyArray<ResolvedRecentPhotoFile>> {
  if (items.length === 0) return [];
  const mediaLibrary = await loadMediaLibrary();
  if (!mediaLibrary) return [];

  const resolved: ResolvedRecentPhotoFile[] = [];
  for (const item of items) {
    try {
      const asset = new mediaLibrary.Asset(item.id);
      const uri = await asset.getUri();
      if (!uri) continue;
      const fileName = item.filename?.trim() || (await asset.getFilename().catch(() => "")) || null;
      resolved.push({
        uri,
        fileName,
        mimeType: guessImageMimeType(fileName, uri),
        width: item.width,
        height: item.height,
      });
    } catch {
      // Skip unreadable/deleted cloud assets rather than failing the whole batch.
    }
  }
  return resolved;
}
