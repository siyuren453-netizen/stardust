import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpServerResponse } from "effect/http";

const decodeBody = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

export function withJsonDiagnostics(
  response: HttpServerResponse.HttpServerResponse,
  traceId: string,
  dpopFailureReason?: string,
) {
  const headers = { "x-trace-id": traceId };
  if (
    response.body._tag !== "Uint8Array" ||
    !response.body.contentType.includes("application/json")
  )
    return HttpServerResponse.setHeaders(response, headers);
  const body = Option.getOrUndefined(decodeBody(new TextDecoder().decode(response.body.body)));
  if (!body) return HttpServerResponse.setHeaders(response, headers);
  return HttpServerResponse.jsonUnsafe(
    {
      ...body,
      error: body.error ?? body.message ?? "请求无效。",
      traceId,
      ...(dpopFailureReason ? { dpopFailureReason } : {}),
    },
    {
      status: response.status,
      headers: { ...response.headers, ...headers },
      cookies: response.cookies,
    },
  );
}
