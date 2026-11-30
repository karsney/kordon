import {
  resolveKickedMessage,
  resolveServerError,
  type ServerErrorInput,
} from "./serverErrors";
import { t, translate } from "./runtime";
import type { Locale, TranslationKey, TranslationParams } from "./types";

export type ReactiveText =
  | string
  | {
      key: TranslationKey;
      params?: TranslationParams;
      fallbackParam?: { name: string; key: TranslationKey };
    }
  | { serverError: ServerErrorInput }
  | { kicked: { code?: string; reason: string } };

const PREFIXED_ERROR_KEYS: Array<{
  key: "errors.micAccessFailed" | "errors.screenCaptureFailed";
  fallbackKey: "errors.permissionDenied" | "errors.unknownError";
}> = [
  { key: "errors.micAccessFailed", fallbackKey: "errors.permissionDenied" },
  { key: "errors.screenCaptureFailed", fallbackKey: "errors.unknownError" },
];

const EXACT_ERROR_KEYS: TranslationKey[] = [
  "voice.sidebar.copyInviteError",
  "errors.uploadFailed",
  "errors.imageLoadFailed",
  "errors.avatarInvalidType",
  "errors.avatarTooLarge",
  "errors.avatarProcessFailed",
  "errors.avatarCompressFailed",
  "errors.canvasContextFailed",
  "modals.serverIcon.selectFailed",
  "modals.avatarCrop.cropFailed",
];

/** Resolves a static string or structured i18n descriptor using `translateFn`. */
export function resolveReactiveText(
  value: ReactiveText | null | undefined,
  translateFn: typeof t = t
): string | null {
  if (!value) return null;
  if (typeof value === "string") return value;
  if ("key" in value) {
    const params = value.fallbackParam
      ? { ...value.params, [value.fallbackParam.name]: translateFn(value.fallbackParam.key) }
      : value.params;
    return translateFn(value.key, params);
  }
  if ("serverError" in value) return resolveServerError(value.serverError, translateFn);
  return resolveKickedMessage(value.kicked, translateFn);
}

/**
 * Promotes pre-translated strings from string-only callbacks (e.g. RtcEngine,
 * upload/avatar helpers) into structured descriptors so banners update on live
 * language switches.
 */
export function normalizeReactiveError(
  msg: ReactiveText | null,
  locale: Locale
): ReactiveText | null {
  if (typeof msg !== "string") return msg;
  for (const key of EXACT_ERROR_KEYS) {
    if (msg === translate(locale, key)) return { key };
  }
  for (const { key, fallbackKey } of PREFIXED_ERROR_KEYS) {
    const marker = "__REASON__";
    const template = translate(locale, key, { reason: marker });
    const [prefix, suffix = ""] = template.split(marker);
    if (msg.startsWith(prefix) && msg.endsWith(suffix)) {
      const reason = msg.slice(prefix.length, msg.length - suffix.length);
      return reason === translate(locale, fallbackKey)
        ? { key, fallbackParam: { name: "reason", key: fallbackKey } }
        : { key, params: { reason } };
    }
  }
  return msg;
}
