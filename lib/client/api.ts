import type { RoomPeek, RoomView } from "@/lib/game/view";

export interface Session {
  playerId: string;
  token: string;
}

export interface RoomSession extends Session {
  code: string;
  room: RoomView;
}

export interface VoiceCredentials {
  url: string;
  token: string;
  roomName: string;
}

export interface ActionPayload {
  type: "move" | "bomb" | "swap";
  pawnIndex: number;
  targetPlayerId?: string;
  targetPawnIndex?: number;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code = "error",
  ) {
    super(message);
    this.name = "ApiError";
  }
}

const HEADERS = {
  "content-type": "application/json",
};

async function request<T>(
  path: string,
  options: RequestInit = {},
  session?: Session,
): Promise<T> {
  const headers: Record<string, string> = {
    ...(options.body ? HEADERS : {}),
  };
  if (session) {
    headers["x-player-id"] = session.playerId;
    headers["x-player-token"] = session.token;
  }

  let response: Response;
  try {
  response = await fetch(path, {
    ...options,
    headers: { ...headers, ...options.headers },
    cache: "no-store",
    signal: options.signal ?? AbortSignal.timeout(20000),
  });
  } catch (cause) {
    const timedOut = cause instanceof Error && (cause.name === "TimeoutError" || cause.name === "AbortError");
    throw new ApiError(0, timedOut ? "Connection took too long. Please try again." : "Couldn't connect. Check your internet and try again.", "connection_failed");
  }

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const body = payload as { error?: string; code?: string } | null;
    throw new ApiError(
      response.status,
      body?.error || "Request failed. Please try again.",
      body?.code || "request_failed",
    );
  }

  return payload as T;
}

export async function createRoomRequest(name: string): Promise<RoomSession> {
  return request("/api/rooms", {
    method: "POST",
    body: JSON.stringify({ name }),
  });
}

export async function joinRoomRequest(
  code: string,
  name: string,
): Promise<RoomSession> {
  return request(`/api/rooms/${encodeURIComponent(code)}/join`, {
    method: "POST",
    body: JSON.stringify({ name }),
  });
}

export async function peekRoomRequest(code: string): Promise<RoomPeek> {
  const data = await request<{ room: RoomPeek }>(
    `/api/rooms/${encodeURIComponent(code)}/peek`,
  );
  return data.room;
}

export async function fetchRoomRequest(
  code: string,
  session: Session,
): Promise<RoomView> {
  const data = await request<{ room: RoomView }>(
    `/api/rooms/${encodeURIComponent(code)}`,
    {},
    session,
  );
  return data.room;
}

export async function voiceTokenRequest(
  code: string,
  session: Session,
): Promise<VoiceCredentials> {
  const data = await request<{ voice: VoiceCredentials }>(
    `/api/rooms/${encodeURIComponent(code)}/voice`,
    { method: "POST" },
    session,
  );
  return data.voice;
}

export async function startRoomRequest(
  code: string,
  session: Session,
): Promise<RoomView> {
  const data = await request<{ room: RoomView }>(
    `/api/rooms/${encodeURIComponent(code)}/start`,
    { method: "POST" },
    session,
  );
  return data.room;
}

export async function revealRequest(
  code: string,
  session: Session,
): Promise<RoomView> {
  const data = await request<{ room: RoomView }>(
    `/api/rooms/${encodeURIComponent(code)}/reveal`,
    { method: "POST" },
    session,
  );
  return data.room;
}

export async function actionRequest(
  code: string,
  session: Session,
  action: ActionPayload,
): Promise<RoomView> {
  const data = await request<{ room: RoomView }>(
    `/api/rooms/${encodeURIComponent(code)}/action`,
    { method: "POST", body: JSON.stringify(action) },
    session,
  );
  return data.room;
}

export async function leaveRoomRequest(
  code: string,
  session: Session,
): Promise<void> {
  await request<{ ok: boolean }>(
    `/api/rooms/${encodeURIComponent(code)}/leave`,
    { method: "POST" },
    session,
  );
}

export async function rematchRequest(
  code: string,
  session: Session,
): Promise<RoomView> {
  const data = await request<{ room: RoomView }>(
    `/api/rooms/${encodeURIComponent(code)}/rematch`,
    { method: "POST" },
    session,
  );
  return data.room;
}
