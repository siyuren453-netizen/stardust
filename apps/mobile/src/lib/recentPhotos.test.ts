import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  getPermissionsAsync: vi.fn(),
  requestPermissionsAsync: vi.fn(),
  presentPermissionsPicker: vi.fn(),
  exeForMetadata: vi.fn(),
  getUri: vi.fn(),
  getFilename: vi.fn(),
  queryEq: vi.fn(),
  queryOrderBy: vi.fn(),
  queryLimit: vi.fn(),
}));

vi.mock("expo-media-library", () => {
  class Query {
    eq(...args: unknown[]) {
      mocks.queryEq(...args);
      return this;
    }
    orderBy(...args: unknown[]) {
      mocks.queryOrderBy(...args);
      return this;
    }
    limit(...args: unknown[]) {
      mocks.queryLimit(...args);
      return this;
    }
    exeForMetadata() {
      return mocks.exeForMetadata();
    }
  }
  class Asset {
    readonly id: string;
    constructor(id: string) {
      this.id = id;
    }
    getUri() {
      return mocks.getUri(this.id);
    }
    getFilename() {
      return mocks.getFilename(this.id);
    }
  }
  return {
    Asset,
    Query,
    AssetField: { MEDIA_TYPE: "mediaType", CREATION_TIME: "creationTime" },
    MediaType: { IMAGE: "image" },
    getPermissionsAsync: mocks.getPermissionsAsync,
    requestPermissionsAsync: mocks.requestPermissionsAsync,
    presentPermissionsPicker: mocks.presentPermissionsPicker,
  };
});

import {
  classifyRecentPhotoPermission,
  loadRecentPhotos,
  openLimitedPhotosPicker,
  resolveRecentPhotoFiles,
  toggleRecentPhotoSelection,
} from "./recentPhotos";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("recentPhotos helpers", () => {
  it("classifies full, limited, undetermined, and denied photo permissions", () => {
    expect(classifyRecentPhotoPermission({ granted: true, accessPrivileges: "all" })).toBe(
      "granted",
    );
    expect(classifyRecentPhotoPermission({ granted: true, accessPrivileges: "limited" })).toBe(
      "limited",
    );
    expect(classifyRecentPhotoPermission({ granted: false, status: "undetermined" })).toBe(
      "undetermined",
    );
    expect(classifyRecentPhotoPermission({ granted: false, status: "denied" })).toBe("denied");
  });

  it("toggles selection in order and enforces max selection count", () => {
    let selected: ReadonlyArray<string> = [];
    selected = toggleRecentPhotoSelection(selected, "p1", 2);
    selected = toggleRecentPhotoSelection(selected, "p2", 2);
    selected = toggleRecentPhotoSelection(selected, "p3", 2);
    expect(selected).toEqual(["p1", "p2"]);

    selected = toggleRecentPhotoSelection(selected, "p1", 2);
    expect(selected).toEqual(["p2"]);

    selected = toggleRecentPhotoSelection(selected, "p3", 2);
    expect(selected).toEqual(["p2", "p3"]);
  });

  it("requests photo permission when undetermined and returns newest photos first", async () => {
    mocks.getPermissionsAsync.mockResolvedValue({
      granted: false,
      status: "undetermined",
      canAskAgain: true,
    });
    mocks.requestPermissionsAsync.mockResolvedValue({
      granted: true,
      status: "granted",
      accessPrivileges: "all",
      canAskAgain: true,
    });
    mocks.exeForMetadata.mockResolvedValue([
      {
        id: "ph://asset-2",
        filename: "IMG_0002.HEIC",
        width: 1200,
        height: 1600,
        creationTime: 2000,
      },
      {
        id: "ph://asset-1",
        filename: "IMG_0001.PNG",
        width: 800,
        height: 600,
        creationTime: 1000,
      },
    ]);

    const snapshot = await loadRecentPhotos({ limit: 12, requestPermission: true });
    expect(mocks.getPermissionsAsync).toHaveBeenCalledWith(false, ["photo"]);
    expect(mocks.requestPermissionsAsync).toHaveBeenCalledWith(false, ["photo"]);
    expect(mocks.queryEq).toHaveBeenCalledWith("mediaType", "image");
    expect(mocks.queryOrderBy).toHaveBeenCalledWith({ key: "creationTime", ascending: false });
    expect(mocks.queryLimit).toHaveBeenCalledWith(12);
    expect(snapshot).toEqual({
      permission: "granted",
      canAskAgain: true,
      items: [
        {
          id: "ph://asset-2",
          previewUri: "ph://asset-2",
          filename: "IMG_0002.HEIC",
          width: 1200,
          height: 1600,
          creationTime: 2000,
        },
        {
          id: "ph://asset-1",
          previewUri: "ph://asset-1",
          filename: "IMG_0001.PNG",
          width: 800,
          height: 600,
          creationTime: 1000,
        },
      ],
    });
  });

  it("returns denied state without querying assets when permission is refused", async () => {
    mocks.getPermissionsAsync.mockResolvedValue({
      granted: false,
      status: "denied",
      canAskAgain: false,
    });

    const snapshot = await loadRecentPhotos({ requestPermission: true });
    expect(mocks.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(mocks.exeForMetadata).not.toHaveBeenCalled();
    expect(snapshot).toEqual({
      permission: "denied",
      canAskAgain: false,
      items: [],
    });
  });

  it("resolves selected recent photos to readable URIs and skips unreadable entries", async () => {
    mocks.getUri.mockImplementation(async (id: string) => {
      if (id === "ph://missing") throw new Error("not found");
      return `file:///tmp/${id.replace("ph://", "")}.jpg`;
    });
    mocks.getFilename.mockResolvedValue("fallback.jpg");

    const files = await resolveRecentPhotoFiles([
      {
        id: "ph://ok",
        previewUri: "ph://ok",
        filename: "IMG_10.PNG",
        width: 100,
        height: 200,
        creationTime: 1,
      },
      {
        id: "ph://missing",
        previewUri: "ph://missing",
        filename: "gone.jpg",
        width: 100,
        height: 200,
        creationTime: 2,
      },
    ]);

    expect(files).toEqual([
      {
        uri: "file:///tmp/ok.jpg",
        fileName: "IMG_10.PNG",
        mimeType: "image/png",
        width: 100,
        height: 200,
      },
    ]);

    mocks.presentPermissionsPicker.mockResolvedValue(undefined);
    expect(await openLimitedPhotosPicker()).toBe(true);
    expect(mocks.presentPermissionsPicker).toHaveBeenCalledWith(["photo"]);
  });
});
