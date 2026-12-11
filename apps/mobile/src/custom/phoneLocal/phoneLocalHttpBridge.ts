import {
  AuthSessionState,
  ExecutionEnvironmentDescriptor,
  OrchestrationV2ShellHttpSnapshot,
  OrchestrationV2ThreadBoundedSnapshot,
  OrchestrationV2ThreadDetailSnapshot,
  OrchestrationV2ThreadHistoryPage,
  OrchestrationV2ThreadTranscript,
  PHONE_LOCAL_HTTP_ORIGIN,
  ThreadId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import { commitLocalAttachmentUpload, ensureLocalAttachmentLoaded } from "./phoneLocalAttachments";
import {
  buildPhoneLocalAuthSession,
  buildPhoneLocalEnvironmentDescriptor,
  getPhoneLocalShellSnapshot,
  getPhoneLocalThreadBoundedSnapshot,
  getPhoneLocalThreadDetailSnapshot,
  getPhoneLocalThreadHistoryPage,
  getPhoneLocalThreadTranscript,
} from "./phoneLocalRuntime";

const encodeDescriptor = Schema.encodeSync(ExecutionEnvironmentDescriptor);
const encodeAuthSession = Schema.encodeSync(AuthSessionState);
const encodeShellHttpSnapshot = Schema.encodeSync(OrchestrationV2ShellHttpSnapshot);
const encodeThreadDetailSnapshot = Schema.encodeSync(OrchestrationV2ThreadDetailSnapshot);
const encodeThreadBoundedSnapshot = Schema.encodeSync(OrchestrationV2ThreadBoundedSnapshot);
const encodeThreadHistoryPage = Schema.encodeSync(OrchestrationV2ThreadHistoryPage);
const encodeThreadTranscript = Schema.encodeSync(OrchestrationV2ThreadTranscript);

function extractUrlString(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

export function isPhoneLocalHttpUrl(input: RequestInfo | URL): boolean {
  const url = extractUrlString(input);
  return url === PHONE_LOCAL_HTTP_ORIGIN || url.startsWith(`${PHONE_LOCAL_HTTP_ORIGIN}/`);
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function threadNotFoundResponse(): Response {
  return jsonResponse(
    {
      _tag: "EnvironmentResourceNotFoundError",
      code: "not_found",
      reason: "thread_not_found",
      traceId: "phone-local",
    },
    404,
  );
}

async function readRequestBodyBytes(init?: RequestInit): Promise<Uint8Array> {
  const body = init?.body;
  if (!body) return new Uint8Array(0);
  if (typeof body === "string") return new TextEncoder().encode(body);
  if (body instanceof Uint8Array) return body;
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  if (ArrayBuffer.isView(body)) {
    return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  }
  if (typeof Blob !== "undefined" && body instanceof Blob) {
    return new Uint8Array(await body.arrayBuffer());
  }
  return new Uint8Array(0);
}

export async function handlePhoneLocalHttpRequest(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const parsed = new URL(extractUrlString(input));
  const pathname = parsed.pathname.replace(/\/+$/u, "") || "/";

  const uploadMatch = /^\/api\/attachments\/upload\/([^/]+)$/u.exec(pathname);
  if (uploadMatch?.[1]) {
    const token = decodeURIComponent(uploadMatch[1]);
    const contentType = new Headers(init?.headers).get("content-type");
    const bytes = await readRequestBodyBytes(init);
    const stored = commitLocalAttachmentUpload(token, bytes, contentType);
    if (!stored) {
      return jsonResponse({ ok: false, error: m(msg("Upload slot not found.")) }, 404);
    }
    return jsonResponse({ ok: true, attachmentId: stored.id }, 200);
  }

  const assetMatch = /^\/api\/assets\/([^/]+)\/[^/]+$/u.exec(pathname);
  if (assetMatch?.[1]) {
    const stored = await ensureLocalAttachmentLoaded(decodeURIComponent(assetMatch[1]));
    if (!stored) {
      return jsonResponse({ ok: false, error: m(msg("Attachment not found.")) }, 404);
    }
    if (stored.textContent !== undefined) {
      return new Response(stored.textContent, {
        status: 200,
        headers: { "Content-Type": stored.mimeType || "text/plain; charset=utf-8" },
      });
    }
    return jsonResponse({ ok: true, id: stored.id, mimeType: stored.mimeType }, 200);
  }

  if (pathname === "/.well-known/t3/environment" || pathname === "/api/environment") {
    return jsonResponse(encodeDescriptor(buildPhoneLocalEnvironmentDescriptor()));
  }

  if (pathname === "/api/auth/session") {
    return jsonResponse(encodeAuthSession(buildPhoneLocalAuthSession()));
  }

  if (pathname === "/api/orchestration/shell" || pathname === "/api/orchestration/v2/shell") {
    const snapshot = await getPhoneLocalShellSnapshot();
    return jsonResponse(encodeShellHttpSnapshot(snapshot));
  }

  const boundedMatch = /^\/api\/orchestration\/threads\/([^/]+)\/bounded$/u.exec(pathname);
  if (boundedMatch?.[1]) {
    const threadId = ThreadId.make(decodeURIComponent(boundedMatch[1]));
    const bounded = await getPhoneLocalThreadBoundedSnapshot(threadId);
    if (!bounded) return threadNotFoundResponse();
    return jsonResponse(encodeThreadBoundedSnapshot(bounded));
  }

  const historyMatch = /^\/api\/orchestration(?:\/v2)?\/threads\/([^/]+)\/history$/u.exec(pathname);
  if (historyMatch?.[1]) {
    const threadId = ThreadId.make(decodeURIComponent(historyMatch[1]));
    const page = await getPhoneLocalThreadHistoryPage(threadId);
    if (!page) return threadNotFoundResponse();
    return jsonResponse(encodeThreadHistoryPage(page));
  }

  const transcriptMatch = /^\/api\/orchestration\/threads\/([^/]+)\/transcript$/u.exec(pathname);
  if (transcriptMatch?.[1]) {
    const threadId = ThreadId.make(decodeURIComponent(transcriptMatch[1]));
    const transcript = await getPhoneLocalThreadTranscript(threadId);
    if (!transcript) return threadNotFoundResponse();
    return jsonResponse(encodeThreadTranscript(transcript));
  }

  const threadMatch = /^\/api\/orchestration(?:\/v2)?\/threads\/([^/]+)(?:\/snapshot)?$/u.exec(
    pathname,
  );
  if (threadMatch?.[1]) {
    const threadId = ThreadId.make(decodeURIComponent(threadMatch[1]));
    const detail = await getPhoneLocalThreadDetailSnapshot(threadId);
    if (!detail) return threadNotFoundResponse();
    return jsonResponse(encodeThreadDetailSnapshot(detail));
  }

  return jsonResponse({ ok: false, error: m(msg("Not available on phone-local runtime")) }, 404);
}

export function createPhoneLocalFetch(
  fallbackFetch: typeof globalThis.fetch,
): typeof globalThis.fetch {
  return (input: RequestInfo | URL, init?: RequestInit) => {
    if (isPhoneLocalHttpUrl(input)) {
      return handlePhoneLocalHttpRequest(input, init);
    }
    return fallbackFetch(input, init);
  };
}
