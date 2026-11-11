import { readCredentials } from "@/lib/server/auth";
import { errorResponse, jsonResponse } from "@/lib/server/http";
import { getRoomState } from "@/lib/server/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Params {
  params: Promise<{ code: string }>;
}

export async function GET(request: Request, { params }: Params) {
  try {
    const { code } = await params;
    const { playerId, token } = readCredentials(request);
    const room = await getRoomState(code, playerId, token);
    return jsonResponse({ room });
  } catch (error) {
    return errorResponse(error);
  }
}
