import type { Session } from "./api";

const SESSION_PREFIX = "oops.session.";
const NAME_KEY = "oops.playerName";

// Fallback when localStorage is unavailable (private browsing, quota, etc.).
// Modules survive client-side route changes, so create/join -> room still works.
const memorySessions = new Map<string, Session>();
let memoryName = "";

export function loadSession(code: string): Session | null {
  if (typeof window === "undefined") return null;
  const key = `${SESSION_PREFIX}${code.toUpperCase()}`;
  try {
    const raw = window.localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Session>;
      if (
        typeof parsed.playerId === "string" &&
        typeof parsed.token === "string" &&
        parsed.playerId &&
        parsed.token
      ) {
        return { playerId: parsed.playerId, token: parsed.token };
      }
    }
  } catch {
    // Ignore malformed storage and fall through to the in-memory copy.
  }
  return memorySessions.get(code.toUpperCase()) ?? null;
}

export function saveSession(code: string, session: Session): void {
  memorySessions.set(code.toUpperCase(), session);
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      `${SESSION_PREFIX}${code.toUpperCase()}`,
      JSON.stringify(session),
    );
  } catch {
    // Private browsing or storage limits: play can continue for this tab,
    // but a reload will require rejoining with the invite link.
  }
}

export function clearSession(code: string): void {
  memorySessions.delete(code.toUpperCase());
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(`${SESSION_PREFIX}${code.toUpperCase()}`);
  } catch {
    // Best effort only.
  }
}

export function loadPlayerName(): string {
  if (typeof window === "undefined") return memoryName;
  try {
    return window.localStorage.getItem(NAME_KEY) ?? memoryName;
  } catch {
    return memoryName;
  }
}

export function savePlayerName(name: string): void {
  memoryName = name;
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(NAME_KEY, name);
  } catch {
    // Optional convenience only.
  }
}

export function inviteUrl(code: string): string {
  if (typeof window === "undefined") return `/room/${code}`;
  return `${window.location.origin}/room/${code}`;
}
