import { Client } from "@neondatabase/serverless";
import { onMemoryRoomChange } from "./room-events";

type Watcher = { changed: () => void; failed: () => void };
type ListenerState = {
  client: Client;
  ready: Promise<void>;
  rooms: Map<string, Set<Watcher>>;
  closed: boolean;
};
const shared = globalThis as typeof globalThis & { __oopsPgRoomListener?: ListenerState };

// One LISTEN session per server instance, shared across its connected rooms.
// Authoritative state remains in Postgres; no room state lives in this map.
export async function listenForRoom(code: string, watcher: Watcher): Promise<() => void> {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) return onMemoryRoomChange(code, watcher.changed);
  let listener = shared.__oopsPgRoomListener;
  if (!listener || listener.closed) {
    const url = new URL(databaseUrl);
    // LISTEN is session-scoped and must bypass transaction pooling.
    url.hostname = url.hostname.replace(/-pooler(?=\.)/, "");
    const client = new Client({ connectionString: url.toString(), connectionTimeoutMillis: 8000 });
    listener = { client, rooms: new Map(), closed: false, ready: Promise.resolve() };
    const current = listener;
    const fail = () => {
      if (current.closed) return;
      current.closed = true;
      if (shared.__oopsPgRoomListener === current) delete shared.__oopsPgRoomListener;
      for (const watchers of current.rooms.values()) for (const entry of watchers) entry.failed();
      current.rooms.clear();
      void client.end().catch(() => {});
    };
    client.on("error", fail);
    client.on("end", fail);
    client.on("notification", notification => {
      if (notification.channel !== "oops_room_changed" || !notification.payload) return;
      try {
        const payload = JSON.parse(notification.payload) as { code?: string };
        for (const entry of current.rooms.get(payload.code ?? "") ?? []) entry.changed();
      } catch { /* Ignore unrelated/malformed notifications. */ }
    });
    current.ready = client.connect().then(async () => { await client.query("LISTEN oops_room_changed"); });
    // Register the shared pending connection before awaiting it.
    shared.__oopsPgRoomListener = current;
    current.ready.catch(fail);
  }
  const current = listener;
  let room = current.rooms.get(code);
  if (!room) current.rooms.set(code, room = new Set());
  room.add(watcher);
  const release = () => {
    room.delete(watcher);
    if (!room.size) current.rooms.delete(code);
    if (!current.rooms.size && !current.closed) {
      current.closed = true;
      if (shared.__oopsPgRoomListener === current) delete shared.__oopsPgRoomListener;
      void current.client.end().catch(() => {});
    }
  };
  try {
    await current.ready;
    if (current.closed) throw new Error("Live connection closed");
    return release;
  } catch (error) {
    release();
    throw error;
  }
}
