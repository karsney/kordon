export interface PinLimitEntry {
  count: number;
  windowStart: number;
  lockedUntil: number;
  lockMs?: number;
}

export interface PinLimitState {
  entries: Record<string, PinLimitEntry>;
}

export interface PinLimitCheck {
  allowed: boolean;
  retryAfterMs: number;
  remaining: number;
}

export interface PinLimitConfig {
  readonly maxFailures: number;
  readonly windowMs: number;
  readonly lockMs: number;
  readonly maxEntries: number;
}

export const PIN_RATE_LIMIT: PinLimitConfig;
export const GLOBAL_PIN_CONFIG: PinLimitConfig;

export const PIN_RATE_LIMITED_MESSAGE: string;
export const PIN_GLOBAL_RATE_LIMITED_MESSAGE: string;
export function pinRateLimitedMessage(retryAfterMs: number): string;

export const PIN_ERROR_CODES: {
  readonly required: "PIN_REQUIRED";
  readonly invalid: "PIN_INVALID";
  readonly rateLimited: "PIN_RATE_LIMITED";
  readonly channelPinRequired: "CHANNEL_PIN_REQUIRED";
  readonly channelPinInvalid: "CHANNEL_PIN_INVALID";
};

export function createPinLimitState(): PinLimitState;
export function hasPinLimitEntry(state: PinLimitState | null | undefined, key: string): boolean;
export function pinLimitCheck(
  state: PinLimitState | null | undefined,
  key: string,
  now?: number,
  config?: PinLimitConfig
): PinLimitCheck;
export function pinLimitFailure(
  state: PinLimitState | null | undefined,
  key: string,
  now?: number,
  config?: PinLimitConfig
): PinLimitState;
export function pinLimitSuccess(
  state: PinLimitState | null | undefined,
  key: string
): PinLimitState;
export function pinFailureMessage(remaining: number): string;
export function pinAttemptErrorPayload(
  code: string,
  remaining: number,
  extra?: Record<string, unknown>
): {
  type: "error";
  code: string;
  remaining: number;
  message: string;
  [key: string]: unknown;
};

export interface DualPinAttemptResult {
  state: "ok" | "invalid" | "locked";
  remaining: number;
  retryAfterMs: number;
  lockMs: number;
  nextState: PinLimitState | null;
}

export function evaluateDualPinAttempt(
  limitState: PinLimitState | null | undefined,
  ipKey: string,
  globalKey: string,
  verify: () => boolean,
  now?: number
): DualPinAttemptResult;
