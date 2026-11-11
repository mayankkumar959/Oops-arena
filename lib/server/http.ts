import { StoreError } from "./store-error";

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code = "error",
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export function jsonResponse(data: unknown, status = 200): Response {
  return Response.json(data, {
    status,
    headers: {
      "cache-control": "no-store, max-age=0",
    },
  });
}

export function errorResponse(error: unknown): Response {
  if (error instanceof HttpError) {
    return jsonResponse(
      { error: error.message, code: error.code },
      error.status,
    );
  }
  console.error("[oops] unhandled server error", error);
  if ((error instanceof StoreError && error.code === "database_not_configured") ||
      (error instanceof Error && /Error connecting to database|fetch failed|connection refused|password authentication failed/i.test(error.message))) {
    return jsonResponse({ error: "The game server cannot reach its database. Please try again shortly.", code: "database_unavailable" }, 503);
  }
  return jsonResponse(
    { error: "Something went wrong on the server.", code: "internal" },
    500,
  );
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new HttpError(400, "Invalid request body.", "invalid_json");
  }
}

