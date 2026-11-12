type RoomListener = () => void;
const state = globalThis as typeof globalThis & {
  __oopsRoomEvents?: Map<string, Set<RoomListener>>;
};
const events = state.__oopsRoomEvents ??= new Map();

// Development memory-store equivalent of the committed Postgres NOTIFY trigger.
export function emitRoomChange(code: string): void {
  for (const listener of events.get(code) ?? []) queueMicrotask(listener);
}

export function onMemoryRoomChange(code: string, listener: RoomListener): () => void {
  let room = events.get(code);
  if (!room) events.set(code, room = new Set());
  room.add(listener);
  return () => {
    room.delete(listener);
    if (!room.size) events.delete(code);
  };
}
