import { readCredentials } from "@/lib/server/auth";
import { errorResponse, HttpError } from "@/lib/server/http";
import { listenForRoom } from "@/lib/server/room-listener";
import { getRoomState, normalizeCode } from "@/lib/server/service";
import type { RoomView } from "@/lib/game/view";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
  try {
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin) throw new HttpError(403, "Invalid origin", "forbidden");
    const code = normalizeCode((await params).code);
    const { playerId, token } = readCredentials(request);
    await getRoomState(code, playerId, token);
    const encoder = new TextEncoder();
    let end = () => {};
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let closed = false;
        let release: (() => void) | undefined;
        let heartbeat: ReturnType<typeof setInterval> | undefined;
        let rotate: ReturnType<typeof setTimeout> | undefined;
        let deadline: ReturnType<typeof setTimeout> | undefined;
        let reading = false;
        let dirty = false;
        const send = (type: string, data: unknown) => {
          if (!closed) controller.enqueue(encoder.encode(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`));
        };
        end = () => {
          if (closed) return;
          closed = true;
          release?.();
          clearInterval(heartbeat);
          clearTimeout(rotate);
          clearTimeout(deadline);
          request.signal.removeEventListener("abort", end);
          try { controller.close(); } catch { /* Reader already cancelled. */ }
        };
        const fail = () => { send("retry", {}); end(); };
        const scheduleDeadline = (room: RoomView) => {
          clearTimeout(deadline);
          const at = room.game?.autoPassAt ?? room.game?.turnDeadline;
          if (at && room.status === "playing") deadline = setTimeout(() => void sync(), Math.max(100, at - Date.now() + 100));
        };
        const sync = async () => {
          if (closed) return;
          if (reading) { dirty = true; return; }
          reading = true;
          try {
            do {
              dirty = false;
              const room = await getRoomState(code, playerId, token);
              if (closed) return;
              send("room", room);
              scheduleDeadline(room);
            } while (dirty && !closed);
          } catch (error) {
            if (error instanceof HttpError && (error.status === 401 || error.status === 404)) {
              send("session-error", { status: error.status, message: error.message, code: error.code });
              end();
            } else fail();
          } finally { reading = false; }
        };
        request.signal.addEventListener("abort", end, { once: true });
        if (request.signal.aborted) { end(); return; }
        try {
          release = await listenForRoom(code, { changed: () => void sync(), failed: fail });
          if (closed) { release(); return; }
          // Snapshot after LISTEN closes the subscribe/fetch race.
          await sync();
          if (closed) return;
          // Keeps the HTTP stream alive without touching Postgres.
          heartbeat = setInterval(() => send("heartbeat", {}), 15_000);
          rotate = setTimeout(fail, 240_000);
        } catch { fail(); }
      },
      cancel() { end(); },
    });
    return new Response(stream, { headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store, no-transform",
      "x-accel-buffering": "no",
    } });
  } catch (error) { return errorResponse(error); }
}
