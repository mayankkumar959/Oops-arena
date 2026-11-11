import { HttpError } from "./http";

export interface Credentials {
  playerId: string;
  token: string;
}

export function readCredentials(request: Request): Credentials {
  const playerId = request.headers.get("x-player-id")?.trim() ?? "";
  const token = request.headers.get("x-player-token")?.trim() ?? "";
  if (
    !playerId ||
    !token ||
    playerId.length > 100 ||
    token.length > 200
  ) {
    throw new HttpError(
      401,
      "Missing player session. Rejoin with the invite link.",
      "unauthorized",
    );
  }
  return { playerId, token };
}
