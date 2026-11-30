export const INVITE_CODE_MAX_LENGTH = 8;

/**
 * Normalizes arbitrary invite-code typing/pasting into `XXX-XXXX` (e.g. `KRD-4F8A`).
 */
export function formatInviteCodeInput(raw: string): string {
  const clean = raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 7);
  if (clean.length <= 3) return clean;
  return `${clean.slice(0, 3)}-${clean.slice(3)}`;
}

export function isCompleteInviteCode(code: string): boolean {
  return /^[A-Z0-9]{3}-[A-Z0-9]{4}$/.test(code);
}

/** Normalizes user-entered Worker host or URL into a WebSocket `/ws` endpoint. */
export function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  let candidate = trimmed;
  if (!/^[a-z]+:\/\//i.test(candidate)) {
    const isLocal = /^(localhost)(:\d+)?(\/|$)/i.test(candidate) || /^127\.0\.0\./.test(candidate);
    candidate = `${isLocal ? "http" : "https"}://${candidate}`;
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === "http:") parsed.protocol = "ws:";
    else if (parsed.protocol === "https:") parsed.protocol = "wss:";
    if (!parsed.pathname || parsed.pathname === "/") {
      parsed.pathname = "/ws";
    }
    parsed.search = "";
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return "";
  }
}

/** Formats a shareable single-paste `kordon://host/KRD-XXXX` invite string. */
export function buildInviteLink(serverUrl: string, inviteCode: string): string {
  const normalized = normalizeServerUrl(serverUrl);
  if (!normalized) return inviteCode;
  try {
    const u = new URL(normalized);
    const hostPart = u.protocol === "ws:" ? `${u.protocol}//${u.host}` : u.host;
    const path = u.pathname === "/ws" ? "" : u.pathname;
    return `kordon://${hostPart}${path}/${inviteCode}`;
  } catch {
    return inviteCode;
  }
}

/**
 * Returns bare `KRD-XXXX` when the room lives on the default server, or
 * `kordon://host/KRD-XXXX` only when sharing across a different/custom server.
 */
export function formatShareableInvite(
  serverUrl: string,
  defaultServerUrl: string,
  inviteCode: string
): string {
  const normCurrent = normalizeServerUrl(serverUrl);
  const normDefault = normalizeServerUrl(defaultServerUrl);
  if (!normCurrent || (normDefault && normCurrent === normDefault)) {
    return inviteCode;
  }
  return buildInviteLink(normCurrent, inviteCode);
}

/** Parses a short code, with optional dash, or a shareable invitation URL. */
export function parseInviteInput(
  raw: string
): { inviteCode: string; serverUrl?: string } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^[a-z0-9]{7}$/i.test(trimmed)) {
    return { inviteCode: formatInviteCodeInput(trimmed) };
  }

  const codeMatch = trimmed.toUpperCase().match(/\b([A-Z0-9]{3}-[A-Z0-9]{4})\b/);
  if (!codeMatch) return null;
  const inviteCode = codeMatch[1];

  const kordonMatch = /^kordon:\/\/([^/?#\s]+)/i.exec(trimmed);
  if (kordonMatch) {
    const hostSeg = trimmed.slice("kordon://".length);
    const invitePath = new RegExp(`/${inviteCode}(?=[/?#\\s]|$).*$`, "i");
    const serverCandidate = invitePath.test(hostSeg)
      ? hostSeg.replace(invitePath, "")
      : kordonMatch[1];
    const serverUrl = normalizeServerUrl(serverCandidate);
    return serverUrl ? { inviteCode, serverUrl } : { inviteCode };
  }

  if (/^(https?|wss?):\/\//i.test(trimmed)) {
    const serverUrl = normalizeServerUrl(
      trimmed.replace(new RegExp(`/?${inviteCode}.*$`, "i"), "")
    );
    return serverUrl ? { inviteCode, serverUrl } : { inviteCode };
  }

  return { inviteCode };
}
