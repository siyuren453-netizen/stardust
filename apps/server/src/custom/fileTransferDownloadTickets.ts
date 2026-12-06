// @effect-diagnostics nodeBuiltinImport:off -- Download tickets use Node crypto for random tokens and SHA-256 hashing.
import * as NodeCrypto from "node:crypto";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import type { FileTransferDownloadTicketKind } from "./fileTransferModel.ts";
import type { FileTransferService } from "./fileTransferService.ts";

const MAX_ACTIVE_DOWNLOAD_TICKETS = 512;

export function createFileTransferDownloadTickets({
  platform,
  downloadTicketMaxUses,
  downloadTicketTtlMs,
}: {
  readonly platform: NodeJS.Platform;
  readonly downloadTicketMaxUses: number;
  readonly downloadTicketTtlMs: number;
}) {
  const downloadTickets = new Map<
    string,
    {
      readonly kind: FileTransferDownloadTicketKind;
      readonly targetKey: string;
      readonly expiresAtMs: number;
      remainingUses: number;
    }
  >();

  const hashDownloadTicket = (token: string): string =>
    NodeCrypto.createHash("sha256").update(token, "utf8").digest("hex");

  const normalizeTicketTargetKey = (kind: FileTransferDownloadTicketKind, target: string): string =>
    kind === "host-fs" && platform === "win32" ? target.toLowerCase() : target;

  const pruneExpiredDownloadTickets = (nowMs: number) => {
    for (const [key, entry] of downloadTickets) {
      if (entry.expiresAtMs <= nowMs || entry.remainingUses <= 0) {
        downloadTickets.delete(key);
      }
    }
  };

  const revokeDropboxTickets = (itemIds?: ReadonlySet<string>) => {
    for (const [key, entry] of downloadTickets) {
      if (entry.kind !== "dropbox") continue;
      if (itemIds === undefined || itemIds.has(entry.targetKey)) {
        downloadTickets.delete(key);
      }
    }
  };

  const issueDownloadTicket: FileTransferService["Service"]["issueDownloadTicket"] = Effect.fn(
    "FileTransferService.issueDownloadTicket",
  )(function* (target) {
    const nowMs = yield* Clock.currentTimeMillis;
    pruneExpiredDownloadTickets(nowMs);
    while (downloadTickets.size >= MAX_ACTIVE_DOWNLOAD_TICKETS) {
      const oldestKey = downloadTickets.keys().next().value;
      if (oldestKey === undefined) break;
      downloadTickets.delete(oldestKey);
    }

    const token = NodeCrypto.randomBytes(32).toString("base64url");
    const expiresAtMs = nowMs + downloadTicketTtlMs;
    const rawTarget = target.kind === "dropbox" ? target.itemId : target.path;
    downloadTickets.set(hashDownloadTicket(token), {
      kind: target.kind,
      targetKey: normalizeTicketTargetKey(target.kind, rawTarget),
      expiresAtMs,
      remainingUses: downloadTicketMaxUses,
    });

    return {
      ticket: token,
      kind: target.kind,
      expiresAt: DateTime.formatIso(DateTime.makeUnsafe(expiresAtMs)),
      expiresInMs: downloadTicketTtlMs,
      maxUses: downloadTicketMaxUses,
    };
  });

  const consumeDownloadTicket: FileTransferService["Service"]["consumeDownloadTicket"] = Effect.fn(
    "FileTransferService.consumeDownloadTicket",
  )(function* (input) {
    const trimmedToken = input.token.trim();
    if (trimmedToken.length < 16 || trimmedToken.length > 256) {
      return false;
    }
    const nowMs = yield* Clock.currentTimeMillis;
    pruneExpiredDownloadTickets(nowMs);
    const key = hashDownloadTicket(trimmedToken);
    const record = downloadTickets.get(key);
    if (!record) {
      return false;
    }
    if (record.expiresAtMs <= nowMs || record.remainingUses <= 0) {
      downloadTickets.delete(key);
      return false;
    }
    if (record.kind !== input.kind) {
      return false;
    }
    const expectedTargetKey = normalizeTicketTargetKey(input.kind, input.target);
    if (record.targetKey !== expectedTargetKey) {
      return false;
    }
    if (input.consume) {
      record.remainingUses -= 1;
      if (record.remainingUses <= 0) {
        downloadTickets.delete(key);
      }
    }
    return true;
  });

  return {
    pruneExpiredDownloadTickets,
    revokeDropboxTickets,
    issueDownloadTicket,
    consumeDownloadTicket,
  };
}
