import { z } from "zod";
import { errorResponse, jsonResponse, readJson } from "@/lib/server/http";
import { joinRoom } from "@/lib/server/service";

export const runtime = "nodejs";

interface Params {
  params: Promise<{ code: string }>;
}

const bodySchema = z.object({
  name: z.string().min(1).max(40),
});

export async function POST(request: Request, { params }: Params) {
  try {
    const { code } = await params;
    const body = await readJson(request);
    const parsed = bodySchema.safeParse(body);
    if (!parsed.success) {
      return jsonResponse(
        { error: "Please enter your name.", code: "invalid_name" },
        400,
      );
    }
    const session = await joinRoom(code, parsed.data.name);
    return jsonResponse(session, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
