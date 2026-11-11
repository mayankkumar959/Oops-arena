import { z } from "zod";
import { errorResponse, jsonResponse, readJson } from "@/lib/server/http";
import { createRoom } from "@/lib/server/service";

export const runtime = "nodejs";

const bodySchema = z.object({
  name: z.string().min(1).max(40),
});

export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    const parsed = bodySchema.safeParse(body);
    if (!parsed.success) {
      return jsonResponse(
        { error: "Please enter your name.", code: "invalid_name" },
        400,
      );
    }
    const session = await createRoom(parsed.data.name);
    return jsonResponse(session, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
