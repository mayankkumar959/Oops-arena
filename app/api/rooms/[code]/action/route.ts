import { z } from "zod";
import { readCredentials } from "@/lib/server/auth";
import { errorResponse, jsonResponse, readJson } from "@/lib/server/http";
import { submitRoomAction } from "@/lib/server/service";

export const runtime = "nodejs";

interface Params {
  params: Promise<{ code: string }>;
}

const actionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("move"),
    pawnIndex: z.number().int().min(0).max(2),
  }),
  z.object({
    type: z.literal("bomb"),
    pawnIndex: z.number().int().min(0).max(2),
    targetPlayerId: z.string().min(1).max(100),
    targetPawnIndex: z.number().int().min(0).max(2),
  }),
  z.object({
    type: z.literal("swap"),
    pawnIndex: z.number().int().min(0).max(2),
    targetPlayerId: z.string().min(1).max(100),
    targetPawnIndex: z.number().int().min(0).max(2),
  }),
]);

export async function POST(request: Request, { params }: Params) {
  try {
    const { code } = await params;
    const { playerId, token } = readCredentials(request);
    const body = await readJson(request);
    const parsed = actionSchema.safeParse(body);
    if (!parsed.success) {
      return jsonResponse(
        { error: "That action is not valid.", code: "invalid_action" },
        400,
      );
    }
    const room = await submitRoomAction(code, playerId, token, parsed.data);
    return jsonResponse({ room });
  } catch (error) {
    return errorResponse(error);
  }
}
