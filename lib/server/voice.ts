import { AccessToken, TrackSource } from "livekit-server-sdk";
import { HttpError } from "./http";

/**
 * LiveKit is used for voice because it works through mobile NATs, keeps the
 * media traffic off Vercel, and can run on the free LiveKit Cloud tier or a
 * self-hosted LiveKit server with the same credentials.
 */
const VOICE_TOKEN_TTL_SECONDS = 2 * 60 * 60;

export interface VoiceConfig {
  url: string;
  apiKey: string;
  apiSecret: string;
}

export interface VoiceCredentials {
  url: string;
  token: string;
  roomName: string;
}

function normalizedUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "https:") parsed.protocol = "wss:";
    if (parsed.protocol === "http:") parsed.protocol = "ws:";
    if (parsed.protocol !== "wss:" && parsed.protocol !== "ws:") {
      return null;
    }
    return parsed.toString().replace(/\/$/, "");
  } catch {
    return null;
  }
}

export function getVoiceConfig(): VoiceConfig | null {
  const url = process.env.LIVEKIT_URL?.trim();
  const apiKey = process.env.LIVEKIT_API_KEY?.trim();
  const apiSecret = process.env.LIVEKIT_API_SECRET?.trim();
  if (!url || !apiKey || !apiSecret) return null;
  const normalized = normalizedUrl(url);
  if (!normalized) {
    console.warn("[oops] LIVEKIT_URL must be a ws:// or wss:// URL");
    return null;
  }
  return { url: normalized, apiKey, apiSecret };
}

export function isVoiceConfigured(): boolean {
  return getVoiceConfig() !== null;
}

export function voiceRoomName(roomCode: string): string {
  return `oops-${roomCode.trim().toUpperCase()}`;
}

export async function createVoiceCredentials(input: {
  roomCode: string;
  playerId: string;
  playerName: string;
}): Promise<VoiceCredentials> {
  const config = getVoiceConfig();
  if (!config) {
    throw new HttpError(
      503,
      "Voice chat isn't configured on this server yet.",
      "voice_unavailable",
    );
  }

  const roomName = voiceRoomName(input.roomCode);
  const token = new AccessToken(config.apiKey, config.apiSecret, {
    identity: input.playerId,
    name: input.playerName,
    ttl: VOICE_TOKEN_TTL_SECONDS,
    metadata: JSON.stringify({ roomCode: input.roomCode }),
  });
  token.addGrant({
    roomJoin: true,
    room: roomName,
    canPublish: true,
    // The feature is audio-only; a modified client should not be able to
    // publish camera or screen-share video into the room.
    canPublishSources: [TrackSource.MICROPHONE],
    canSubscribe: true,
    canPublishData: false,
  });

  return {
    url: config.url,
    token: await token.toJwt(),
    roomName,
  };
}
