import { describe, expect, it } from "vite-plus/test";

import {
  imageMimeType,
  isSvgAttachment,
  resolveSniffedImageMimeType,
  sniffImageMimeType,
} from "./image.ts";

it("recognizes SVG previews without promoting them to provider images", () => {
  for (const mimeType of [
    "image/svg+xml",
    "IMAGE/SVG+XML; charset=utf-8",
    "",
    "application/octet-stream",
  ]) {
    const attachment = { name: "diagram.SVG", mimeType };
    expect(isSvgAttachment(attachment)).toBe(true);
    expect(imageMimeType(attachment)).toBeNull();
  }
  expect(isSvgAttachment({ name: "diagram.svg", mimeType: "application/pdf" })).toBe(false);
  expect(isSvgAttachment({ name: "photo.png", mimeType: "image/png" })).toBe(false);
});

describe("sniffImageMimeType", () => {
  const ascii = (value: string) => new TextEncoder().encode(value);

  it.each([
    [Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), "image/png"],
    [Uint8Array.of(0xff, 0xd8, 0xff), "image/jpeg"],
    [ascii("GIF87a"), "image/gif"],
    [ascii("GIF89a"), "image/gif"],
    [ascii("RIFF1234WEBP"), "image/webp"],
    [ascii("BM"), "image/bmp"],
  ])("recognizes the header for %j as %s", (bytes, mimeType) => {
    expect(sniffImageMimeType(bytes)).toBe(mimeType);
  });

  it.each([
    new Uint8Array(),
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a),
    Uint8Array.of(0xff, 0xd8, 0x00),
    ascii("GIF8"),
    ascii("GIF88a"),
    ascii("RIFF1234WAVE"),
    ascii("RIFX1234WEBP"),
    ascii("RIFF1234WEB"),
    ascii("B"),
    ascii("<html>"),
  ])("ignores unrecognized and incomplete headers %j", (bytes) => {
    expect(sniffImageMimeType(bytes)).toBeNull();
  });

  it("prefers the header and normalizes the declared type as a fallback", () => {
    const declared = " IMAGE/PNG ; charset=binary";
    expect(resolveSniffedImageMimeType(Uint8Array.of(0xff, 0xd8, 0xff), declared)).toBe(
      "image/jpeg",
    );
    expect(resolveSniffedImageMimeType(ascii("unknown"), declared)).toBe("image/png");
  });
});
