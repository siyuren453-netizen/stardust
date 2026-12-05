import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpServerResponse } from "effect/http";

export const boundedString = (max: number) => Schema.String.check(Schema.isMaxLength(max));
export const optionalString = (max: number) => Schema.optionalKey(boundedString(max));
export const queryFlag = Schema.optionalKey(Schema.Literals(["0", "1", "true", "false"]));
export const queryInteger = (min: number, max = Number.MAX_SAFE_INTEGER) =>
  Schema.optionalKey(
    Schema.String.check(
      Schema.isPattern(/^\d+$/u),
      Schema.makeFilter((value) => Number(value) >= min && Number(value) <= max),
    ),
  );

export function queryValidator(
  fields: Readonly<Record<string, Schema.ConstraintDecoder<unknown>>>,
) {
  const decode = Schema.decodeUnknownOption(Schema.Struct(fields));
  return (query: URLSearchParams) => {
    const values: Record<string, unknown> = Object.create(null);
    for (const [key, value] of query) {
      if (Object.hasOwn(values, key)) return false;
      values[key] = value;
    }
    return Option.isSome(decode(values));
  };
}

export const invalidQuery = () =>
  HttpServerResponse.jsonUnsafe(
    { ok: false, errorCode: "invalid_request", error: "查询参数无效或超出范围。" },
    { status: 400, headers: { "cache-control": "no-store" } },
  );
