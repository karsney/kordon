export const NEW_PIN_LENGTH: 4;
export const NEW_PIN_PATTERN: RegExp;

export function isValidNewPin(value: unknown): boolean;

export type NewPinResolution =
  | { status: "absent" }
  | { status: "clear" }
  | { status: "set"; pin: string }
  | { status: "invalid" };

export function resolveNewPin(value: unknown): NewPinResolution;

export function pinMatches(input: unknown, stored: string | undefined): boolean;
