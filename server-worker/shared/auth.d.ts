export function sha256Hex(value: string): Promise<string>;
export function constantTimeEqual(a: string, b: string): boolean;
export function normalizeClientSecret(raw: unknown): string;
export function verifyClientSecret(
  raw: unknown,
  expectedHash: string | undefined
): Promise<boolean>;
export function computeMediaToken(
  roomTokenKey: string,
  clientId: string
): Promise<string>;
export function isRoomMember(
  room: { ownerId: string; members?: Array<{ clientId: string }> } | null | undefined,
  clientId: string
): boolean;
export function verifyRoomMediaAuth(
  room: { ownerId: string; members?: Array<{ clientId: string }> } | null | undefined,
  roomTokenKey: string | null | undefined,
  clientId: string,
  token: string | null | undefined
): Promise<boolean>;

export interface UploadLimitEntry {
  count: number;
  windowStart: number;
}

export const UPLOAD_RATE_LIMIT: {
  readonly maxUploads: number;
  readonly windowMs: number;
  readonly maxEntries: number;
};

export function consumeUploadQuota(
  limits: Record<string, UploadLimitEntry>,
  clientId: string,
  now?: number
): { allowed: boolean; remaining: number };
