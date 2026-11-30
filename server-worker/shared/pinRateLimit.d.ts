export interface PinLimitEntry {
  count: number;
  windowStart: number;
  lockedUntil: number;
}

export interface PinLimitState {
  entries: Record<string, PinLimitEntry>;
}

export interface PinLimitCheck {
  allowed: boolean;
  retryAfterMs: number;
  remaining: number;
}

export const PIN_RATE_LIMIT: {
  readonly maxFailures: number;
  readonly windowMs: number;
  readonly lockMs: number;
  readonly maxEntries: number;
};

export const PIN_RATE_LIMITED_MESSAGE: string;

export function createPinLimitState(): PinLimitState;
export function hasPinLimitEntry(state: PinLimitState | null | undefined, key: string): boolean;
export function pinLimitCheck(
  state: PinLimitState | null | undefined,
  key: string,
  now?: number
): PinLimitCheck;
export function pinLimitFailure(
  state: PinLimitState | null | undefined,
  key: string,
  now?: number
): PinLimitState;
export function pinLimitSuccess(
  state: PinLimitState | null | undefined,
  key: string
): PinLimitState;
export function pinFailureMessage(remaining: number): string;
