import { errorResponse, jsonResponse } from "@/lib/server/http";
import { peekRoom } from "@/lib/server/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Params {
  params: Promise<{ code: string }>;
}

export async function GET(_request: Request, { params }: Params) {
  try {
    const { code } = await params;
    const room = await peekRoom(code);
    return jsonResponse({ room });
  } catch (error) {
    return errorResponse(error);
  }
}
