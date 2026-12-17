import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { HttpClient, HttpClientResponse } from "effect/http";
import { syncGlimmerFiles } from "./glimmer-transfer-upload.ts";

const name = "微光-Android-v4.2.0.apk";
const entry = (id: string, fileName = name) => ({ id, kind: "file", name: fileName, sizeBytes: 9 });
const previous = [
  entry("same"),
  entry("old", "微光-Android-v4.1.4.apk"),
  entry("debug", "微光-Android-v4.1.4-debug.apk"),
  entry("other", "微光-iOS-v4.1.4.ipa"),
  entry("newer", "微光-Android-v4.2.1.apk"),
  { ...entry("text"), kind: "text" },
];

it.effect.each([
  {
    label: "replaces a different file of the same name and length",
    existing: "version-A",
    saved: "version-B",
    uploaded: true,
    verified: true,
  },
  {
    label: "reuses only a byte-identical readable file",
    existing: "version-B",
    saved: "",
    uploaded: false,
    verified: true,
  },
  {
    label: "preserves previous packages when a new download is corrupt",
    existing: "version-A",
    saved: "version-C",
    uploaded: true,
    verified: false,
  },
  {
    label: "repairs a missing same-sized item",
    existing: null,
    saved: "version-B",
    uploaded: true,
    verified: true,
  },
])("$label", ({ existing, saved, uploaded, verified }) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const file = path.join(yield* fs.makeTempDirectoryScoped(), name);
    yield* fs.writeFileString(file, "version-B");
    const requests: string[] = [];
    const client = HttpClient.make((request, url) => {
      const route = url.pathname.slice("/api/custom/file-transfer/".length);
      requests.push(`${request.method} ${route}`);
      let response: Response;
      if (route === "items") response = Response.json({ ok: true, items: previous });
      else if (route === "items/same/download")
        response = new Response(existing, { status: existing === null ? 404 : 200 });
      else if (route === "upload") {
        expect(url.searchParams.get("name")).toBe(name);
        expect(request.body._tag).toBe("Stream");
        response = Response.json({ ok: true, item: entry("fresh") }, { status: 201 });
      } else if (route === "items/fresh/download") response = new Response(saved);
      else if (request.method === "DELETE") response = Response.json({ ok: true, deleted: true });
      else return Effect.die(`unexpected transfer request ${route}`);
      return Effect.succeed(HttpClientResponse.fromWeb(request, response));
    });
    const result = yield* syncGlimmerFiles([file], 3773, "fixture").pipe(
      Effect.provideService(HttpClient.HttpClient, client),
      Effect.exit,
    );
    expect(result._tag).toBe(verified ? "Success" : "Failure");
    expect(requests).toEqual([
      "GET items",
      "GET items/same/download",
      ...(uploaded ? ["POST upload", "GET items/fresh/download"] : []),
      ...(verified && uploaded ? ["DELETE items/same"] : []),
      ...(verified ? ["DELETE items/old"] : []),
    ]);
  }).pipe(Effect.provide(NodeServices.layer)),
);
