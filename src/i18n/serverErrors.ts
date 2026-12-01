import { plural, t } from "./runtime";
import type { TranslationKey } from "./types";

const SERVER_ERROR_KEYS = {
  INVALID_CLIENT: "errors.server.INVALID_CLIENT",
  INVALID_SESSION: "errors.server.INVALID_SESSION",
  INVITE_EXHAUSTED: "errors.server.INVITE_EXHAUSTED",
  ROOM_NOT_FOUND: "errors.server.ROOM_NOT_FOUND",
  KICKED: "errors.server.KICKED",
  KICKED_BY_MODERATOR: "errors.server.KICKED_BY_MODERATOR",
  PIN_REQUIRED: "errors.server.PIN_REQUIRED",
  PIN_INVALID: "errors.server.PIN_INVALID",
  PIN_RATE_LIMITED: "errors.server.PIN_RATE_LIMITED",
  CHANNEL_PIN_REQUIRED: "errors.server.CHANNEL_PIN_REQUIRED",
  CHANNEL_PIN_INVALID: "errors.server.CHANNEL_PIN_INVALID",
  CHANNEL_DELETE_DENIED: "errors.server.CHANNEL_DELETE_DENIED",
  CHANNEL_DELETE_NOT_FOUND: "errors.server.CHANNEL_DELETE_NOT_FOUND",
  CHANNEL_DELETE_LAST_CHANNEL: "errors.server.CHANNEL_DELETE_LAST_CHANNEL",
  CHANNEL_DELETE_PIN_REQUIRED: "errors.server.CHANNEL_DELETE_PIN_REQUIRED",
  CHANNEL_DELETE_RATE_LIMITED: "errors.server.CHANNEL_DELETE_RATE_LIMITED",
  CHANNEL_DELETE_PIN_INVALID: "errors.server.CHANNEL_DELETE_PIN_INVALID",
  FILE_TOO_LARGE: "errors.server.FILE_TOO_LARGE",
  FILE_EMPTY: "errors.server.FILE_EMPTY",
  ATTACHMENT_NOT_FOUND: "errors.server.ATTACHMENT_NOT_FOUND",
  UNAUTHORIZED: "errors.server.UNAUTHORIZED",
  UPLOAD_RATE_LIMITED: "errors.server.UPLOAD_RATE_LIMITED",
  FORBIDDEN: "errors.server.FORBIDDEN",
  INVALID_TARGET: "errors.server.INVALID_TARGET",
  MEMBER_NOT_FOUND: "errors.server.MEMBER_NOT_FOUND",
} as const satisfies Record<string, TranslationKey>;

export interface ServerErrorInput {
  code?: string;
  message?: string;
  remaining?: number;
}

const PIN_ATTEMPT_CODES = new Set([
  "PIN_REQUIRED",
  "CHANNEL_PIN_INVALID",
  "CHANNEL_DELETE_PIN_INVALID",
]);

function extractRemainingCount(input: ServerErrorInput): number | undefined {
  if (typeof input.remaining === "number" && Number.isFinite(input.remaining)) {
    return Math.max(0, Math.floor(input.remaining));
  }
  if (input.message) {
    const match = /Kalan deneme:\s*(\d+)/i.exec(input.message);
    if (match) return Number(match[1]);
  }
  return undefined;
}

/** Translates structured server error codes into the active UI locale. */
export function resolveServerError(
  input: ServerErrorInput,
  translateFn: typeof t = t
): string {
  const code = input.code ?? "";
  if (PIN_ATTEMPT_CODES.has(code)) {
    const remaining = extractRemainingCount(input);
    if (remaining !== undefined) {
      if (remaining <= 0) return translateFn("errors.server.PIN_WRONG");
      return translateFn === t
        ? plural(
            remaining,
            "errors.server.PIN_WRONG_WITH_REMAINING_ONE",
            "errors.server.PIN_WRONG_WITH_REMAINING_OTHER"
          )
        : translateFn(
            remaining === 1
              ? "errors.server.PIN_WRONG_WITH_REMAINING_ONE"
              : "errors.server.PIN_WRONG_WITH_REMAINING_OTHER",
            { count: remaining }
          );
    }
    if (code === "PIN_REQUIRED" && input.message && /^PIN kodu hatal/i.test(input.message)) {
      return translateFn("errors.server.PIN_WRONG");
    }
  }

  if (Object.hasOwn(SERVER_ERROR_KEYS, code)) {
    return translateFn(SERVER_ERROR_KEYS[code as keyof typeof SERVER_ERROR_KEYS]);
  }

  return input.message || translateFn("errors.unknownError");
}

/** Translates a server kick notification using its code with legacy Turkish fallback. */
export function resolveKickedMessage(
  msg: { code?: string; reason: string },
  translateFn: typeof t = t
): string {
  const reason =
    msg.code === "KICKED_BY_MODERATOR" || msg.reason === "Yetkili tarafından çıkarıldın."
      ? translateFn("errors.server.KICKED_BY_MODERATOR")
      : msg.reason;
  return translateFn("errors.kicked", { reason });
}

/** Returns true when a server error code belongs to a pending channel-PIN prompt. */
export function isChannelPinErrorCode(
  code: string,
  hasPendingUnlock: boolean
): boolean {
  return (
    code === "CHANNEL_PIN_INVALID" ||
    code === "CHANNEL_PIN_REQUIRED" ||
    (code === "PIN_RATE_LIMITED" && hasPendingUnlock)
  );
}

/** Translates HTTP upload error responses (`{ code, error }` JSON or legacy plain text). */
export function resolveHttpUploadError(
  status: number,
  rawBody: string,
  translateFn: typeof t = t
): string {
  const trimmed = rawBody.trim();
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as {
        code?: string;
        error?: string;
        message?: string;
      };
      if (parsed.code) {
        return resolveServerError(
          { code: parsed.code, message: parsed.error ?? parsed.message },
          translateFn
        );
      }
      if (parsed.error || parsed.message) {
        return parsed.error || parsed.message || translateFn("errors.uploadFailed");
      }
    } catch {
      // Fall through to status / raw text handling
    }
  }
  if (status === 413 || /1\.5\s*MB/i.test(trimmed)) {
    return translateFn("errors.server.FILE_TOO_LARGE");
  }
  if (status === 429) {
    return translateFn("errors.server.UPLOAD_RATE_LIMITED");
  }
  if (status === 401) {
    return translateFn("errors.server.UNAUTHORIZED");
  }
  if (status === 403) {
    return translateFn("errors.server.FORBIDDEN");
  }
  if (trimmed) return trimmed;
  return translateFn("errors.uploadFailedWithStatus", { status });
}
