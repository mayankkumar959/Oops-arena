import { ApiError, fetchRoomRequest, type Session } from "./api";
import type { RoomView } from "@/lib/game/view";

export type ConnectionInfo = { mode: "connecting" | "live" | "fallback" | "paused"; ping: number | null };
type Options = {
  code: string;
  session: Session;
  onRoom: (room: RoomView) => void;
  onConnection: (info: ConnectionInfo) => void;
  onError: (error: Error) => void;
};
const idleLimit = 4 * 60_000;

export function connectRoom(options: Options) {
  let stopped = false;
  let paused = false;
  let mode: ConnectionInfo["mode"] = "connecting";
  let ping: number | null = null;
  let room: RoomView | null = null;
  let generation = 0;
  let controller: AbortController | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let poll: ReturnType<typeof setTimeout> | undefined;
  let maintenance: ReturnType<typeof setInterval> | undefined;
  let pingController: AbortController | undefined;
  let refreshPending = false;
  let lastActivity = Date.now();
  let lastPresence = 0;
  let finishAt: number | null = null;
  let lastSignal = Date.now();
  let backoff = 1000;

  const status = () => options.onConnection({ mode, ping });
  const apply = (next: RoomView) => {
    if (stopped || next.code !== options.code || next.me.id !== options.session.playerId) return;
    if (room && next.version < room.version) return;
    const previousEvent = room?.game?.startedAt === next.game?.startedAt ? room?.game?.events.at(-1)?.id ?? 0 : 0;
    if (room && next.version > room.version && next.game?.events.some(e =>
      e.id > previousEvent && ["move", "reveal", "bomb", "swap", "start"].includes(e.type))) lastActivity = Date.now();
    room = next;
    lastPresence = Date.now();
    if (next.status === "finished") finishAt ??= Date.now();
    else finishAt = null;
    options.onRoom(next);
  };
  const terminal = (error: unknown) => error instanceof ApiError && (error.status === 401 || error.status === 404);
  const refresh = async () => {
    if (stopped || paused || document.hidden || refreshPending) return;
    refreshPending = true;
    try {
      apply(await fetchRoomRequest(options.code, options.session));
      lastPresence = Date.now();
    } catch (error) {
      if (stopped || paused) return;
      if (terminal(error)) pause();
      options.onError(error instanceof Error ? error : new Error("Connection interrupted"));
    } finally { refreshPending = false; }
  };
  const fallback = () => {
    clearTimeout(poll);
    if (stopped || paused || mode === "live" || document.hidden) return;
    poll = setTimeout(async () => {
      await refresh();
      fallback();
    }, room?.status === "playing" ? 2000 : 5000);
  };
  const measurePing = async () => {
    if (stopped || paused || document.hidden || pingController) return;
    const active = new AbortController();
    pingController = active;
    const timeout = setTimeout(() => active.abort(), 6000);
    const started = performance.now();
    try {
      const response = await fetch("/api/ping", { cache: "no-store", signal: active.signal });
      if (response.ok && !stopped && !paused) { ping = Math.round(performance.now() - started); status(); }
    } catch { if (!stopped && !paused) { ping = null; status(); } }
    finally { clearTimeout(timeout); if (pingController === active) pingController = undefined; }
  };
  const pause = () => {
    paused = true;
    generation++;
    controller?.abort();
    pingController?.abort();
    clearTimeout(retry);
    clearTimeout(poll);
    clearInterval(maintenance);
    ping = null;
    mode = "paused";
    if (!stopped) status();
  };
  const connect = async () => {
    if (stopped || paused || document.hidden) return;
    const current = ++generation;
    controller?.abort();
    const active = new AbortController();
    controller = active;
    mode = "connecting";
    status();
    const timeout = setTimeout(() => active.abort(), 12_000);
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    try {
      const response = await fetch(`/api/rooms/${encodeURIComponent(options.code)}/live`, {
        method: "POST", cache: "no-store", signal: active.signal,
        headers: { "x-player-id": options.session.playerId, "x-player-token": options.session.token },
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new ApiError(response.status, body.error || "Live connection unavailable", body.code);
      }
      if (!response.body) throw new Error("Streaming is unavailable");
      reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (!stopped && !paused && current === generation) {
        const chunk = await reader.read();
        if (chunk.done) break;
        lastSignal = Date.now();
        buffer += decoder.decode(chunk.value, { stream: true });
        if (buffer.length > 256_000) throw new Error("Invalid live response");
        let boundary: number;
        while ((boundary = buffer.indexOf("\n\n")) !== -1) {
          const record = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2);
          const lines = record.split("\n");
          const type = lines.find(line => line.startsWith("event: "))?.slice(7);
          const data = lines.filter(line => line.startsWith("data: ")).map(line => line.slice(6)).join("\n");
          if (type === "room") {
            const next = JSON.parse(data) as RoomView;
            apply(next);
            clearTimeout(timeout);
            clearTimeout(poll);
            mode = "live";
            backoff = 1000;
            status();
          } else if (type === "session-error") {
            const error = JSON.parse(data);
            throw new ApiError(error.status, error.message, error.code);
          } else if (type === "retry") throw new Error("Reconnecting live stream");
        }
      }
    } catch (error) {
      if (stopped || paused || current !== generation) return;
      if (terminal(error)) {
        pause();
        options.onError(error as Error);
        return;
      }
    } finally {
      clearTimeout(timeout);
      await reader?.cancel().catch(() => {});
      active.abort();
    }
    if (stopped || paused || current !== generation) return;
    mode = "fallback";
    status();
    void refresh();
    fallback();
    retry = setTimeout(() => void connect(), backoff + Math.random() * 250);
    backoff = Math.min(backoff * 2, 30_000);
  };
  const resume = () => {
    if (stopped || document.hidden) return;
    lastActivity = Date.now();
    if (!paused && controller && !controller.signal.aborted) return;
    paused = false;
    finishAt = room?.status === "finished" ? Date.now() : null;
    clearInterval(maintenance);
    maintenance = setInterval(() => {
      if (Date.now() - lastActivity > idleLimit || (finishAt && Date.now() - finishAt > 60_000)) { pause(); return; }
      if (mode === "live" && Date.now() - lastSignal > 40_000) controller?.abort();
      // Presence is a bounded, low-frequency read, never the network ping.
      if (mode === "live" && room?.status !== "finished" && Date.now() - lastPresence > 30_000) void refresh();
      void measurePing();
    }, 15_000);
    void connect();
    void measurePing();
  };
  const visibility = () => { if (document.hidden) pause(); else resume(); };
  const online = () => { if (!document.hidden) { controller?.abort(); resume(); } };
  const activity = () => { lastActivity = Date.now(); if (paused) resume(); };
  document.addEventListener("visibilitychange", visibility);
  document.addEventListener("pointerdown", activity, { passive: true });
  document.addEventListener("keydown", activity);
  window.addEventListener("online", online);
  resume();
  return {
    resume,
    refresh,
    close() {
      stopped = true;
      pause();
      document.removeEventListener("visibilitychange", visibility);
      document.removeEventListener("pointerdown", activity);
      document.removeEventListener("keydown", activity);
      window.removeEventListener("online", online);
    },
  };
}
