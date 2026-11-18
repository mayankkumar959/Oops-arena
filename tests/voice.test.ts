import { afterEach, describe, expect, it, vi } from "vitest";
import { TokenVerifier } from "livekit-server-sdk";
import { POST } from "@/app/api/rooms/[code]/voice/route";
import { createRoom } from "@/lib/server/service";
import {
  createVoiceCredentials,
  getVoiceConfig,
  voiceRoomName,
} from "@/lib/server/voice";

const API_KEY = "test-livekit-key";
const API_SECRET = "test-livekit-secret-with-enough-length";

function configureVoice(overrides: Record<string, string> = {}) {
  vi.stubEnv("LIVEKIT_URL", "https://voice.example.test");
  vi.stubEnv("LIVEKIT_API_KEY", API_KEY);
  vi.stubEnv("LIVEKIT_API_SECRET", API_SECRET);
  for (const [key, value] of Object.entries(overrides)) {
    vi.stubEnv(key, value);
  }
}

function voiceRequest(
  code: string,
  playerId: string,
  token: string,
): Request {
  return new Request(`http://localhost/api/rooms/${code}/voice`, {
    method: "POST",
    headers: {
      "x-player-id": playerId,
      "x-player-token": token,
    },
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("voice configuration", () => {
  it("normalizes LiveKit Cloud URLs to a websocket URL", () => {
    configureVoice();
    expect(getVoiceConfig()).toEqual({
      url: "wss://voice.example.test",
      apiKey: API_KEY,
      apiSecret: API_SECRET,
    });
  });

  it("stays disabled when any LiveKit setting is missing", () => {
    configureVoice({ LIVEKIT_API_SECRET: "" });
    expect(getVoiceConfig()).toBeNull();
  });

  it("rejects a non-websocket LIVEKIT_URL", () => {
    configureVoice({ LIVEKIT_URL: "ftp://voice.example.test" });
    expect(getVoiceConfig()).toBeNull();
  });
});

describe("voice credentials", () => {
  it("creates a verified room-scoped publishing token", async () => {
    configureVoice();
    const credentials = await createVoiceCredentials({
      roomCode: "ABC234",
      playerId: "player-1",
      playerName: "Riya",
    });

    expect(credentials.url).toBe("wss://voice.example.test");
    expect(credentials.roomName).toBe("oops-ABC234");

    const verifier = new TokenVerifier(API_KEY, API_SECRET);
    const claims = await verifier.verify(credentials.token);
    expect(claims.sub).toBe("player-1");
    expect(claims.name).toBe("Riya");
    expect(claims.video?.roomJoin).toBe(true);
    expect(claims.video?.room).toBe(voiceRoomName("ABC234"));
    expect(claims.video?.canPublish).toBe(true);
    expect(claims.video?.canPublishSources).toEqual(["microphone"]);
    expect(claims.video?.canSubscribe).toBe(true);
    expect(claims.video?.canPublishData).toBe(false);
  });

  it("returns a clear unavailable error without configuration", async () => {
    vi.stubEnv("LIVEKIT_URL", "");
    vi.stubEnv("LIVEKIT_API_KEY", "");
    vi.stubEnv("LIVEKIT_API_SECRET", "");
    await expect(
      createVoiceCredentials({
        roomCode: "ABC234",
        playerId: "player-1",
        playerName: "Riya",
      }),
    ).rejects.toMatchObject({
      status: 503,
      code: "voice_unavailable",
    });
  });
});

describe("voice token route", () => {
  it("returns a token to a member of the room", async () => {
    configureVoice();
    const host = await createRoom("Voice host");
    const response = await POST(
      voiceRequest(host.code, host.playerId, host.token),
      { params: Promise.resolve({ code: host.code }) },
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      voice: { url: string; roomName: string; token: string };
    };
    expect(body.voice.url).toBe("wss://voice.example.test");
    expect(body.voice.roomName).toBe(voiceRoomName(host.code));

    const verifier = new TokenVerifier(API_KEY, API_SECRET);
    const claims = await verifier.verify(body.voice.token);
    expect(claims.sub).toBe(host.playerId);
    expect(claims.video?.room).toBe(voiceRoomName(host.code));
  });

  it("rejects a request with an invalid player token", async () => {
    configureVoice();
    const host = await createRoom("Voice host");
    const response = await POST(
      voiceRequest(host.code, host.playerId, "wrong-token"),
      { params: Promise.resolve({ code: host.code }) },
    );

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({
      code: "unauthorized",
    });
  });

  it("returns 503 when the server has no voice credentials", async () => {
    vi.stubEnv("LIVEKIT_URL", "");
    vi.stubEnv("LIVEKIT_API_KEY", "");
    vi.stubEnv("LIVEKIT_API_SECRET", "");
    const host = await createRoom("Voice host");
    const response = await POST(
      voiceRequest(host.code, host.playerId, host.token),
      { params: Promise.resolve({ code: host.code }) },
    );

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      code: "voice_unavailable",
    });
  });
});
