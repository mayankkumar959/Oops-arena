import { readCredentials } from "@/lib/server/auth";
import { errorResponse, jsonResponse } from "@/lib/server/http";
import { authenticateRoomPlayer } from "@/lib/server/service";
import { createVoiceCredentials } from "@/lib/server/voice";

export const runtime = "nodejs";

interface Params {
  params: Promise<{ code: string }>;
}

/**
 * Returns a short-lived LiveKit token only after proving that the caller is a
 * member of this room. The API secret never leaves the server.
 */
export async function POST(request: Request, { params }: Params) {
  try {
    const { code } = await params;
    const { playerId, token } = readCredentials(request);
    const { room, player } = await authenticateRoomPlayer(
      code,
      playerId,
      token,
    );
    const voice = await createVoiceCredentials({
      roomCode: room.code,
      playerId: player.id,
      playerName: player.name,
    });
    return jsonResponse({ voice });
  } catch (error) {
    return errorResponse(error);
  }
}
