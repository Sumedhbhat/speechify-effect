import { Schema } from "effect";

export const Permission = Schema.Literals(["Accessibility", "Microphone"]);
export type Permission = typeof Permission.Type;

export const PermissionState = Schema.Struct({
  permission: Permission,
  allowed: Schema.Boolean,
  asksInPlace: Schema.Boolean,
  page: Schema.String,
});
export type PermissionState = typeof PermissionState.Type;

export class PlatformError extends Schema.TaggedError<PlatformError>()("PlatformError", {
  message: Schema.String,
  permission: Schema.optionalKey(Permission),
}) {}

export class RecognizerError extends Schema.TaggedError<RecognizerError>()("RecognizerError", {
  message: Schema.String,
}) {}

export class TextProblem extends Schema.TaggedError<TextProblem>()("TextProblem", {
  message: Schema.String,
}) {}

export type DictationError = PlatformError | RecognizerError;

export const describe = (cause: unknown) =>
  cause instanceof Error ? cause.message : String(cause);

export const failure = (cause: unknown) => ({
  _tag: "Failed" as const,
  message: describe(cause),
  ...(cause instanceof PlatformError && cause.permission ? { permission: cause.permission } : {}),
});
