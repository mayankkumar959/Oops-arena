import { readCredentials } from "@/lib/server/auth";
import { errorResponse, jsonResponse } from "@/lib/server/http";
import { rematchRoom } from "@/lib/server/service";

export const runtime = "nodejs";

interface Params {
  params: Promise<{ code: string }>;
}

export async function POST(request: Request, { params }: Params) {
  try {
    const { code } = await params;
    const { playerId, token } = readCredentials(request);
    const room = await rematchRoom(code, playerId, token);
    return jsonResponse({ room });
  } catch (error) {
    return errorResponse(error);
  }
}
