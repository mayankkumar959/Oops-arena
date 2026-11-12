import type { RoomView } from "@/lib/game/view";

// Public snapshots only; credentials stay in the existing session store.
const snapshots = new Map<string, { at: number; room: RoomView }>();
const prefix = "oops.view.v1.";
const maxAge = 5 * 60_000;

export function saveRoomSnapshot(room: RoomView): void {
  const snapshot = { at: Date.now(), room };
  snapshots.set(room.code, snapshot);
  try {
    sessionStorage.setItem(prefix + room.code, JSON.stringify(snapshot));
  } catch { /* Storage is optional. */ }
}

export function loadRoomSnapshot(code: string, playerId: string): RoomView | null {
  let saved = snapshots.get(code);
  if (!saved) {
    try {
      saved = JSON.parse(sessionStorage.getItem(prefix + code) || "null");
    } catch { /* Ignore invalid or unavailable storage. */ }
  }
  const room = saved && Date.now() - saved.at < maxAge ? saved.room : null;
  return room?.code === code && room.me?.id === playerId && Array.isArray(room.players) ? room : null;
}

export function clearRoomSnapshot(code: string): void {
  snapshots.delete(code);
  try { sessionStorage.removeItem(prefix + code); } catch { /* Best effort. */ }
}
